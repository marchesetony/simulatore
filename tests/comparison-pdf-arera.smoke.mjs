// Tony (19/12/2026, «PDF di comparazione e norme ARERA»): approved corrections 1–7 on the existing generator
// (app/lib/export/receipt-pdf.ts). Report: /mnt/project-files/normativa/pdf-comparazione-arera-2026-12-18.md
// 1. server-side block of the commercial PDF when the comparison is not determinable; partial technical prospect allowed;
// 2. 315/2024/R/com for the bill's voci, kept apart from the commercial documentation rules (CCC 366/2018, 386/2025);
// 3. «non costituisce fattura fiscale né Scheda sintetica»; 4. the index the engine applied, never the bill's;
// 5. PSV for gas; 6. bill, period, consumption, calculation date, CTE, conditions, sources; 7. same generator.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderReceiptProposal } from "../app/lib/export/receipt-pdf.ts";
import { appliedIndexLines, assertExportAllowed, comparisonGaps, cteFormula, marketSourceKey, COMPARISON_NATURE_NOTICE } from "../app/lib/export/comparison-facts.ts";
import { parseProposalPresentation } from "../app/lib/proposal/presentation.ts";
import { assertDefinitiveBillFields, assertPartialProspectBillFields } from "../app/lib/reading/bill-field-trace.ts";

const ok = (condition, label) => { assert.ok(condition, label); console.log(`${label}=PASS`); };
const pdfText = (bytes) => (Buffer.from(bytes).toString("latin1").match(/\((?:[^()\\]|\\.)*\)\s*Tj/g) ?? []).map((line) => line.replace(/\)\s*Tj$/, "").slice(1).replace(/\\([()\\])/g, "$1")).join(" ");

const pun = (band, value) => ({ componentId: `energy:2026-09:${band.toLowerCase()}`, category: "ENERGY", label: `Energia EE indicizzata ${band} 2026-09`, sign: "CHARGE", amount: { amount: 10, minorUnits: 1000, currency: "EUR" }, formulaId: "EE_PUN_MWH_TO_KWH_PLUS_SPREAD", formulaInputs: { month: "2026-09", band, quantityKwh: 100, punEurPerMwh: value, mwhToKwh: 1000, spreadPerKwh: 0.012, marketRecordId: "pun_2026_09", marketVersion: "v3" } });
const eeProposal = {
  vector: "EE", generatedAt: "2026-12-19T00:00:00.000Z", customer: { displayName: "Cliente di prova", category: "RESIDENTIAL" }, selectedOffer: { supplier: "Venditore", offerCode: "LUCE-1" },
  cte: { version: "2026.11" }, calculationFingerprint: "abcdef1234567890", marketData: [{ recordId: "pun_2026_09", version: "v3", index: "PUN", month: "2026-09" }],
  components: [pun("F1", 110.5), pun("F2", 120.25), pun("F3", 98), { componentId: "pcv", category: "FIXED_FEE", label: "Quota fissa di vendita", sign: "CHARGE", amount: { amount: 8, minorUnits: 800, currency: "EUR" }, formulaId: "FIXED", formulaInputs: {} }],
  warnings: [], notCalculated: [], baseline: { amount: 100 }, savings: { amount: 10 },
};
const sources = { [marketSourceKey("pun_2026_09", "v3")]: { name: "GME newsletter n. 208", publicationDate: "2026-10-12", sha256: "a".repeat(64) } };
const base = {
  customerName: "Cliente di prova", supplyLabel: "POD IT001E000000", billSupplier: "Concorrente", billOfferName: "Luce Casa", offerSupplier: "Venditore", offerName: "Luce Uno", offerCode: "LUCE-1",
  periodLabel: "01/09/2026 – 30/09/2026", consumptionLabel: "300 kWh", taxesIncluded: true, sameOffer: false, currentTotal: 100, offerTotal: 90, savings: 10, savingsPercent: 10,
  annualSaving: 120, annualCurrent: 1200, annualBasisLabel: "", validUntil: "2026-12-31", rows: [{ label: "Spesa per la vendita", current: 60, offer: 50, difference: -10, detail: false }],
  comparison: [{ label: "Indice nel periodo (GME)", bill: "PUN in fattura 0,150000 €/kWh", offer: "stesso indice e stesso periodo" }],
  excluded: [{ label: "Ricalcoli e conguagli dei mesi precedenti", amount: 12.5, reason: "riferiti a periodi precedenti, non al periodo confrontato" }],
  billNumber: "FT-2026-123", billIssueDate: "2026-10-15", billTotal: 112.5, calculationDate: "2026-12-19", cteValidFrom: "2026-11-01", cteValidTo: "2027-01-31", documentKind: "COMMERCIAL", missing: [],
};
const commercial = parseProposalPresentation(base);

// 1. Server-side gate: the same rule as the screen, read again from snapshot and presentation.
ok(comparisonGaps(eeProposal, commercial).length === 0, "DETERMINABLE_COMPARISON_NO_GAPS");
ok(comparisonGaps(eeProposal, { ...commercial, missing: ["dispacciamento (non determinabile dalla CTE)"] }).length === 1, "SCREEN_MISSING_IS_A_GAP");
ok(comparisonGaps({ ...eeProposal, warnings: ["OFFICIAL_VALUE_MISSING:CDISPD"] }, commercial).some((gap) => /cdispd/.test(gap)), "OFFICIAL_VALUE_MISSING_IS_A_GAP");
ok(comparisonGaps({ ...eeProposal, notCalculated: ["CONTRACTUAL_DISPATCHING_NOT_QUANTIFIED"] }, commercial).some((gap) => /dispacciamento/.test(gap)), "CONTRACTUAL_NOT_QUANTIFIED_IS_A_GAP");
ok(comparisonGaps({ ...eeProposal, vector: "GAS", warnings: ["GAS_REGULATED_NOT_CALCULATED"] }, commercial).length === 1, "GAS_REGULATED_NOT_CALCULATED_IS_A_GAP");
ok(comparisonGaps(eeProposal, { ...commercial, savings: null }).length === 1, "NO_SAVING_IS_A_GAP");
ok(comparisonGaps(eeProposal, { ...commercial, rows: [{ label: "Dispacciamento", current: 5, offer: null, difference: null, detail: true, note: "non calcolato: NON DETERMINABILE" }] }).length === 1, "UNCALCULATED_ROW_IS_A_GAP");
const api = readFileSync(new URL("../app/lib/proposal/api.ts", import.meta.url), "utf8");
const gate = api.indexOf('assertExportAllowed("PDF", proposal, presentation)');
ok(gate > 0 && gate < api.indexOf("proposalPresentations.put") && gate < api.indexOf("recordPresentationEvidence(repositories"), "SERVER_GATE_BEFORE_STORE_AND_RENDER");
ok(/code === "PROPOSAL_SAVING_NOT_DETERMINABLE"[^?]*\? 409/.test(api), "SERVER_GATE_409");
assert.throws(() => parseProposalPresentation({ ...base, documentKind: "FATTURA" }), /PROPOSAL_PRESENTATION_INVALID/);
// Tony (19/12/2026, test obbligatori): the server gate used by api.ts for every export, direct API calls included.
const incomplete = { ...commercial, missing: ["dispacciamento (non determinabile dalla CTE)"] };
ok(assertExportAllowed("PDF", eeProposal, commercial).length === 0, "COMPLETE_COMMERCIAL_PDF_ALLOWED");
assert.throws(() => assertExportAllowed("PDF", eeProposal, incomplete), /PROPOSAL_SAVING_NOT_DETERMINABLE/);
assert.throws(() => assertExportAllowed("PDF", { ...eeProposal, warnings: ["OFFICIAL_VALUE_MISSING:CDISPD"] }, commercial), /PROPOSAL_SAVING_NOT_DETERMINABLE/);
console.log("INCOMPLETE_COMMERCIAL_PDF_BLOCKED=PASS");
ok(assertExportAllowed("PDF", eeProposal, { ...incomplete, documentKind: "TECHNICAL_PARTIAL" }).length === 1, "INCOMPLETE_PARTIAL_PROSPECT_ALLOWED");
const bta6 = { ...eeProposal, warnings: ["OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:MONTH_NOT_DOCUMENTED"] };
assert.throws(() => assertExportAllowed("PDF", bta6, commercial), /PROPOSAL_SAVING_NOT_DETERMINABLE/);
ok(assertExportAllowed("PDF", bta6, { ...commercial, documentKind: "TECHNICAL_PARTIAL" }).some((gap) => /^quota potenza BTA6 \(rete, ARIM, ASOS\) non determinabile/.test(gap)), "BTA6_PARTIAL_ALLOWED_POWER_NAMED");
for (const format of ["JSON", "CSV", "HTML"]) assert.throws(() => assertExportAllowed(format, bta6, null), /PROPOSAL_SAVING_NOT_DETERMINABLE/);
ok(assertExportAllowed("JSON", eeProposal, null).length === 0, "BTA6_OTHER_FORMATS_REFUSED_OTHERS_UNCHANGED");
// The bill's BTA6 power issues block the commercial proposal but not the partial prospect; any other open issue blocks both.
const bta6Trace = { openIssues: [{ code: "BTA6_MAX_POWER_MISSING" }], definitiveAllowed: false };
assert.throws(() => assertDefinitiveBillFields(bta6Trace), /SOURCE_BILL_FIELDS_UNVERIFIED/);
assert.doesNotThrow(() => assertPartialProspectBillFields(bta6Trace));
assert.throws(() => assertPartialProspectBillFields({ openIssues: [{ code: "BTA6_MAX_POWER_MISSING" }, { code: "POD_MISSING" }], definitiveAllowed: false }), /SOURCE_BILL_FIELDS_UNVERIFIED/);
const server = readFileSync(new URL("../app/lib/proposal/server.ts", import.meta.url), "utf8");
ok(/if \(partialProspect\) assertPartialProspectBillFields\(billFieldTraceOf\(version\)\); else assertDefinitiveBillFields/.test(server) && (server.match(/body\.requestedDocument === "TECHNICAL_PARTIAL"/g) ?? []).length === 2, "BTA6_BILL_TRACE_PARTIAL_ONLY");

// 2–6. Commercial PDF: nature notice, 315/2024, index applied with source, bill, CTE, conditions, excluded with reason.
const text = pdfText(renderReceiptProposal(eeProposal, commercial, null, [], { gaps: [], marketSources: sources }));
const flat = text.replace(/\s+/g, " ");
ok(flat.includes("non costituisce fattura fiscale") && flat.includes("Scheda sintetica") && flat.includes("366/2018/R/com, art. 9"), "NATURE_NOTICE");
ok(flat.includes("Simulazione comparativa: non è una fattura né la Scheda sintetica contrattuale.".replace("è", "\xe8")), "NATURE_FOOTER_EVERY_PAGE");
ok(flat.includes("315/2024/R/com") && !/voci di spesa della delibera ARERA 386\/2025/.test(flat), "BILL_RULES_ARE_315_2024");
ok(flat.includes("PUN GME fascia F1 di settembre 2026: 110,50 \x80/MWh") && flat.includes("fonte GME newsletter n. 208") && flat.includes("acquisito il 12/10/2026"), "INDEX_APPLIED_WITH_SOURCE");
ok(!/PREZZO DI MERCATO[^]*0,150000 \x80\/kWh[^]*CONFRONTO/.test(flat.toUpperCase()), "BILL_PUN_NOT_USED_AS_INDEX");
ok(flat.includes("FT-2026-123") && flat.includes("15/10/2026") && flat.includes("Domestico") && flat.includes("versione 2026.11") && flat.includes("dal 01/11/2026 al 31/01/2027"), "BILL_AND_CTE_IDENTIFIED");
ok(flat.includes("Calcolo del 19/12/2026") && flat.includes("spread 0,012") && flat.includes("Perdite di rete"), "CALCULATION_DATE_FORMULA_CONDITIONS");
ok(flat.includes("Partite escluse dal confronto".toUpperCase()) && flat.includes("riferiti a periodi precedenti"), "EXCLUDED_WITH_REASON");
ok(flat.includes("RISPARMIO ANNUO") && flat.includes("PROPOSTA COMMERCIALE") && flat.includes("indicativi"), "COMMERCIAL_SAVING_SHOWN_INDEXED_INDICATIVE");
ok(!flat.toUpperCase().includes("SCONTRINO DELL'ENERGIA"), "NO_REGULATED_SCONTRINO_TITLE");

// 5. Gas: the PSV the engine applied, with its ARERA source.
const gas = { ...eeProposal, vector: "GAS", marketData: [], components: [{ componentId: "energy:2026-11", category: "ENERGY", label: "Energia GAS indicizzata 2026-11", sign: "CHARGE", amount: { amount: 50, minorUnits: 5000, currency: "EUR" }, formulaId: "GAS_PSV_PLUS_SPREAD_TIMES_SMC", formulaInputs: { month: "2026-11", smc: 100, psvEurPerSmc: 0.964319, psvEurPerMwh: "90,1233", pcsGjPerSmc: 0.03852, pcsOrigin: "ARERA_CMEM", spreadPerSmc: 0.1, marketSource: "ARERA CMEM", marketSourceSha256: "b".repeat(64), marketRecordId: "psv_2026_11", marketVersion: "v1" } }] };
ok(appliedIndexLines(gas)[0].startsWith("PSV di novembre 2026: 0,964319 €/Smc") && appliedIndexLines(gas)[0].includes("fonte ARERA CMEM"), "GAS_PSV_REFERENCE");
ok(cteFormula(gas).startsWith("Gas = (PSV + spread 0,10"), "GAS_FORMULA");
ok(appliedIndexLines({ components: [{ category: "ENERGY", formulaId: "EE_FIXED_PRICE_TIMES_KWH", formulaInputs: { pricePerKwh: 0.12 }, label: "x" }] })[0].includes("prezzo fisso"), "FIXED_PRICE_NO_INDEX");

// 1. Partial technical prospect: identified, no overall saving, no convenience, no offer total.
const partial = parseProposalPresentation({ ...base, documentKind: "TECHNICAL_PARTIAL", missing: ["dispacciamento (non determinabile dalla CTE)"] });
const partialText = pdfText(renderReceiptProposal(eeProposal, partial, null, [], { gaps: comparisonGaps(eeProposal, partial), marketSources: sources })).replace(/\s+/g, " ");
ok(partialText.includes("PROSPETTO TECNICO PARZIALE") && !partialText.includes("PROPOSTA COMMERCIALE"), "PARTIAL_IDENTIFIED");
ok(!/RISPARMIO|MAGGIOR COSTO|Offerta valida fino al|La pi\xf9 conveniente/i.test(partialText.replace(/non indica risparmi complessivi/, "")), "PARTIAL_WITHOUT_SAVING_OR_CONVENIENCE");
ok(partialText.includes("COMPONENTI NON DETERMINABILI") && partialText.includes("dispacciamento (non determinabile dalla CTE)") && partialText.includes("offerta non totalizzabile"), "PARTIAL_LISTS_GAPS");
ok(COMPARISON_NATURE_NOTICE.length > 0 && partialText.includes("non costituisce fattura fiscale"), "PARTIAL_NATURE_NOTICE");

// 7. One generator: no parallel PDF module for the comparison.
const flow = readFileSync(new URL("../app/components/QuickQuoteFlow.tsx", import.meta.url), "utf8");
ok(/documentKind: determined \? "COMMERCIAL" as const : "TECHNICAL_PARTIAL" as const/.test(flow) && flow.includes("Scarica il prospetto tecnico parziale"), "SCREEN_SENDS_DOCUMENT_KIND");
ok(api.includes("renderReceiptProposal(proposal, presentation") && !api.includes("renderComparison"), "SAME_GENERATOR");
console.log("comparison-pdf-arera smoke: PASS");
