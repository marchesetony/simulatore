// Tony (25/11/2026, attività 01 "Affidabilità della lettura bollette"): each field says LETTO / CALCOLATO / STIMATO / ASSENTE,
// apart from how far it can be trusted; absent is never zero (documented zero, absent, not applicable, not interpretable); the
// indispensable fields not verified stop definitive proposals. Synthetic data only: no real customer, POD or supplier.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseBillReading } from "../app/lib/reading/bill-reader.ts";
import { checkBillReading } from "../app/lib/reading/bill-reader-checks.ts";
import { toStructuredBill } from "../app/lib/reading/bill-reader-map.ts";
import { structuredBillFields } from "../app/lib/ingestion/structured-bill.ts";
import { assertDefinitiveBillFields, traceBillFields } from "../app/lib/reading/bill-field-trace.ts";
import { approveDocumentVersion, billFieldTraceOf, confirmBillFields, ingestBill, LocalBillRepository, LocalDocumentStorage, toPublicDocument } from "../app/lib/foundation/real-bill.ts";

const sc = (etichetta, tipo, quota, importo, extra = {}) => ({ etichetta, tipo, quota, quantita: "", unita: "", prezzoMedio: "", unitaPrezzo: "", importo, pagina: 2, ...extra });
const HOUSEHOLD = {
  tipoDocumento: "BOLLETTA_COMPLETA", vettore: "EE", tipoCliente: "DOMESTICO", livelloTensione: "BT",
  fornitore: "VENDITORE DI PROVA S.R.L.", intestatario: "MARIO PROVA", codiceFiscalePartitaIva: "PRVMRA80A01H501U", pod: "IT001E12345678",
  tipoClienteStampato: "Domestico residente", potenzaImpegnataKw: "3", potenzaDisponibileKw: "3,3",
  periodoStampato: "01/09/2026 - 30/09/2026", periodoDal: "2026-09-01", periodoAl: "2026-09-30",
  consumoFatturato: "300", consumoF1: "100", consumoF2: "100", consumoF3: "100", consumoAnnuo: "3.600", totaleBolletta: "100,00",
  pcvMensile: "8,50", spread: "0,015 €/kWh",
  scontrino: [sc("Quota per consumi", "QUOTA_TOTALE", "CONSUMI", "100,00", { quantita: "300", unita: "kWh" }), sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")],
  dettaglio: [],
  fonti: [{ campo: "intestatario", pagina: 1, testo: "MARIO PROVA" }, { campo: "consumoFatturato", pagina: 2, testo: "300 kWh" }],
  assenti: [],
};
const read = (overrides = {}) => {
  const reading = parseBillReading({ ...HOUSEHOLD, ...overrides });
  return { reading, structured: toStructuredBill({ reading, checks: checkBillReading(reading), reread: false }) };
};
/** The bill fields as stored after reading; `confirmed` lists the ones the operator confirmed. */
const fieldsOf = (structured, confirmed = []) => Object.fromEntries(Object.entries(structuredBillFields(structured)).map(([name, field]) => [name, { ...field, confirmed: confirmed.includes(name) }]));
const ALL = ["supplier", "pod", "customerName", "billingPeriod", "annualConsumption", "billedConsumption", "totalAmount"];
const trace = (overrides = {}, confirmed = []) => { const { structured } = read(overrides); return traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, confirmed) }); };
const field = (result, key) => result.fields.find((item) => item.key === key);
const codes = (result) => result.issues.map((item) => item.code);
const open = (result) => result.openIssues.map((item) => item.code);

// 1. Complete household bill: read fields are LETTO with their page; the PDR does not apply; nothing stops the proposal.
{
  const result = trace();
  assert.equal(result.vector, "EE");
  assert.deepEqual([field(result, "intestatario").provenance, field(result, "intestatario").page, field(result, "intestatario").method], ["LETTO", 1, "LETTURA_AI"]);
  assert.equal(field(result, "intestatario").reliability, "DA_VERIFICARE", "read by the AI, not yet confirmed");
  assert.deepEqual([field(result, "pdr").presence, field(result, "pdr").indispensable], ["NON_APPLICABILE", false]);
  assert.equal(field(result, "consumoTotale").reliability, "COERENTE", "F1 + F2 + F3 add up to the total");
  assert.equal(field(result, "tipoCliente").value, "Domestico");
  assert.equal(field(result, "residenza").value, "Residente");
  assert.equal(result.definitiveAllowed, true, open(result).join());
  const confirmed = trace({}, ALL);
  assert.equal(field(confirmed, "intestatario").reliability, "VERIFICATO_OPERATORE");
}
console.log("COMPLETE=PASS");

// 2. Missing fields: ASSENTE with the reader's reason, never a number; indispensable ones block, optional ones do not.
{
  const result = trace({ intestatario: "", potenzaImpegnataKw: "", potenzaDisponibileKw: "", consumoFatturato: "", consumoF1: "", consumoF2: "", consumoF3: "", pcvMensile: "", spread: "",
    scontrino: [sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")], assenti: [{ campo: "intestatario", motivo: "non stampato nella pagina letta" }] });
  assert.deepEqual([field(result, "intestatario").provenance, field(result, "intestatario").presence, field(result, "intestatario").value, field(result, "intestatario").note], ["ASSENTE", "ASSENTE", "", "non stampato nella pagina letta"]);
  assert.equal(field(result, "consumoTotale").value, "", "absent consumption is not zero");
  for (const code of ["HOLDER_MISSING", "CONSUMPTION_MISSING", "POWER_COMMITTED_MISSING"]) assert.ok(open(result).includes(code), code);
  assert.equal(result.definitiveAllowed, false);
  assert.throws(() => assertDefinitiveBillFields(result), /SOURCE_BILL_FIELDS_UNVERIFIED/);
  assert.equal(field(result, "pcv"), undefined, "an optional value not printed is not an error");
  assert.ok(!result.issues.some((item) => item.field === "pcv" || item.field === "spread"));
}
console.log("MISSING=PASS");

// 3. Real zeros: a printed 0 kWh is a documented zero (never "not read"), the reader is not sent back for it.
{
  const zero = { consumoFatturato: "0", consumoF1: "0", consumoF2: "0", consumoF3: "0", scontrino: [sc("Quota per consumi", "QUOTA_TOTALE", "CONSUMI", "100,00", { quantita: "0", unita: "kWh" }), sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")] };
  const { reading, structured } = read(zero);
  assert.ok(!checkBillReading(reading).some((check) => check.code === "CONSUMPTION_MISSING"), "a printed zero is not missing");
  assert.equal(structured.billedConsumption.value, 0);
  const result = traceBillFields({ structuredBill: structured, fields: fieldsOf(structured) });
  assert.deepEqual([field(result, "consumoTotale").presence, field(result, "consumoTotale").provenance], ["ZERO_DOCUMENTATO", "LETTO"]);
  assert.ok(codes(result).includes("CONSUMPTION_ZERO"));
  assert.equal(result.definitiveAllowed, true, open(result).join());
  // A printed zero total without bands stays 0 (before 25/11 it became "not read"); alone, the operator confirms it.
  const { structured: totalOnly } = read({ ...zero, consumoF1: "", consumoF2: "", consumoF3: "" });
  assert.deepEqual([totalOnly.billedConsumption.status, totalOnly.billedConsumption.value], ["FOUND", 0]);
  const alone = traceBillFields({ structuredBill: totalOnly, fields: fieldsOf(totalOnly) });
  assert.ok(open(alone).includes("CONSUMPTION_ZERO"));
  assert.equal(traceBillFields({ structuredBill: totalOnly, fields: fieldsOf(totalOnly, ALL) }).definitiveAllowed, true);
  // A zero total contradicted by the scontrino's quota: the quota's kWh are used (as before), and the gap is to confirm.
  const { structured: quotaWins } = read({ ...zero, consumoF1: "", consumoF2: "", consumoF3: "", scontrino: [sc("Quota per consumi", "QUOTA_TOTALE", "CONSUMI", "100,00", { quantita: "250", unita: "kWh" }), sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")] });
  assert.deepEqual([quotaWins.billedConsumption.value, quotaWins.readingDerived[0].method], [250, "QUOTA_CONSUMI_SCONTRINO"]);
  // Gas: zero Smc printed is not missing either; absent is.
  const gas = { vettore: "GAS", pod: "", pdr: "12345678901234", consumoSmc: "0", consumoFatturato: "0", consumoF1: "", consumoF2: "", consumoF3: "" };
  assert.ok(!checkBillReading(parseBillReading({ ...HOUSEHOLD, ...gas })).some((check) => check.code === "CONSUMPTION_MISSING"));
  assert.ok(checkBillReading(parseBillReading({ ...HOUSEHOLD, ...gas, consumoSmc: "", consumoFatturato: "" })).some((check) => check.code === "CONSUMPTION_MISSING"));
}
console.log("ZEROS=PASS");

// 4. Incoherent data: bands that do not give the total, type against printed use. They block until confirmed or read again.
{
  const result = trace({ consumoF1: "100", consumoF2: "100", consumoF3: "150" });
  assert.ok(open(result).includes("BANDS_SUM"));
  assert.equal(field(result, "consumoTotale").reliability, "INCOERENTE");
  const confirmed = trace({ consumoF1: "100", consumoF2: "100", consumoF3: "150" }, ALL);
  assert.equal(confirmed.definitiveAllowed, true, "the operator confirmed the consumption against the bill");
  assert.equal(field(confirmed, "consumoTotale").reliability, "VERIFICATO_OPERATORE");
  // The total printed as 0 with bands that sum to 300: the value used is F1 + F2 + F3, CALCOLATO, and the gap stays reported.
  const derived = trace({ consumoFatturato: "0" });
  assert.deepEqual([field(derived, "consumoTotale").provenance, field(derived, "consumoTotale").method], ["CALCOLATO", "FORMULA"]);
  assert.match(field(derived, "consumoTotale").note, /F1 \+ F2 \+ F3/);
  assert.ok(open(derived).includes("BANDS_SUM"));
  // Type read as household but printed "Altri usi": blocked, no confirmation can settle it without a new reading.
  const conflict = trace({ tipoClienteStampato: "Altri usi" }, ALL);
  assert.ok(open(conflict).includes("CUSTOMER_TYPE_CONFLICT"));
  assert.equal(conflict.definitiveAllowed, false);
  const period = trace({ periodoStampato: "", periodoDal: "2026-09-30", periodoAl: "2026-09-01" }, ALL);
  assert.ok(open(period).includes("PERIOD_INVALID"), "inverted dates are refused when read, and stay blocking");
  assert.equal(field(period, "periodo").presence, "NON_INTERPRETABILE");
}
console.log("INCOHERENT=PASS");

// 5. Wrong POD: wrong shape blocks; letters where digits belong (O/0) must be confirmed against the bill.
{
  const short = trace({ pod: "IT001E1234567" }, ALL);
  assert.ok(open(short).includes("POD_FORMAT")); assert.equal(field(short, "pod").reliability, "INCOERENTE");
  const ambiguous = trace({ pod: "IT001E1234567O" });
  assert.ok(open(ambiguous).includes("POD_AMBIGUOUS"));
  assert.equal(trace({ pod: "IT001E1234567O" }, ALL).definitiveAllowed, true, "confirmed by the operator");
  assert.ok(open(trace({ pod: "" })).includes("POD_MISSING"));
  const gas = trace({ vettore: "GAS", pod: "", pdr: "1234567890123", consumoSmc: "500", consumoFatturato: "500", consumoF1: "", consumoF2: "", consumoF3: "", potenzaImpegnataKw: "" }, ALL);
  assert.deepEqual([gas.vector, open(gas).includes("PDR_FORMAT"), field(gas, "pod").presence], ["GAS", true, "NON_APPLICABILE"]);
  assert.equal(field(gas, "potenzaImpegnata"), undefined, "power does not apply to gas");
}
console.log("POD=PASS");

// 6. Consumption not reconciled with the scontrino: reported on the total, confirmed by the operator.
{
  const result = trace({ scontrino: [sc("Quota per consumi", "QUOTA_TOTALE", "CONSUMI", "100,00", { quantita: "400", unita: "kWh" }), sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")] });
  assert.ok(open(result).includes("CONSUMPTION_VS_SCONTRINO"));
  const total = trace({ scontrino: [sc("Quota per consumi", "QUOTA_TOTALE", "CONSUMI", "90,00", { quantita: "300", unita: "kWh" }), sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")] });
  assert.ok(open(total).includes("SCONTRINO_TOTAL"), "scontrino rows do not give the bill total");
  assert.equal(field(total, "totaleBolletta").reliability, "INCOERENTE");
}
console.log("RECONCILIATION=PASS");

// 7. Absent or implausible power: committed power blocks (network quotas), available/max are optional.
{
  const absent = trace({ potenzaImpegnataKw: "", potenzaDisponibileKw: "" }, ALL);
  assert.ok(open(absent).includes("POWER_COMMITTED_MISSING"));
  assert.equal(field(absent, "potenzaImpegnata").presence, "ASSENTE");
  assert.equal(field(absent, "potenzaDisponibile").presence, "ASSENTE");
  const below = trace({ potenzaImpegnataKw: "6", potenzaDisponibileKw: "3,3" }, ALL);
  assert.ok(codes(below).includes("POWER_AVAILABLE_BELOW_COMMITTED")); assert.equal(below.definitiveAllowed, true, "a warning, not a block");
  assert.ok(open(trace({ potenzaImpegnataKw: "0" }, ALL)).includes("POWER_COMMITTED_INVALID"));
  // Tony (26/11/2026): a committed power printed in the supply data (as stored by earlier readers) is a documentary source: no
  // block when the reader's own field is empty. The available power alone never stands in for it.
  const { structured } = read({ potenzaImpegnataKw: "" });
  const fromFacts = { ...structured, extendedFacts: [...structured.extendedFacts, { code: "POWER_COMMITTED", value: "4,5", unit: "kW", status: "FOUND" }] };
  const recovered = traceBillFields({ structuredBill: fromFacts, fields: fieldsOf(fromFacts, ALL) });
  assert.deepEqual([field(recovered, "potenzaImpegnata").provenance, field(recovered, "potenzaImpegnata").value, recovered.definitiveAllowed], ["LETTO", "4,5 kW", true]);
  assert.match(field(recovered, "potenzaImpegnata").note, /dati di fornitura/);
  const fromProfile = { ...structured, supplyProfile: { ...structured.supplyProfile, powerCommitted: { rawValue: "6 kW", normalizedValue: null, status: "FOUND" } } };
  assert.equal(traceBillFields({ structuredBill: fromProfile, fields: fieldsOf(fromProfile, ALL) }).definitiveAllowed, true);
  assert.ok(open(traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) })).includes("POWER_COMMITTED_MISSING"), "available 3,3 kW alone does not replace the committed power");
}
console.log("POWER=PASS");

// 8. Ambiguous OCR numbers: never turned into a smaller number, kept as "not interpretable".
{
  const { structured } = read({ consumoF1: "1O0", potenzaImpegnataKw: "3l5" });
  assert.equal(structured.f1Consumption.status, "NOT_FOUND", "1O0 is not 10");
  assert.deepEqual(structured.readingUninterpretable.map((item) => item.field).sort(), ["consumoF1", "potenzaImpegnataKw"]);
  const result = traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) });
  assert.equal(field(result, "consumoF1").presence, "NON_INTERPRETABILE");
  assert.match(field(result, "consumoF1").note, /1O0/);
  assert.equal(field(result, "potenzaImpegnata").presence, "NON_INTERPRETABILE");
  assert.ok(codes(result).includes("BANDS_PARTIAL"));
  assert.equal(result.definitiveAllowed, false, "committed power not interpretable");
}
console.log("OCR=PASS");

// 9. Household and business documents; type estimated only from the tax code is uncertain and blocks.
{
  const business = trace({ tipoCliente: "ALTRI_USI", tipoClienteStampato: "Altri usi", intestatario: "AZIENDA PROVA SRL", codiceFiscalePartitaIva: "01234567890", potenzaImpegnataKw: "15", potenzaDisponibileKw: "16,5" }, ALL);
  assert.deepEqual([field(business, "tipoCliente").value, field(business, "tipoCliente").provenance, business.definitiveAllowed], ["Non domestico (business)", "LETTO", true]);
  assert.equal(field(business, "residenza"), undefined);
  const estimated = trace({ tipoCliente: "NON_DETERMINABILE", tipoClienteStampato: "" }, ALL);
  assert.deepEqual([field(estimated, "tipoCliente").provenance, field(estimated, "tipoCliente").reliability], ["STIMATO", "INCOERENTE"]);
  assert.ok(open(estimated).includes("CUSTOMER_TYPE_ESTIMATED"));
  assert.ok(estimated.uncertainFields.includes("Tipo cliente"));
  // P1 (Elios): "Domestico non residente" printed in one phrase gives the use and the residence.
  const nonResident = trace({ tipoCliente: "NON_DETERMINABILE", tipoClienteStampato: "Domestico non residente" }, ALL);
  assert.deepEqual([field(nonResident, "tipoCliente").value, field(nonResident, "tipoCliente").provenance, field(nonResident, "residenza").value], ["Domestico", "CALCOLATO", "Non residente"]);
  const { structured } = read({ tipoClienteStampato: "Domestico non residente" });
  assert.equal(structured.supplyProfile.domesticResidenceStatus.normalizedValue, "NON_RESIDENT");
  assert.equal(read({ tipoClienteStampato: "Domestico" }).structured.supplyProfile.domesticResidenceStatus.normalizedValue, "UNKNOWN", "nothing derived when the residence is not printed");
  const unknown = trace({ tipoCliente: "NON_DETERMINABILE", tipoClienteStampato: "", codiceFiscalePartitaIva: "" }, ALL);
  assert.ok(open(unknown).includes("CUSTOMER_TYPE_UNKNOWN"));
  assert.ok(codes(trace({ codiceFiscalePartitaIva: "PRVMRA80A01" })).includes("TAX_ID_FORMAT"));
}
console.log("CUSTOMER_TYPE=PASS");

// 10. Annual consumption: read, or estimated and labelled; never written as declared.
{
  assert.equal(field(trace(), "consumoAnnuo").provenance, "LETTO");
  const estimated = trace({ consumoAnnuo: "" });
  assert.deepEqual([field(estimated, "consumoAnnuo").provenance, field(estimated, "consumoAnnuo").value], ["STIMATO", "3600 kWh"]);
  assert.match(field(estimated, "consumoAnnuo").note, /CONSUMO ANNUO STIMATO/);
}
console.log("ANNUAL=PASS");

// 11. Bills stored before the structured reading and stored readings: traced from what is stored, nothing re-read.
{
  const legacyFields = Object.fromEntries(ALL.map((name) => [name, { value: name === "billingPeriod" ? "2026-09-01 - 2026-09-30" : name === "pod" ? "IT001E12345678" : "1", confidence: 1, source: "embedded-text", confirmed: true }]));
  const legacy = traceBillFields({ structuredBill: null, fields: legacyFields, vector: "EE" });
  assert.equal(legacy.structuredReading, false);
  assert.ok(codes(legacy).includes("LEGACY_READING"));
  assert.equal(legacy.definitiveAllowed, true, "approved legacy bills keep working");
  const root = await mkdtemp(path.join(os.tmpdir(), "field-trace-"));
  try {
    const tenantId = "tenant_prova-a";
    const { structured } = read({ consumoF3: "150" });
    const document = await ingestBill({ tenantId, fileName: "prova.pdf", contentType: "application/pdf", bytes: new Uint8Array(Buffer.from("%PDF-1.7 prova", "latin1")), maxBytes: 100_000, storage: new LocalDocumentStorage(root), repository: new LocalBillRepository(root), audit: { async record() {} }, structuredExtractor: { async extract() { return structured; } } });
    const shown = toPublicDocument(document);
    assert.equal(shown.fieldTrace.definitiveAllowed, false);
    assert.ok(shown.fieldTrace.openIssues.some((item) => item.code === "BANDS_SUM"));
    assert.ok(!JSON.stringify(shown.fieldTrace).includes("MARIO PROVA\",\"page\":1,\"text"), "no source text copied into the trace");
    const confirmed = confirmBillFields({ document, tenantId, sourceVersionId: document.currentVersionId, fields: ALL, at: "2026-11-25T10:00:00.000Z" });
    const approved = approveDocumentVersion({ document: confirmed, tenantId, versionId: confirmed.currentVersionId, at: "2026-11-25T10:01:00.000Z" });
    const version = approved.versions.find((item) => item.versionId === approved.currentApprovedVersionId);
    assert.equal(billFieldTraceOf(version).definitiveAllowed, true, "approval confirms the consumption the operator checked");
    assert.equal(version.structuredBill.billedConsumption.value, 300, "the stored reading is not changed by the trace");
  } finally { await rm(root, { recursive: true, force: true }); }
}
console.log("STORED=PASS");

// 12. P12 (Tony 26/11/2026): the kW quantities of the lines billed per kW become, in supply-profile-completion.ts, the monthly
//     maximum drawn power on which the power quota is calculated. An ambiguous one stops the definitive proposal; a plain one,
//     zero included, does not. Committed, available and maximum drawn power stay three separate fields.
{
  const { completeSupplyProfile } = await import("../app/lib/ingestion/supply-profile-completion.ts");
  const kwRow = (quantita, extra = {}) => ({ voce: "TRASPORTO_POTENZA", descrizione: "Quota potenza", fascia: "NESSUNA", quantita, unita: "kW", prezzo: "1,80", unitaPrezzo: "€/kW/mese", importo: "24,12", periodo: "", pagina: 3, ...extra });
  const BUSINESS = { tipoCliente: "ALTRI_USI", tipoClienteStampato: "Altri usi", intestatario: "AZIENDA PROVA SRL", codiceFiscalePartitaIva: "01234567890", potenzaImpegnataKw: "22", potenzaDisponibileKw: "24,2" };
  const withRows = (rows, extra = BUSINESS) => { const { structured } = read({ ...extra, dettaglio: rows }); return { structured, result: traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) }) }; };
  const valid = withRows([kwRow("13,4")]);
  assert.equal(valid.result.definitiveAllowed, true, open(valid.result).join());
  assert.deepEqual([field(valid.result, "potenzaFatturata").presence, field(valid.result, "potenzaFatturata").value], ["DOCUMENTATO", "13,4 kW"]);
  assert.deepEqual(["potenzaImpegnata", "potenzaDisponibile", "potenzaMassima", "potenzaFatturata"].map((key) => Boolean(field(valid.result, key))), [true, true, true, true], "four separate fields");
  for (const text of ["1l,4", "3l5", "l3,4", "13,4 x 2", "1O"]) {
    const ambiguous = withRows([kwRow(text)]);
    assert.ok(open(ambiguous.result).includes("POWER_QUANTITY_AMBIGUOUS"), text);
    assert.equal(ambiguous.result.definitiveAllowed, false, text);
    assert.equal(field(ambiguous.result, "potenzaFatturata").presence, "NON_INTERPRETABILE");
    assert.ok(field(ambiguous.result, "potenzaFatturata").note.includes(`«${text}»`), "original text kept");
    assert.equal(ambiguous.structured.economicChargeLines.find((line) => /\bkw\b/i.test(line.unit) && !/kwh/i.test(line.unit))?.quantity, text, "the stored line keeps the text as printed");
  }
  // The path found on 26/11, closed at the root on 27/11 (attività 06): the completion no longer reads «1l,4» as 1 kW. No maximum
  // is derived, the basis is marked to review with the original text, and still no definitive proposal follows.
  const path = withRows([kwRow("1l,4")]);
  const completedPath = completeSupplyProfile(path.structured.supplyProfile, path.structured);
  assert.notEqual(completedPath.powerMaximumDrawn.rawValue, "1 kW");
  assert.equal(completedPath.powerMaximumDrawn.status, "NOT_FOUND");
  assert.deepEqual([completedPath.powerBillingBasis.status, completedPath.powerBillingBasis.rawValue], ["NEEDS_REVIEW", "Quantità in kW non interpretabili: «1l,4»"]);
  assert.throws(() => assertDefinitiveBillFields(path.result), /SOURCE_BILL_FIELDS_UNVERIFIED/);
  // The simulated amounts on that bill are said NOT VERIFIED on screen, and the proposal button gives the reason.
  // (The component is .tsx, which the test runner does not load: its wiring is checked on the source.)
  const { readFile } = await import("node:fs/promises");
  const component = await readFile("app/components/BillFieldTrace.tsx", "utf8");
  assert.match(component, /if \(!trace\.definitiveAllowed\) return `Importi NON VERIFICATI: /);
  const screen = await readFile("app/components/QuickQuoteFlow.tsx", "utf8");
  assert.match(screen, /<BillSummary context=\{quote\.context\} bill=\{quote\.bill\} \/>\n\s*\{uncertainDataNote\(quote\.bill\.fieldTrace\)/, "shown above the simulated offers");
  // Tony (19/12/2026, anomalia BTA6): the commercial proposal stays disabled; the partial prospect only by non-BTA6 issues.
  assert.match(screen, /savingDetermined\(selected\.receipt\) \? definitiveProposalBlock\(quote\.bill\.fieldTrace\) !== null : partialProspectBlock\(quote\.bill\.fieldTrace\) !== null\)\}/, "proposal button disabled");
  assert.equal(path.result.definitiveAllowed, false); assert.equal(valid.result.definitiveAllowed, true);
  // Absent and documented zero quantities are not P12 ambiguities. (This 22 kW business supply is BTA6: since 27/11 the missing
  // maximum drawn power blocks it on its own, BTA6_MAX_POWER_MISSING, group 15.)
  assert.ok(!open(withRows([kwRow("")]).result).includes("POWER_QUANTITY_AMBIGUOUS"), "no quantity printed");
  assert.equal(field(withRows([kwRow("")]).result, "potenzaFatturata"), undefined);
  const zero = withRows([kwRow("0", { importo: "0,00" })]);
  assert.deepEqual([open(zero.result).includes("POWER_QUANTITY_AMBIGUOUS"), field(zero.result, "potenzaFatturata").value], [false, "0 kW"]);
  // kWh lines are energy, not power: never checked here.
  assert.ok(!open(withRows([kwRow("1l,4", { unita: "kWh", unitaPrezzo: "€/kWh", voce: "TRASPORTO_ENERGIA" })]).result).includes("POWER_QUANTITY_AMBIGUOUS"));
  // Household: a valid scontrino quota potenza in kW passes, an ambiguous one blocks.
  const quota = (quantita) => [sc("Quota per consumi", "QUOTA_TOTALE", "CONSUMI", "80,00", { quantita: "300", unita: "kWh" }), sc("Quota potenza", "QUOTA_TOTALE", "POTENZA", "20,00", { quantita, unita: "kW" }), sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")];
  const household = (quantita) => { const { structured } = read({ scontrino: quota(quantita) }); return traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) }); };
  assert.equal(household("3").definitiveAllowed, true, open(household("3")).join());
  assert.ok(open(household("3l")).includes("POWER_QUANTITY_AMBIGUOUS"));
}
console.log("P12_KW_QUANTITIES=PASS");

// 13. Versace Elios (Tony 27/11/2026): «3 kW, 3,0 kW» and «0,012 €/kWh EUR/KWH» in the provenance table. Equal kW quantities
//     are one value with every printed row kept as a source; different ones stay distinct with a non-blocking warning; the
//     unit is shown once. Display only: the stored lines, the completion and the P12 block are unchanged.
{
  const { completeSupplyProfile } = await import("../app/lib/ingestion/supply-profile-completion.ts");
  const detail = (quantita, extra = {}) => ({ voce: "TRASPORTO_POTENZA", descrizione: "Quota potenza trasporto", fascia: "NESSUNA", quantita, unita: "kW", prezzo: "1,80", unitaPrezzo: "€/kW/mese", importo: "5,40", periodo: "", pagina: 5, ...extra });
  const scontrino = (quantita) => [sc("Quota per consumi", "QUOTA_TOTALE", "CONSUMI", "80,00", { quantita: "300", unita: "kWh" }), sc("Quota potenza", "QUOTA_TOTALE", "POTENZA", "20,00", { quantita, unita: "kW" }), sc("Totale bolletta", "TOTALE_BOLLETTA", "NESSUNA", "100,00")];
  const trace = (rows, quantita = "3", extra = {}) => { const { structured } = read({ scontrino: scontrino(quantita), dettaglio: rows, ...extra }); return { structured, result: traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) }) }; };
  const kwOf = (structured) => structured.economicChargeLines.filter((line) => /\bkw\b/i.test(line.unit) && !/kwh/i.test(line.unit));

  // Equivalent values, scontrino «3» and detail «3,0»: one value, both rows kept as sources, no warning, no block.
  const same = trace([detail("3,0")]);
  const billed = field(same.result, "potenzaFatturata");
  assert.equal(billed.value, "3 kW", "one value");
  assert.deepEqual(billed.sources.map((source) => [source.text, source.origin, source.page]), [["3", "SCONTRINO", 2], ["3,0", "DETTAGLIO", null]], "both printed rows kept");
  assert.ok(billed.note.includes("«3» scontrino") && billed.note.includes("«3,0» dettaglio"));
  assert.ok(!codes(same.result).includes("POWER_QUANTITIES_DIFFER"));
  assert.equal(same.result.definitiveAllowed, true, open(same.result).join());
  assert.deepEqual(kwOf(same.structured).map((line) => line.quantity), ["3", "3,0"], "the stored lines are not merged");
  assert.equal(same.structured.economicChargeLines.length, read({ scontrino: scontrino("3"), dettaglio: [detail("3,0")] }).structured.economicChargeLines.length, "no line removed");
  for (const [a, b] of [["3", "3.0"], ["3 kW", "3,00"], ["13,4", "13,40"]]) assert.equal(field(trace([detail(b)], a).result, "potenzaFatturata").value.split(", ").length, 1, `${a} = ${b}`);

  // Really different values stay distinct, with a warning that does not block (e.g. a bill over several months).
  const differ = trace([detail("4,5")]);
  assert.equal(field(differ.result, "potenzaFatturata").value, "3 kW, 4,5 kW");
  assert.ok(codes(differ.result).includes("POWER_QUANTITIES_DIFFER"));
  assert.equal(differ.result.issues.find((item) => item.code === "POWER_QUANTITIES_DIFFER").severity, "AVVISO");
  assert.equal(differ.result.definitiveAllowed, true, "a difference alone does not block");

  // Different periods: the same number per month stays one entry per period; a row without period joins the first.
  const months = trace([detail("3,0", { periodo: "01/09/2026-30/09/2026" }), detail("3", { periodo: "01/10/2026-31/10/2026" })]);
  const monthly = field(months.result, "potenzaFatturata");
  assert.equal(monthly.value, "3,0 kW (01/09/2026-30/09/2026), 3 kW (01/10/2026-31/10/2026)", "no merge across periods");
  assert.equal(monthly.sources.length, 3);
  assert.ok(!codes(months.result).includes("POWER_QUANTITIES_DIFFER"), "same power in both months");
  const monthsDiffer = trace([detail("3,0", { periodo: "01/09/2026-30/09/2026" }), detail("4,5", { periodo: "01/10/2026-31/10/2026" })]);
  assert.ok(codes(monthsDiffer.result).includes("POWER_QUANTITIES_DIFFER"));
  assert.equal(monthsDiffer.result.definitiveAllowed, true, "bimonthly bills are not blocked");

  // OCR ambiguity: P12 block unchanged, with or without an equivalent row next to it.
  for (const text of ["1l,4", "3l5"]) {
    const ambiguous = trace([detail(text)]);
    assert.ok(open(ambiguous.result).includes("POWER_QUANTITY_AMBIGUOUS"), text);
    assert.equal(field(ambiguous.result, "potenzaFatturata").presence, "NON_INTERPRETABILE");
    assert.throws(() => assertDefinitiveBillFields(ambiguous.result), /SOURCE_BILL_FIELDS_UNVERIFIED/);
  }
  assert.ok(open(trace([detail("3,0")], "3l").result).includes("POWER_QUANTITY_AMBIGUOUS"), "ambiguous scontrino row");

  // The power quota and the completion read the same lines as before.
  const profile = completeSupplyProfile(same.structured.supplyProfile, same.structured);
  const before = completeSupplyProfile(same.structured.supplyProfile, { ...same.structured, economicChargeLines: [...same.structured.economicChargeLines] });
  assert.deepEqual(profile, before);

  // Unit once, readable; the number read is unchanged.
  const unitOf = (spread) => field(trace([], "3", { spread }).result, "spread");
  assert.equal(unitOf("0,012 €/kWh").value, "0,012 €/kWh", "unit printed: not repeated");
  assert.equal(unitOf("0,012").value, "0,012 €/kWh", "unit added in readable form");
  assert.ok(!/EUR\/KWH/.test(JSON.stringify(trace([], "3", { spread: "0,012" }).result.fields)));
}
console.log("VERSACE_KW_UNITS=PASS");

// 14. Sources on screen (Tony 27/11/2026): the provenance table lists the printed rows of a value, folded, with origin, period
//     and the page only when known. (The component is .tsx, which the test runner does not load: checked on the source.)
{
  const { readFile } = await import("node:fs/promises");
  const component = await readFile("app/components/BillFieldTrace.tsx", "utf8");
  assert.match(component, /\{field\.sources\?\.length \? <FieldSources sources=\{field\.sources\} \/> : null\}<\/td>/, "sources in the value cell");
  assert.match(component, /<details className="field-trace-sources">\s*<summary>Righe della bolletta \(\{sources\.length\}\)<\/summary>/, "folded");
  assert.match(component, /«\{source\.text\}» · \{ORIGIN\[source\.origin\]\}/, "original text and origin");
  assert.match(component, /source\.period \? ` · \$\{source\.period\}` : ""/, "period when known");
  assert.match(component, /source\.page !== null \? ` · pag\. \$\{source\.page\}` : ""/, "page only when known");
  assert.match(component, /SCONTRINO: "scontrino", DETTAGLIO: "dettaglio"/);
}
console.log("SOURCES_SHOWN=PASS");

// 15. BTA6 (Tony 27/11/2026, decisione A, misura cautelativa): the power quota of a BTA6 supply rests on the maximum power drawn.
//     Absent, ambiguous or one maximum for several months: no definitive proposal (server guard), proposal button disabled and
//     amounts NOT VERIFIED (same trace flag, wiring checked in group 12). The calculation is not touched; other classes are not
//     blocked; the limiter exception up to 30 kW is not applied (activity 06).
{
  const biz = (impegnata, disponibile, extra = {}) => ({ tipoCliente: "ALTRI_USI", tipoClienteStampato: "Altri usi", intestatario: "AZIENDA PROVA SRL", codiceFiscalePartitaIva: "01234567890", potenzaImpegnataKw: impegnata, potenzaDisponibileKw: disponibile, ...extra });
  const SMALL = (extra) => biz("22", "24,2", extra), LARGE = (extra) => biz("45", "49,5", extra);
  const TWO_MONTHS = { periodoStampato: "01/08/2026 - 30/09/2026", periodoDal: "2026-08-01", periodoAl: "2026-09-30" };
  const run = (overrides) => { const { structured } = read(overrides); return traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) }); };
  const blockedBy = (result, code) => { assert.ok(open(result).includes(code), `${code}: ${open(result).join()}`); assert.equal(result.definitiveAllowed, false); assert.throws(() => assertDefinitiveBillFields(result), /SOURCE_BILL_FIELDS_UNVERIFIED/); };
  const allowed = (result, label) => { assert.equal(result.definitiveAllowed, true, `${label}: ${open(result).join()}`); assert.ok(!open(result).some((code) => code.startsWith("BTA6_")), label); };

  // Up to 30 kW and above 30 kW, without the maximum: blocked (no limiter assumed).
  blockedBy(run(SMALL()), "BTA6_MAX_POWER_MISSING");
  blockedBy(run(LARGE()), "BTA6_MAX_POWER_MISSING");
  // With a printed maximum, one month: allowed.
  allowed(run(SMALL({ potenzaMassimaPrelevataKw: "18,4" })), "22 kW, max 18,4");
  allowed(run(LARGE({ potenzaMassimaPrelevataKw: "40" })), "45 kW, max 40");
  // Maximum completed from the €/kW lines (one value): allowed, as the calculation uses it.
  const kwLine = (quantita) => ({ voce: "TRASPORTO_POTENZA", descrizione: "Quota potenza", fascia: "NESSUNA", quantita, unita: "kW", prezzo: "1,80", unitaPrezzo: "€/kW/mese", importo: "24,12", periodo: "", pagina: 3 });
  allowed(run(SMALL({ dettaglio: [kwLine("13,4"), kwLine("13,40")] })), "max from the kW lines");
  // Several months with one maximum: blocked, at any power.
  blockedBy(run(SMALL({ potenzaMassimaPrelevataKw: "18,4", ...TWO_MONTHS })), "BTA6_MONTHLY_MAX_REQUIRED");
  blockedBy(run(LARGE({ potenzaMassimaPrelevataKw: "40", ...TWO_MONTHS })), "BTA6_MONTHLY_MAX_REQUIRED");
  // Ambiguous: printed maximum, kW lines (P12 kept) or kW lines that disagree.
  blockedBy(run(SMALL({ potenzaMassimaPrelevataKw: "1l8" })), "BTA6_MAX_POWER_UNVERIFIED");
  const p12 = run(SMALL({ dettaglio: [kwLine("1l,4")] }));
  blockedBy(p12, "POWER_QUANTITY_AMBIGUOUS"); assert.ok(open(p12).includes("BTA6_MAX_POWER_UNVERIFIED"));
  blockedBy(run(SMALL({ dettaglio: [kwLine("13,4"), kwLine("15")] })), "BTA6_MAX_POWER_UNVERIFIED");
  // The amounts are said NOT VERIFIED and the proposal is refused for the same flag the button reads.
  const missing = run(SMALL());
  assert.ok(missing.openIssues.find((item) => item.code === "BTA6_MAX_POWER_MISSING").message.includes("Proposta definitiva non disponibile"));
  assert.equal(field(missing, "potenzaMassima").presence, "ASSENTE");
  // Not BTA6: business up to 16,5 kW, household, committed 15 kW without available (class 16,5 kW): never blocked for this.
  allowed(run(biz("6", "6,6")), "business 6 kW");
  allowed(run(biz("15", "")), "business 15 kW, class power 16,5 kW");
  allowed(run({}), "household");
  allowed(run({ ...TWO_MONTHS, scontrino: HOUSEHOLD.scontrino }), "household over two months");
  // Medium voltage is out of BT classes: not checked here.
  assert.ok(!open(run(LARGE({ livelloTensione: "MT", tensioneStampata: "20.000 V" }))).some((code) => code.startsWith("BTA6_")));
}
console.log("BTA6_POWER=PASS");

// 16. BTA6 up to 30 kW, documented base (Tony 27/11/2026, 16:15): not blocked when the €/kW lines document, for every billed
//     month, the kW the power quota is billed on and the calculation uses the same power. Available = committed + 10% is never a
//     proof of the limiter; one peak is never spread over several months; above 30 kW nothing changes.
{
  const biz = (impegnata, disponibile, extra = {}) => ({ tipoCliente: "ALTRI_USI", tipoClienteStampato: "Altri usi", intestatario: "AZIENDA PROVA SRL", codiceFiscalePartitaIva: "01234567890", potenzaImpegnataKw: impegnata, potenzaDisponibileKw: disponibile, ...extra });
  const SMALL = (extra) => biz("22", "24,2", extra);
  const TWO_MONTHS = { periodoStampato: "01/08/2026 - 30/09/2026", periodoDal: "2026-08-01", periodoAl: "2026-09-30" };
  const kw = (quantita, periodo = "") => ({ voce: "TRASPORTO_POTENZA", descrizione: "Quota potenza", fascia: "NESSUNA", quantita, unita: "kW", prezzo: "1,80", unitaPrezzo: "€/kW/mese", importo: "39,60", periodo, pagina: 3 });
  const run = (overrides) => { const { structured } = read(overrides); return traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) }); };
  const bta6 = (result) => open(result).filter((code) => code.startsWith("BTA6_"));
  const blockedBy = (result, code) => { assert.ok(open(result).includes(code), `${code}: ${open(result).join()}`); assert.equal(result.definitiveAllowed, false); assert.throws(() => assertDefinitiveBillFields(result), /SOURCE_BILL_FIELDS_UNVERIFIED/); };

  // Unblocked: one month billed on the committed 22 kW (the calculation uses 22 kW).
  assert.deepEqual(bta6(run(SMALL({ dettaglio: [kw("22")] }))), [], "one month, documented 22 kW");
  assert.equal(run(SMALL({ dettaglio: [kw("22")] })).definitiveAllowed, true);
  // Unblocked: two months, each dated line on 22 kW.
  assert.deepEqual(bta6(run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("22", "01/08/2026-31/08/2026"), kw("22", "01/09/2026-30/09/2026")] }))), [], "two months documented");
  assert.deepEqual(bta6(run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("22", "01/08/2026 - 30/09/2026")] }))), [], "one line dated on both months");
  // Still blocked: available = committed + 10% alone, an undated line on a two-month bill, a month not covered.
  blockedBy(run(SMALL()), "BTA6_MAX_POWER_MISSING");
  blockedBy(run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("22")] })), "BTA6_MAX_POWER_MISSING");
  blockedBy(run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("22", "01/08/2026-31/08/2026")] })), "BTA6_MONTHLY_MAX_REQUIRED");
  // Ambiguous stays ambiguous (P12 kept), also with a documented month next to it.
  blockedBy(run(SMALL({ dettaglio: [kw("22"), kw("2l2")] })), "POWER_QUANTITY_AMBIGUOUS");
  assert.ok(open(run(SMALL({ dettaglio: [kw("22"), kw("2l2")] }))).includes("BTA6_MAX_POWER_UNVERIFIED"));
}
console.log("BTA6_DOCUMENTED_BASIS=PASS");

// 17. Attività 06 (Tony 27/11/2026, 17:36): the check uses the very rule of the calculation (ingestion/bta6-power-basis.ts), so
//     the base documented and the base priced cannot differ any more (BTA6_POWER_BASIS_MISMATCH is gone). Each month on its own
//     power; different monthly maxima are priced month by month; one peak never stands for several months; no limiter presumed.
{
  const biz = (impegnata, disponibile, extra = {}) => ({ tipoCliente: "ALTRI_USI", tipoClienteStampato: "Altri usi", intestatario: "AZIENDA PROVA SRL", codiceFiscalePartitaIva: "01234567890", potenzaImpegnataKw: impegnata, potenzaDisponibileKw: disponibile, ...extra });
  const SMALL = (extra) => biz("22", "24,2", extra), LARGE = (extra) => biz("45", "49,5", extra);
  const TWO_MONTHS = { periodoStampato: "01/08/2026 - 30/09/2026", periodoDal: "2026-08-01", periodoAl: "2026-09-30" };
  const AUG = "01/08/2026-31/08/2026", SEP = "01/09/2026-30/09/2026";
  const kw = (quantita, periodo = "") => ({ voce: "TRASPORTO_POTENZA", descrizione: "Quota potenza", fascia: "NESSUNA", quantita, unita: "kW", prezzo: "1,80", unitaPrezzo: "€/kW/mese", importo: "39,60", periodo, pagina: 3 });
  // The reader of 5/11 does not read the stated power basis: a bill that states it (older reading) is simulated on the profile.
  const run = ({ baseFatturazionePotenza, ...overrides }) => {
    const { structured } = read(overrides);
    const bill = baseFatturazionePotenza ? { ...structured, supplyProfile: { ...structured.supplyProfile, powerBillingBasis: { rawValue: baseFatturazionePotenza, normalizedValue: "CONTRACTUAL_COMMITTED", status: "FOUND" } } } : structured;
    return traceBillFields({ structuredBill: bill, fields: fieldsOf(structured, ALL) });
  };
  const bta6 = (result) => open(result).filter((code) => code.startsWith("BTA6_"));
  const allowed = (result, label) => { assert.deepEqual(bta6(result), [], label); assert.equal(result.definitiveAllowed, true, `${label}: ${open(result).join()}`); };
  const blockedBy = (result, code) => { assert.ok(open(result).includes(code), `${code}: ${open(result).join()}`); assert.equal(result.definitiveAllowed, false); assert.throws(() => assertDefinitiveBillFields(result), /SOURCE_BILL_FIELDS_UNVERIFIED/); };

  // One month, coincident powers (printed maximum = billed kW): allowed.
  allowed(run(SMALL({ potenzaMassimaPrelevataKw: "18", dettaglio: [kw("18")] })), "one month, 18 = 18");
  // Several months, coincident: allowed.
  allowed(run(SMALL({ ...TWO_MONTHS, potenzaMassimaPrelevataKw: "18", dettaglio: [kw("18", AUG), kw("18", SEP)] })), "two months, 18 and 18");
  // Several months, printed maximum different from the billed power: the maximum names no month, so it is given to none (Tony
  // 28/11, decisione A); the calculation prices the billed kW of each month and the difference is an AVVISO. Allowed.
  const unidentified = run(SMALL({ ...TWO_MONTHS, potenzaMassimaPrelevataKw: "18", dettaglio: [kw("22", AUG), kw("22", SEP)] }));
  assert.deepEqual(bta6(unidentified), [], "two months, max 18, billed 22");
  assert.equal(unidentified.definitiveAllowed, true);
  assert.ok(unidentified.issues.some((item) => item.code === "BTA6_PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED" && item.severity === "AVVISO"));
  // Several months with different monthly maxima billed month by month: each month on its own power. Allowed (was blocked).
  allowed(run(SMALL({ ...TWO_MONTHS, potenzaMassimaPrelevataKw: "15", dettaglio: [kw("13,4", AUG), kw("15", SEP)] })), "13,4 and 15");
  allowed(run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("13,4", AUG), kw("15", SEP)] })), "13,4 and 15, no printed maximum");
  // Above 30 kW too, when every month is billed on its own kW.
  allowed(run(LARGE({ ...TWO_MONTHS, dettaglio: [kw("38", AUG), kw("41,5", SEP)] })), "45 kW, 38 and 41,5");
  allowed(run(LARGE({ dettaglio: [kw("45")] })), "45 kW, one month billed on 45 kW");
  // One month (Tony 28/11, decisione A): kW billed below the maximum of the month → AVVISO, allowed; billed above it without a
  // documented limiter → the basis is not reliable (TIT art. 1.1), blocked.
  const below = run(SMALL({ potenzaMassimaPrelevataKw: "22", dettaglio: [kw("18")] }));
  assert.equal(below.definitiveAllowed, true);
  assert.ok(below.issues.some((item) => item.code === "BTA6_BILLED_BELOW_PRINTED_MAXIMUM" && item.severity === "AVVISO"));
  blockedBy(run(SMALL({ potenzaMassimaPrelevataKw: "18", dettaglio: [kw("22")] })), "BTA6_BILLED_ABOVE_MAXIMUM");
  // Documented limiter (stated committed basis, up to 30 kW), no lines, no maximum: allowed on the committed power.
  allowed(run(SMALL({ ...TWO_MONTHS, baseFatturazionePotenza: "Potenza contrattualmente impegnata" })), "limiter documented");
  // Absent data: nothing printed, a month without its line, one maximum for two months, above 30 kW without data.
  blockedBy(run(SMALL()), "BTA6_MAX_POWER_MISSING");
  blockedBy(run(LARGE()), "BTA6_MAX_POWER_MISSING");
  blockedBy(run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("13,4", AUG)] })), "BTA6_MONTHLY_MAX_REQUIRED");
  blockedBy(run(SMALL({ ...TWO_MONTHS, potenzaMassimaPrelevataKw: "18,4" })), "BTA6_MONTHLY_MAX_REQUIRED");
  // A limiter is never documented above 30 kW, nor against lines on another power.
  blockedBy(run(LARGE({ ...TWO_MONTHS, baseFatturazionePotenza: "Potenza contrattualmente impegnata" })), "BTA6_MAX_POWER_MISSING");
  // Ambiguous data: different values in one month, OCR-garbled quantity or maximum (P12).
  blockedBy(run(SMALL({ dettaglio: [kw("13,4"), kw("15")] })), "BTA6_MAX_POWER_UNVERIFIED");
  blockedBy(run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("13,4", AUG), kw("1l,4", SEP)] })), "POWER_QUANTITY_AMBIGUOUS");
  blockedBy(run(SMALL({ potenzaMassimaPrelevataKw: "1l8" })), "BTA6_MAX_POWER_UNVERIFIED");
  // The message names each month with its power and origin, or why it is missing.
  const partial = run(SMALL({ ...TWO_MONTHS, dettaglio: [kw("13,4", AUG)] }));
  assert.ok(partial.openIssues.find((item) => item.code === "BTA6_MONTHLY_MAX_REQUIRED").message.includes("08/2026: 13,4 kW (fatturata in bolletta); 09/2026: potenza del mese non documentata"));
  // No new block on supplies outside BTA6.
  allowed(run(biz("6", "6,6")), "business 6 kW");
  allowed(run({}), "household");
}
console.log("BTA6_ATTIVITA_06=PASS");

// 18. Decisione A (Tony 28/11/2026, 08:01): the reading shows the checks of the same rule. The maximum is compared only with
//     the months it refers to; kW above the available power are an AVVISO (TIC art. 8.1-8.2), never a block by themselves.
{
  const biz = (extra) => ({ tipoCliente: "ALTRI_USI", tipoClienteStampato: "Altri usi", intestatario: "AZIENDA PROVA SRL", codiceFiscalePartitaIva: "01234567890", potenzaImpegnataKw: "22", potenzaDisponibileKw: "24,2", ...extra });
  const TWO_MONTHS = { periodoStampato: "01/08/2026 - 30/09/2026", periodoDal: "2026-08-01", periodoAl: "2026-09-30" };
  const AUG = "01/08/2026-31/08/2026", SEP = "01/09/2026-30/09/2026";
  const kw = (quantita, periodo = "") => ({ voce: "TRASPORTO_POTENZA", descrizione: "Quota potenza", fascia: "NESSUNA", quantita, unita: "kW", prezzo: "1,80", unitaPrezzo: "€/kW/mese", importo: "39,60", periodo, pagina: 3 });
  const run = (overrides) => { const { structured } = read(overrides); return traceBillFields({ structuredBill: structured, fields: fieldsOf(structured, ALL) }); };
  const warned = (result, code) => { assert.ok(result.issues.some((item) => item.code === code && item.severity === "AVVISO"), `${code}: ${result.issues.map((item) => item.code).join()}`); assert.equal(result.definitiveAllowed, true, open(result).join()); };
  // Multi-month bill, different monthly maxima, a maximum with no month: given to none, AVVISO.
  warned(run(biz({ ...TWO_MONTHS, potenzaMassimaPrelevataKw: "15", dettaglio: [kw("13,4", AUG), kw("15", SEP)] })), "BTA6_PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED");
  // Billed above the available power in two months of the year: AVVISO with TIC art. 8.2, still allowed.
  const over = run(biz({ ...TWO_MONTHS, dettaglio: [kw("26", AUG), kw("27", SEP)] }));
  warned(over, "BTA6_BILLED_ABOVE_AVAILABLE");
  assert.match(over.issues.find((item) => item.code === "BTA6_BILLED_ABOVE_AVAILABLE").message, /08\/2026: 26 kW.*09\/2026: 27 kW.*TIC art\. 8\.2/);
  // One month billed above its own maximum: blocked.
  const above = run(biz({ potenzaMassimaPrelevataKw: "18", dettaglio: [kw("22")] }));
  assert.ok(open(above).includes("BTA6_BILLED_ABOVE_MAXIMUM"));
  assert.equal(above.definitiveAllowed, false);
  // One month billed below its maximum: AVVISO only.
  warned(run(biz({ potenzaMassimaPrelevataKw: "22", dettaglio: [kw("18")] })), "BTA6_BILLED_BELOW_PRINTED_MAXIMUM");
}
console.log("BTA6_DECISIONE_A=PASS");
console.log("bill-field-trace: ok");
