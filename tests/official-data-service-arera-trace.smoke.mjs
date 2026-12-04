import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { zipSync, strToU8 } from "fflate";
import { createServiceStore, memoryBackend } from "../services/dati-ufficiali/src/store.ts";
import { createOfficialFetch } from "../services/dati-ufficiali/src/official-fetch.ts";
import { runRegulatoryJob } from "../services/dati-ufficiali/src/regulatory/job.ts";
import { buildAreraTraceReport } from "../services/dati-ufficiali/src/regulatory/arera-trace.ts";
import { createAreraRegulatorySourceReader } from "../app/lib/regulatory-refresh/arera.ts";
import { ARERA_575_PAGE, ARERA_575_TIT_TABLES_URL, ARERA_DISTRIBUTION_PAGE, ARERA_SYSTEM_CHARGES_PAGE, ARERA_TRANSMISSION_PAGE, parseArera575Bta6DistributionXlsx, parseArera588Bta6ArimXlsx, parseAreraAsosBta6ClassesXlsx, withAreraCellTrace } from "../app/lib/foundation/arera-electricity-regulatory.ts";
import { validateOfficialDocument } from "../app/lib/official-monitor/documents.ts";
import { applyApprovedRegulatoryUpload } from "../app/lib/official-monitor/regulatory-publish.ts";
import { memoryRepository } from "./fixtures/official-monitor/synthetic-tit-xlsx.mjs";

/**
 * Tony 29/11/2026 (Soluzione 2): in test mode the ARERA half of the service reports, value by value, the decision, the file and
 * its SHA-256, the sheet and the cells the parser actually used, and compares them with the archive, writing nothing.
 * The TIT workbook is the real ARERA file (SHA 22cd84f9…, the one archived on 6/11). The ASOS and ARIM workbooks and every
 * other number here are SYNTHETIC placeholders, not official figures: they only check sheets, cells and the read-only path.
 */
const NOW = "2026-11-29T03:40:00.000Z";
const TIT = new Uint8Array(readFileSync(new URL("./fixtures/official-monitor/575-2025-R-eel-TABELLE_TIT.xlsx", import.meta.url)));
const TIT_SHA = "22cd84f9163bd0a788921f8a26c9fd5ddedd7a0ea77edbbf06d714d57413de5d";
const PDF_343 = new Uint8Array(readFileSync(new URL("./fixtures/pdf/arera-343-2026-libreoffice-incremental.pdf", import.meta.url)));
function confirmationPdf(decision) {
  const line = `DELIBERAZIONE ${decision} 1.3 I valori della componente tariffaria ARIM in vigore a decorrere dal 1 gennaio 2026, di cui alla Tabella 6 allegata alla deliberazione 588/2025/R/com, sono confermati.`;
  const stream = `BT /F1 10 Tf 50 750 Td (${line}) Tj ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let pdf = "%PDF-1.4\n";
  const offsets = [];
  for (const [index, object] of objects.entries()) { offsets.push(Buffer.byteLength(pdf)); pdf += `${index + 1} 0 obj\n${object}\nendobj\n`; }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return strToU8(pdf);
}
const PDF_98 = confirmationPdf("98/2026/R/COM");
const PDF_227 = confirmationPdf("227/2026/R/COM");
const PDF_588 = confirmationPdf("588/2025/R/COM");
const esc = (value) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A minimal SYNTHETIC workbook: sheets by name, cells by reference; strings are shared, numbers raw. */
function workbook(sheets) {
  const shared = [];
  const index = (text) => { let at = shared.indexOf(text); if (at < 0) { shared.push(text); at = shared.length - 1; } return at; };
  const files = {};
  sheets.forEach((sheet, position) => {
    const rows = new Map();
    for (const [ref, value] of Object.entries(sheet.cells)) { const row = Number(/\d+/.exec(ref)[0]); if (!rows.has(row)) rows.set(row, []); rows.get(row).push([ref, value]); }
    const xml = [...rows.entries()].sort(([a], [b]) => a - b).map(([row, cells]) => `<row r="${row}">${cells.map(([ref, value]) => typeof value === "number" || /^-?\d+(?:\.\d+)?$/.test(value) ? `<c r="${ref}"><v>${value}</v></c>` : `<c r="${ref}" t="s"><v>${index(value)}</v></c>`).join("")}</row>`).join("");
    files[`xl/worksheets/sheet${position + 1}.xml`] = strToU8(`<?xml version="1.0"?><worksheet><sheetData>${xml}</sheetData></worksheet>`);
  });
  files["xl/sharedStrings.xml"] = strToU8(`<?xml version="1.0"?><sst>${shared.map((text) => `<si><t>${esc(text)}</t></si>`).join("")}</sst>`);
  files["xl/workbook.xml"] = strToU8(`<?xml version="1.0"?><workbook><sheets>${sheets.map((sheet, position) => `<sheet name="${esc(sheet.name)}" sheetId="${position + 1}" r:id="rId${position + 1}"/>`).join("")}</sheets></workbook>`);
  files["xl/_rels/workbook.xml.rels"] = strToU8(`<?xml version="1.0"?><Relationships>${sheets.map((_, position) => `<Relationship Id="rId${position + 1}" Target="worksheets/sheet${position + 1}.xml"/>`).join("")}</Relationships>`);
  return zipSync(files);
}
const BTA6_LABEL = "Altre utenze in bassa tensione con potenza disponibile superiore a 16,5 kW";
const asosClasses = [["0", 111.11, 222.22, 3.33], ["ASOS1", 11.1, 22.2, 0.33], ["ASOS2", 12.1, 23.2, 0.34], ["ASOS3", 13.1, 24.2, 0.35]];
const ASOS = workbook(asosClasses.map(([label, fixed, power, energy], position) => ({ name: `Tab ${position + 1}`, cells: { A2: `Tabella ${position + 1}: componente ASOS (SINTETICA) - Classe di agevolazione: ${label}`, B20: BTA6_LABEL, C20: fixed, D20: power, E20: energy } })));
const ARIM = workbook([1, 2, 3, 4, 5].map((n) => ({ name: `Tabella ${n}`, cells: { A1: "altra tabella sintetica" } })).concat([{ name: "Tabella B", cells: { A2: "Tabella B: componente ARIM (SINTETICA)", C7: "centesimi di euro/punto di prelievo/anno", D7: "centesimi di euro/kW per anno", E7: "centesimi di euro/kWh", B9: "Altre utenze in bassa tensione con potenza disponibile fino a 16,5 kW", C9: 9.9, D9: 9.9, E9: 0.9, B12: BTA6_LABEL, C12: 301.01, D12: 344.02, E12: 0.1603 } }]));

// Manual fallback applies the approved workbook itself, even when automatic source discovery is unavailable.
{
  const url = "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com-TABELLE.xlsx";
  const monitor = { alerts: memoryRepository(), checks: memoryRepository(), documents: memoryRepository(), publications: memoryRepository() };
  const { record } = await validateOfficialDocument(monitor, { code: "ARERA_QUARTERLY_TABLES", period: "2026-Q3", sourceUrl: url, publicationDate: "2026-06-25", bytes: ASOS, originalName: "227-2026-R-com-TABELLE.xlsx", uploadedBy: "producer", now: NOW, fetchOfficial: async () => ASOS });
  assert.equal(record.status, "VALIDATED");
  assert.ok(record.regulatoryValues.length >= 12);
  const repositories = { regulatoryValues: memoryRepository(), approvalDomains: memoryRepository(), auditEvents: memoryRepository(), regulatoryRefreshState: memoryRepository(), regulatoryRefreshRuns: memoryRepository() };
  const result = await applyApprovedRegulatoryUpload({ document: record, original: ASOS, tenants: ["tenant_manual-test"], repositories, now: NOW });
  assert.equal(result[0].status, "SUCCESS", JSON.stringify(result));
  assert.ok(result[0].created >= 12);
  assert.ok((await repositories.regulatoryValues.list("tenant_manual-test")).every((entry) => entry.payload.sourceReference === url));
  const [state] = await repositories.regulatoryRefreshState.list("tenant_manual-test");
  assert.equal(state.payload.status, "NEVER_SUCCESSFUL", "il caricamento circoscritto non dichiara aggiornato tutto ARERA");
  assert.equal(state.payload.lastSuccessfulAt, null);
  console.log("ARERA_MANUAL_NO_DISCOVERY=PASS");
}

// 1. The trace records the cells actually used, and leaves the parser results identical.
{
  const plain = parseArera575Bta6DistributionXlsx({ body: TIT, retrievedAt: NOW, requiredYear: 2026 });
  const traced = await withAreraCellTrace(async () => parseArera575Bta6DistributionXlsx({ body: TIT, retrievedAt: NOW, requiredYear: 2026 }));
  assert.equal(traced.traced, true, "Node: the async context is available");
  assert.deepEqual(traced.result, plain, "TIT: same records with and without the trace");
  const power = traced.cells.find((entry) => entry.componentCode === "NETWORK_POWER");
  assert.deepEqual([power.sourceSha256, power.sheetPath, power.sheetName, power.cell, power.rawValue, power.originalUnit], [TIT_SHA, "xl/worksheets/sheet3.xml", "Tab 3", "I15", "3292.97", "CENT_EUR/KW/YEAR"]);
  assert.ok(power.context.some((cell) => cell.cell === "I6" || cell.cell === "E6"), "year header of the column read");
  assert.ok(power.context.some((cell) => cell.cell === "O15" && cell.value === "BTA6") && power.context.some((cell) => cell.cell === "B15" && /superiore a 16,5/.test(cell.value)));
  assert.deepEqual(traced.cells.map((entry) => `${entry.componentCode}:${entry.cell}`), ["NETWORK_FIXED:E15", "NETWORK_POWER:I15", "NETWORK_ENERGY:M15"]);

  const asosInput = { body: ASOS, sourceReference: "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com-TABELLE.xlsx", officialIdentifier: "227/2026/R/com", publicationDate: "2026-06-25", retrievedAt: NOW, effectiveFrom: "2026-07-01" };
  const asosPlain = parseAreraAsosBta6ClassesXlsx(asosInput);
  const asosTraced = await withAreraCellTrace(async () => parseAreraAsosBta6ClassesXlsx(asosInput));
  assert.deepEqual(asosTraced.result, asosPlain, "ASOS: same records with and without the trace");
  assert.equal(asosTraced.cells.length, 12);
  const class2 = asosTraced.cells.filter((entry) => entry.regulatoryVariant === "ASOS_CLASS_2");
  assert.deepEqual(class2.map((entry) => [entry.sheetName, entry.cell, entry.rawValue, entry.originalUnit]), [["Tab 3", "C20", "12.1", "CENT_EUR/POD/YEAR"], ["Tab 3", "D20", "23.2", "CENT_EUR/KW/YEAR"], ["Tab 3", "E20", "0.34", "CENT_EUR/KWH"]]);

  const arimInput = { body: ARIM, retrievedAt: NOW };
  const arimPlain = parseArera588Bta6ArimXlsx(arimInput);
  const arimTraced = await withAreraCellTrace(async () => parseArera588Bta6ArimXlsx(arimInput));
  assert.deepEqual(arimTraced.result, arimPlain, "ARIM: same records with and without the trace");
  assert.deepEqual(arimTraced.cells.map((entry) => [entry.sheetName, entry.cell, entry.rawValue]), [["Tabella B", "C12", "301.01"], ["Tabella B", "D12", "344.02"], ["Tabella B", "E12", "0.1603"]], "the BTA6 row, not the row up to 16,5 kW");
  assert.ok(arimTraced.cells[0].context.some((cell) => cell.cell === "D7" && cell.value === "centesimi di euro/kW per anno"));

  // Outside a traced run nothing is collected, and a concurrent untraced parse never leaks into a traced one.
  const [inside] = await Promise.all([withAreraCellTrace(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); return parseArera588Bta6ArimXlsx(arimInput); }), (async () => { await new Promise((resolve) => setTimeout(resolve, 1)); parseAreraAsosBta6ClassesXlsx(asosInput); })()]);
  assert.equal(inside.cells.length, 3);
  assert.ok(inside.cells.every((entry) => entry.componentCode === "ARIM"));
  console.log("ARERA_TRACE_CELLS_AND_UNCHANGED_PARSERS=PASS");
}

// 2. The report: same archived value -> CONFORME, other value -> DIFFERENZA, no archive -> FONTE_VERIFICATA, value not read or
// cell not traced -> NON_VERIFICATO; Q1-Q4 coverage and the temporal-validity proposal from the confirmations read.
{
  const tit = parseArera575Bta6DistributionXlsx({ body: TIT, retrievedAt: NOW, requiredYear: 2026, sourceReference: ARERA_575_TIT_TABLES_URL, officialIdentifier: "ARERA_TIT_ATTACHMENT:575-2025-R-eel-TABELLE_TIT.xlsx" });
  const titTrace = await withAreraCellTrace(async () => parseArera575Bta6DistributionXlsx({ body: TIT, retrievedAt: NOW, requiredYear: 2026 }));
  const asosInput = { body: ASOS, sourceReference: "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com-TABELLE.xlsx", officialIdentifier: "227/2026/R/com", publicationDate: "2026-06-25", retrievedAt: NOW, effectiveFrom: "2026-07-01" };
  const asos = await withAreraCellTrace(async () => parseAreraAsosBta6ClassesXlsx(asosInput));
  const arim = await withAreraCellTrace(async () => parseArera588Bta6ArimXlsx({ body: ARIM, retrievedAt: NOW }));
  const archived = (record, value = record.originalValue) => ({ recordId: `rv_${record.id}`, payload: { ...record, originalValue: value } });
  const asosClass0Power = asos.result.find((record) => record.regulatoryVariant === "ASOS_CLASS_0" && record.originalUnit === "CENT_EUR/KW/YEAR");
  const archive = [archived(tit[1]), ...arim.result.map((record) => archived(record)), ...asos.result.filter((record) => record !== asosClass0Power && record.regulatoryVariant !== "ASOS_CLASS_3").map((record) => archived(record)), archived(asosClass0Power, 222.21)];
  const confirmations = [
    { decision: "98/2026/R/com", effectiveFrom: "2026-04-01", confirms: "588/2025/R/com", pdfUrl: "https://www.arera.it/fileadmin/allegati/docs/26/98-2026-R-com_corretta.pdf", pdfSha256: "b".repeat(64), outcome: "CONFIRMED", mentions: { "588/2025/R/com": true }, excerpt: "sonoconfermati" },
    { decision: "227/2026/R/com", effectiveFrom: "2026-07-01", confirms: "588/2025/R/com", pdfUrl: "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com.pdf", pdfSha256: "c".repeat(64), outcome: "CONFIRMED", mentions: { "588/2025/R/com": true }, excerpt: "sonoconfermati" },
    { decision: "343/2026/R/com", effectiveFrom: "2026-10-01", confirms: "227/2026/R/com", pdfUrl: "https://www.arera.it/fileadmin/allegati/docs/26/343-2026-R-com.pdf", pdfSha256: "a".repeat(64), outcome: "CONFIRMED", mentions: { "227/2026/R/com": true, "588/2025/R/com": true }, excerpt: "sonoconfermati" },
  ];
  const report = buildAreraTraceReport({ tenantId: "tenant_test", year: 2026, candidates: [...tit, ...asos.result, ...arim.result], cells: [...titTrace.cells, ...asos.cells, ...arim.cells], confirmations, readerErrors: [], archive });
  const value = (domain) => report.values.find((item) => item.domain === domain);
  const power = value("NETWORK_POWER|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR");
  assert.deepEqual([power.delibera, power.fileName, power.sha256, power.sheetName, power.cell, power.originalText, power.originalValue, power.normalizedValue, power.originalUnit, power.normalizedUnit, power.effectiveFrom, power.effectiveTo, power.archived.value, power.difference, power.outcome], ["575/2025/R/eel", "575-2025-R-eel-TABELLE_TIT.xlsx", TIT_SHA, "Tab 3", "I15", "3292.97", 3292.97, 32.9297, "CENT_EUR/KW/YEAR", "EUR/KW/YEAR", "2026-01-01", "2027-01-01", 3292.97, 0, "CONFORME"]);
  const arimPower = value("ARIM|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR");
  assert.deepEqual([arimPower.delibera, arimPower.sheetName, arimPower.cell, arimPower.outcome], ["588/2025/R/com", "Tabella B", "D12", "CONFORME"]);
  const class0 = value("ASOS|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR|ASOS_CLASS_0");
  assert.equal(class0.outcome, "DIFFERENZA");
  assert.ok(Math.abs(class0.difference - 0.01) < 1e-9 && class0.reasons.includes("VALORE_DIVERSO"));
  assert.equal(value("ASOS|NON_DOMESTIC_BT_BTA6|EUR/KWH|ASOS_CLASS_3").outcome, "FONTE_VERIFICATA");
  assert.equal(report.values.length, 16);
  const quarters = (domain) => report.quarters.find((item) => item.domain === domain).coverage.map((item) => `${item.status}${item.confirmedBy ? `:${item.confirmedBy}` : ""}`);
  assert.deepEqual(quarters("NETWORK_POWER|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR"), ["PERIODO_DELIBERA", "PERIODO_DELIBERA", "PERIODO_DELIBERA", "PERIODO_DELIBERA"]);
  assert.deepEqual(quarters("ASOS|NON_DOMESTIC_BT_BTA6|EUR/KWH|ASOS_CLASS_1"), ["NON_VERIFICATO", "NON_VERIFICATO", "DECORRENZA_DELIBERA", "CONFERMATO:343/2026/R/com"], "ASOS Q1-Q2 not deduced from the 227 values");
  assert.deepEqual(quarters("ARIM|NON_DOMESTIC_BT_BTA6|EUR/KWH"), ["DECORRENZA_DELIBERA", "CONFERMATO:98/2026/R/com", "CONFERMATO:227/2026/R/com", "CONFERMATO:343/2026/R/com"]);
  const proposal = (domain) => report.temporalValidityProposal.find((item) => item.domain === domain);
  assert.deepEqual(proposal("ASOS|NON_DOMESTIC_BT_BTA6|EUR/KWH|ASOS_CLASS_1"), { domain: "ASOS|NON_DOMESTIC_BT_BTA6|EUR/KWH|ASOS_CLASS_1", decorrenzaNormativa: "2026-07-01", scadenzaEffettiva: null, ultimaConfermaUfficiale: "343/2026/R/com (dal 2026-10-01)", coperturaConfermataFinoA: "2026-12-31", periodoSuccessivoNonVerificatoDal: "2027-01-01", basis: proposal("ASOS|NON_DOMESTIC_BT_BTA6|EUR/KWH|ASOS_CLASS_1").basis });
  assert.deepEqual([proposal("NETWORK_POWER|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR").scadenzaEffettiva, proposal("NETWORK_POWER|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR").coperturaConfermataFinoA], ["2027-01-01", "2026-12-31"]);

  // A record whose cell was not traced is never reported as verified.
  const untraced = buildAreraTraceReport({ tenantId: "tenant_test", year: 2026, candidates: tit, cells: [], confirmations: [], readerErrors: [], archive });
  assert.deepEqual(untraced.values.find((item) => item.componentCode === "NETWORK_POWER").reasons, ["CELLA_NON_TRACCIATA"]);
  // Sources not read, archive not readable.
  const unread = buildAreraTraceReport({ tenantId: "tenant_test", year: 2026, candidates: null, cells: [], confirmations: [], readerErrors: ["ARERA_BTA6:ARERA_HTTP_404"], archive: null });
  assert.ok(unread.values.every((item) => item.outcome === "NON_VERIFICATO" && item.reasons[0] === "FONTI_ARERA_NON_LETTE" && item.cell === null && item.originalValue === null));
  assert.ok(unread.quarters.every((item) => item.coverage.every((quarter) => quarter.status === "NON_VERIFICATO")));
  const noArchive = buildAreraTraceReport({ tenantId: "tenant_test", year: 2026, candidates: tit, cells: titTrace.cells, confirmations: [], readerErrors: [], archive: null });
  assert.deepEqual([noArchive.values.find((item) => item.componentCode === "NETWORK_POWER").outcome, noArchive.archiveComparison], ["FONTE_VERIFICATA", "NON_DISPONIBILE"]);
  console.log("ARERA_TRACE_REPORT_OUTCOMES=PASS");
}

// 3. The service in test mode: real TIT on a synthetic ARERA site, 343 confirmation PDF (synthetic fixture), missing 588 and
// missing CDISPD/TIME files. Nothing is written into the archive; the reader returns the same values with and without trace.
{
  const html = (body) => ({ body: strToU8(`<html><body>${body}</body></html>`), type: "text/html" });
  const site = (overrides = {}) => new Map(Object.entries({
    [ARERA_DISTRIBUTION_PAGE]: html(`<a href="${ARERA_575_TIT_TABLES_URL}">Tabelle TIT 2024-2027</a>`),
    [ARERA_575_TIT_TABLES_URL]: { body: TIT, type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    [ARERA_TRANSMISSION_PAGE]: html(`<table><tr><th>Categoria</th><th>Anno 2024</th><th>Anno 2025</th><th>Anno 2026</th></tr><tr><td>d) Altre utenze in bassa tensione</td><td>1,057</td><td>1,189</td><td>1,190</td></tr></table>`),
    [ARERA_575_PAGE]: html("<table><tr><th>Anno</th><th>s1</th><th>mis</th><th>s2</th><th>s3</th></tr><tr><td>2026</td><td>2.304,00</td><td>1.954,48</td><td>2.352,00</td><td>1,190</td></tr></table>"),
    [ARERA_SYSTEM_CHARGES_PAGE]: html(`<ul><li>dal 01.10.26: delibera <a href="https://www.arera.it/atti-e-provvedimenti/dettaglio/26/343-26">343/2026/R/com</a></li><li>dal 01.07.26: delibera <a href="https://www.arera.it/atti-e-provvedimenti/dettaglio/26/227-26">227/2026/R/com</a></li><li>dal 01.04.26: delibera <a href="https://www.arera.it/atti-e-provvedimenti/dettaglio/26/98-26">98/2026/R/com</a></li></ul>`),
    "https://www.arera.it/atti-e-provvedimenti/dettaglio/26/343-26": html(`<a href="https://www.arera.it/fileadmin/allegati/docs/26/343-2026-R-com.pdf">Deliberazione</a>`),
    "https://www.arera.it/fileadmin/allegati/docs/26/343-2026-R-com.pdf": { body: PDF_343, type: "application/pdf" },
    "https://www.arera.it/fileadmin/allegati/docs/26/98-2026-R-com_corretta.pdf": { body: PDF_98, type: "application/pdf" },
    "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com.pdf": { body: PDF_227, type: "application/pdf" },
    "https://www.arera.it/fileadmin/allegati/docs/25/588-2025-R-com.pdf": { body: PDF_588, type: "application/pdf" },
    "https://www.arera.it/atti-e-provvedimenti/dettaglio/26/227-26": html(`<a href="https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com-TABELLE.xlsx">Tabelle</a>`),
    "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com-TABELLE.xlsx": { body: ASOS, type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    ...overrides,
  }));
  const fetchFor = (routes) => async (input) => { const url = new URL(String(input)); const hit = routes.get(`${url.origin}${url.pathname}`); return hit ? new Response(hit.body, { status: 200, headers: { "content-type": hit.type } }) : new Response("", { status: 404 }); };
  const powerRow = { collection: "regulatory-values", tenantId: "tenant_energia-priva", recordId: "rv_power", payload: { componentCode: "NETWORK_POWER", customerScope: "NON_DOMESTIC_BT_BTA6", originalUnit: "CENT_EUR/KW/YEAR", originalValue: 3292.97, effectiveFrom: "2026-01-01", effectiveTo: "2027-01-01", sourceSha256: TIT_SHA, sourceReference: ARERA_575_TIT_TABLES_URL } };
  const run = async (routes, seed) => {
    const backend = memoryBackend(seed);
    const official = createOfficialFetch({ fetchImpl: fetchFor(routes), now: () => NOW, sleep: async () => undefined, retries: 1 });
    const result = await runRegulatoryJob({ store: createServiceStore(backend), fetcher: official.fetch, recorded: official.recorded, tenants: ["tenant_energia-priva"], now: NOW, mode: "DRY_RUN", nextCheckAt: "2026-11-30T03:40:00.000Z", runId: "svc_regulatory_trace_test", only: "arera" });
    assert.deepEqual(backend.writes, [], "test mode: nothing written into the real archive");
    return result;
  };
  const report = (await run(site(), [powerRow])).areraTrace[0];
  assert.equal(report.readOnly, true);
  const power = report.values.find((item) => item.componentCode === "NETWORK_POWER");
  assert.deepEqual([power.sheetName, power.cell, power.originalText, power.sha256, power.url, power.archived.recordId, power.outcome], ["Tab 3", "I15", "3292.97", TIT_SHA, ARERA_575_TIT_TABLES_URL, "rv_power", "CONFORME"]);
  assert.ok(report.values.filter((item) => item.componentCode !== "NETWORK_POWER").every((item) => item.outcome === "NON_VERIFICATO"), "588 missing: ARIM and ASOS not verified, never filled in");
  assert.ok(report.readerErrors.some((error) => error.startsWith("ARERA_TARIFFS:")), JSON.stringify(report.readerErrors));
  const q4 = report.confirmations.find((item) => item.decision === "343/2026/R/com");
  assert.deepEqual([q4.effectiveFrom, q4.confirms, q4.outcome, q4.pdfUrl.endsWith("343-2026-R-com.pdf"), q4.mentions["227/2026/R/com"]], ["2026-10-01", "227/2026/R/com", "CONFIRMED", true, true]);
  assert.match(q4.pdfSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(report.quarters.find((item) => item.domain === "NETWORK_POWER|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR").coverage.map((item) => item.status), ["PERIODO_DELIBERA", "PERIODO_DELIBERA", "PERIODO_DELIBERA", "PERIODO_DELIBERA"]);

  const different = (await run(site(), [{ ...powerRow, payload: { ...powerRow.payload, originalValue: 3292.96 } }])).areraTrace[0].values.find((item) => item.componentCode === "NETWORK_POWER");
  assert.equal(different.outcome, "DIFFERENZA");
  assert.equal(Math.round(different.difference * 100) / 100, 0.01);

  // Missing and unreadable workbook: NON_VERIFICATO with the reader's error; no value is deduced.
  for (const routes of [site({ [ARERA_575_TIT_TABLES_URL]: undefined }), site({ [ARERA_575_TIT_TABLES_URL]: { body: strToU8("not a workbook"), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" } })]) {
    for (const [key, entry] of [...routes.entries()]) if (entry === undefined) routes.delete(key);
    const missing = (await run(routes, [powerRow])).areraTrace[0];
    const value = missing.values.find((item) => item.componentCode === "NETWORK_POWER");
    assert.equal(value.outcome, "NON_VERIFICATO");
    assert.equal(value.originalValue, null);
    assert.ok(missing.readerErrors.some((error) => error.startsWith("ARERA_BTA6:")), JSON.stringify(missing.readerErrors));
  }

  // The reader returns the same values with and without the trace (the refresh compares exactly these).
  const readOnce = async (traced) => {
    const official = createOfficialFetch({ fetchImpl: fetchFor(site()), now: () => NOW, sleep: async () => undefined, retries: 1 });
    const reader = createAreraRegulatorySourceReader({ fetcher: official.fetch });
    const records = traced ? (await withAreraCellTrace(() => reader.load({ tenantId: "tenant_energia-priva", retrievedAt: NOW }))).result : await reader.load({ tenantId: "tenant_energia-priva", retrievedAt: NOW });
    return { records, errors: reader.lastErrors() };
  };
  assert.deepEqual(await readOnce(true), await readOnce(false));
  // Publication mode carries no trace report (unchanged path; synthetic memory archive only).
  {
    const official = createOfficialFetch({ fetchImpl: fetchFor(site()), now: () => NOW, sleep: async () => undefined, retries: 1 });
    const published = await runRegulatoryJob({ store: createServiceStore(memoryBackend([])), fetcher: official.fetch, recorded: official.recorded, tenants: ["tenant_energia-priva"], now: NOW, mode: "PUBLISH", nextCheckAt: "2026-11-30T03:40:00.000Z", runId: "svc_regulatory_trace_publish_test", only: "arera" });
    assert.equal(published.areraTrace, undefined);
  }
  console.log("ARERA_TRACE_SERVICE_DRY_RUN_READ_ONLY=PASS");

  // 4. Preview without database (Tony 29/11/2026): the official XLSX and PDF are still read cell by cell through the handler; the
  // Preview has no archive: source verification stays meaningful and no archive is sought; no secret in the report.
  {
    const { handle } = await import("../services/dati-ufficiali/src/handler.ts");
    const SECRET = "preview-cron-secret-0123456789abcdef";
    const response = await handle(new Request("https://anteprima.example/api/run?job=regulatory&scope=arera", { headers: { authorization: `Bearer ${SECRET}` } }), { CRON_SECRET: SECRET, VERCEL_ENV: "preview", OFFICIAL_DATA_TENANT_IDS: "tenant_energia-priva" }, { fetchImpl: fetchFor(site()), now: () => NOW, sleep: async () => undefined });
    const text = await response.text(); const body = JSON.parse(text);
    assert.equal(response.status, 200, text.slice(0, 300));
    assert.deepEqual([body.environment, body.database, body.mode, body.dryRun.persisted], ["PREVIEW", "NONE", "DRY_RUN", false]);
    const preview = body.areraTrace.find((item) => item.tenantId === "tenant_energia-priva") ?? body.areraTrace[0];
    const power = preview.values.find((item) => item.componentCode === "NETWORK_POWER");
    assert.deepEqual([power.sheetName, power.cell, power.originalText, power.sha256, power.outcome], ["Tab 3", "I15", "3292.97", TIT_SHA, "FONTE_VERIFICATA"]);
    assert.deepEqual([preview.archiveReadable, preview.archiveComparison], [false, "NON_PREVISTO"]);
    assert.ok(preview.values.filter((item) => item.componentCode !== "NETWORK_POWER").every((item) => item.outcome === "NON_VERIFICATO"), "588 missing in this site: same outcome as without Preview");
    assert.equal(preview.confirmations.find((item) => item.decision === "343/2026/R/com").outcome, "CONFIRMED", "the 343 PDF is read in Preview too");
    assert.deepEqual(preview.confirmations.filter((item) => item.confirms === "588/2025/R/com").map((item) => [item.decision, item.outcome]), [["98/2026/R/com", "CONFIRMED"], ["227/2026/R/com", "CONFIRMED"]]);
    assert.ok(body.downloads.some((doc) => doc.sha256 === TIT_SHA));
    for (const pdf of ["588-2025-R-com.pdf", "98-2026-R-com_corretta.pdf", "227-2026-R-com.pdf", "343-2026-R-com.pdf"]) {
      assert.ok(body.downloads.some((doc) => doc.url.endsWith(pdf)), `${pdf} downloaded in Preview`);
    }
    assert.ok(!text.includes(SECRET), "no secret in the report");
    console.log("ARERA_TRACE_PREVIEW_WITHOUT_DATABASE=PASS");
  }
}
// 5. Tony 3/12/2026 (decisione definitiva ARERA): the document is the authoritative source; the archive comparison only classifies
// what the archive needs: NUOVO (verified source not archived yet, not an error), INVARIATO, DA_AGGIORNARE, NON_PUBBLICABILE; no
// classification when the comparison is not performed (Preview, archive not readable). The conversion
// c€ -> € (divide by 100) is checked: a value converted wrongly is never publishable.
{
  const tit = parseArera575Bta6DistributionXlsx({ body: TIT, retrievedAt: NOW, requiredYear: 2026, sourceReference: ARERA_575_TIT_TABLES_URL, officialIdentifier: "ARERA_TIT_ATTACHMENT:575-2025-R-eel-TABELLE_TIT.xlsx" });
  const trace = await withAreraCellTrace(async () => parseArera575Bta6DistributionXlsx({ body: TIT, retrievedAt: NOW, requiredYear: 2026 }));
  const power = (report) => report.values.find((item) => item.domain === "NETWORK_POWER|NON_DOMESTIC_BT_BTA6|EUR/KW/YEAR");
  const build = (candidates, archive, compareArchive) => buildAreraTraceReport({ tenantId: "tenant_test", year: 2026, candidates, cells: trace.cells, confirmations: [], readerErrors: [], archive, compareArchive });
  const record = tit.find((item) => item.componentCode === "NETWORK_POWER");
  assert.ok(Math.abs(record.normalizedValue - record.originalValue / 100) < 1e-12, "the reader converts c€ to € by dividing by 100");
  const archivedAs = (value, extra = {}) => [{ recordId: "rv_power", payload: { ...record, originalValue: value, ...extra } }];
  // NUOVO: read correctly, nothing archived with the same validity.
  const fresh = power(build(tit, []));
  assert.deepEqual([fresh.outcome, fresh.aggiornamento], ["FONTE_VERIFICATA", "NUOVO"]);
  assert.ok(!fresh.reasons.some((reason) => /CONVERSIONE|CELLA/.test(reason)), "a new value is not an anomaly");
  // No comparison (Preview, or archive not readable): the source is verified, nothing is said about the archive.
  for (const report of [build(tit, archivedAs(record.originalValue), false), build(tit, null)]) assert.deepEqual([power(report).outcome, power(report).aggiornamento], ["FONTE_VERIFICATA", null]);
  // INVARIATO and DA_AGGIORNARE.
  assert.deepEqual([power(build(tit, archivedAs(record.originalValue))).aggiornamento], ["INVARIATO"]);
  assert.deepEqual([power(build(tit, archivedAs(record.originalValue + 1))).aggiornamento], ["DA_AGGIORNARE"]);
  assert.deepEqual([power(build(tit, archivedAs(record.originalValue, { effectiveTo: null }))).aggiornamento], ["DA_AGGIORNARE"], "a different validity needs an update");
  // Wrong conversion (value or unit): NON_VERIFICATO, never publishable, whatever the archive holds.
  for (const wrong of [{ normalizedValue: record.originalValue }, { normalizedValue: record.normalizedValue * 10 }, { normalizedUnit: "CENT_EUR/KW/YEAR" }]) {
    const bad = power(build(tit.map((item) => item === record ? { ...item, ...wrong } : item), archivedAs(record.originalValue)));
    assert.equal(bad.outcome, "NON_VERIFICATO", JSON.stringify(wrong)); assert.equal(bad.aggiornamento, "NON_PUBBLICABILE");
    assert.ok(bad.reasons.some((reason) => reason.startsWith("CONVERSIONE_NON_COERENTE")), JSON.stringify(bad.reasons));
  }
  // Every value carries its classification; values not read are not publishable.
  const unread = build(null, []);
  assert.ok(unread.values.every((item) => item.aggiornamento === "NON_PUBBLICABILE"));
}
console.log("ARERA_ARCHIVE_UPDATE_AND_CONVERSION=PASS");
console.log("official-data-service-arera-trace: OK");
