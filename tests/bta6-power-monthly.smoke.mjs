import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createRegulatoryValue } from "../app/lib/foundation/arera-electricity-regulatory.ts";
import { calculateRegulatedEeSubset } from "../app/lib/calculation/regulated-ee.ts";
import { bta6PowerBasis, describeBta6PowerBasis, plainKw, singlePowerKw } from "../app/lib/ingestion/bta6-power-basis.ts";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { createCteArchive } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { calculatePreparedOffer, prepareApprovedOffer } from "../app/lib/calculation/engine.ts";
import { parseSimulationRequest } from "../app/lib/calculation/input.ts";
import { generateProposal } from "../app/lib/proposal/service.ts";
import { buildCurrentBillEconomicAnalysis } from "../app/lib/foundation/bill-economic-analysis.ts";
import { buildQuoteReceipt } from "../app/lib/quote/receipt.ts";
import { assertExportAllowed } from "../app/lib/export/comparison-facts.ts";
import { renderReceiptProposal } from "../app/lib/export/receipt-pdf.ts";
import { parseProposalPresentation } from "../app/lib/proposal/presentation.ts";

// Tony (27/11/2026, 17:36, attività 06): "Utilizzare la base di potenza tariffariamente applicabile per ciascun mese ...
// Evitare che un'unica potenza massima venga applicata arbitrariamente a tutti i mesi ... In caso di dati insufficienti,
// restituire «NON DETERMINABILE», senza inventare importi." TIT art. 1.1 (potenza impegnata: contractual with a limiter, up to
// 30 kW; otherwise the month's maximum drawn) and art. 25.4 (power quota billed monthly, one twelfth of the annual rate).
// Test values only (rates shaped like the archive fixtures, no customer data).

// 1. The rule, month by month.
const line = (quantity, periodRaw = "", unit = "€/kW") => ({ unit, quantity, periodRaw });
const AUG = "01/08/2026-31/08/2026", SEP = "01/09/2026-30/09/2026", OCT = "01/10/2026-31/10/2026";
const evidence = (lines, { printedMaximum = null, statedBasis = "UNKNOWN", committedKw = 22, availableKw } = {}) => ({ lines, printedMaximum, statedBasis, committedKw, ...(availableKw === undefined ? {} : { availableKw }) });
const TWO = ["2026-08", "2026-09"];
// a) billed kW per month; different monthly maxima stay different.
assert.deepEqual(bta6PowerBasis(evidence([line("13,4", AUG), line("15", SEP)]), TWO).months, [{ month: "2026-08", kw: 13.4, origin: "BILLED_KW_LINES" }, { month: "2026-09", kw: 15, origin: "BILLED_KW_LINES" }]);
// b) a printed maximum is the power of a one-month bill only.
assert.deepEqual(bta6PowerBasis(evidence([], { printedMaximum: "18,4 kW" }), ["2026-08"]).months, [{ month: "2026-08", kw: 18.4, origin: "PRINTED_MAXIMUM" }]);
assert.deepEqual(bta6PowerBasis(evidence([], { printedMaximum: "18,4 kW" }), TWO).undetermined.map((item) => item.reason), ["MONTH_NOT_DOCUMENTED", "MONTH_NOT_DOCUMENTED"]);
// c) documented limiter: stated committed basis, up to 30 kW, nothing contradicting it.
assert.deepEqual(bta6PowerBasis(evidence([], { statedBasis: "CONTRACTUAL_COMMITTED", committedKw: 20 }), TWO).months.map((item) => [item.kw, item.origin]), [[20, "DOCUMENTED_LIMITER"], [20, "DOCUMENTED_LIMITER"]]);
assert.equal(bta6PowerBasis(evidence([], { statedBasis: "CONTRACTUAL_COMMITTED", committedKw: 45 }), TWO).months.length, 0, "no limiter above 30 kW");
assert.equal(bta6PowerBasis(evidence([line("13,4", AUG)], { statedBasis: "CONTRACTUAL_COMMITTED", committedKw: 20 }), TWO).months.length, 1, "a line on another power contradicts the limiter");
assert.equal(bta6PowerBasis(evidence([], { statedBasis: "CONTRACTUAL_COMMITTED", committedKw: 20, printedMaximum: "24 kW" }), TWO).months.length, 0, "a maximum above the committed power contradicts it");
// d) nothing documented: not determinable, never the committed power (no limiter presumed).
assert.deepEqual(bta6PowerBasis(evidence([]), ["2026-08"]).undetermined, [{ month: "2026-08", reason: "MONTH_NOT_DOCUMENTED" }]);
// Ambiguous: different values in one month; P12 quantities; a garbled printed maximum; an unknown period.
assert.deepEqual(bta6PowerBasis(evidence([line("13,4"), line("15")]), ["2026-08"]).undetermined, [{ month: "2026-08", reason: "MONTH_VALUES_DIFFER" }]);
for (const text of ["1l,4", "3l5", "13,4 x 2", "1O"]) assert.equal(bta6PowerBasis(evidence([line(text)]), ["2026-08"]).blocked?.reason, "KW_QUANTITY_AMBIGUOUS", text);
assert.equal(bta6PowerBasis(evidence([], { printedMaximum: "1l8" }), ["2026-08"]).blocked?.reason, "MAXIMUM_AMBIGUOUS");
assert.equal(bta6PowerBasis(evidence([line("13,4")]), null).blocked?.reason, "PERIOD_UNKNOWN");
assert.deepEqual([plainKw("13,4"), plainKw("13.4 kW"), plainKw("13,4 kW per 1 mese"), plainKw("1l,4"), plainKw("13,4 x 2")], [13.4, 13.4, 13.4, null, null]);
// kWh lines are energy, never power.
assert.equal(bta6PowerBasis(evidence([line("1l,4", "", "€/kWh"), line("18")]), ["2026-08"]).months[0].kw, 18);
assert.equal(describeBta6PowerBasis(bta6PowerBasis(evidence([line("13,4", AUG)]), TWO)), "08/2026: 13,4 kW (fatturata in bolletta); 09/2026: potenza del mese non documentata");
assert.equal(singlePowerKw(bta6PowerBasis(evidence([line("18", AUG), line("18", SEP)]), TWO)), 18);
assert.equal(singlePowerKw(bta6PowerBasis(evidence([line("13,4", AUG), line("15", SEP)]), TWO)), null);
console.log("BTA6_POWER_RULE=PASS");

// 1b. Tony (28/11/2026, 08:01, decisione A): the checks of the decided powers. «Nessun valore deve essere considerato corretto
//     soltanto perché presente nella bolletta»; a maximum is never given to a month it does not refer to; informative warnings
//     (AVVISO) never block, the blocking one leaves the month NON DETERMINABILE. TIC art. 8.1-8.2: above the available power
//     is a withdrawal not allowed, never by itself NON DETERMINABILE.
const codes = (basis) => basis.checks.map((check) => [check.code, check.severity, check.month]);
const ONE = ["2026-08"];
// One month, coherent powers: no check.
assert.deepEqual(codes(bta6PowerBasis(evidence([line("18")], { printedMaximum: "18 kW" }), ONE)), []);
// One month, billed below the maximum of the month: AVVISO, priced on the billed kW.
const below = bta6PowerBasis(evidence([line("18")], { printedMaximum: "22 kW" }), ONE);
assert.deepEqual(codes(below), [["BILLED_BELOW_PRINTED_MAXIMUM", "AVVISO", "2026-08"]]);
assert.deepEqual(below.months, [{ month: "2026-08", kw: 18, origin: "BILLED_KW_LINES" }]);
// One month, billed above the maximum of the month without a limiter: BLOCCANTE, the month is NON DETERMINABILE.
const above = bta6PowerBasis(evidence([line("22")], { printedMaximum: "18 kW" }), ONE);
assert.deepEqual(codes(above), [["BILLED_ABOVE_PRINTED_MAXIMUM", "BLOCCANTE", "2026-08"]]);
assert.deepEqual([above.months, above.undetermined], [[], [{ month: "2026-08", reason: "BILLED_ABOVE_PRINTED_MAXIMUM" }]]);
assert.match(describeBta6PowerBasis(above), /08\/2026: kW fatturati superiori alla potenza massima prelevata del mese/);
// With a documented limiter the committed power is billed above the drawn maximum: coherent (TIT art. 1.1 i).
const limited = bta6PowerBasis(evidence([line("20")], { printedMaximum: "18 kW", statedBasis: "CONTRACTUAL_COMMITTED", committedKw: 20 }), ONE);
assert.deepEqual([codes(limited), limited.months[0]?.kw], [[], 20]);
// The month named by the maximum's own text: the same month counts, another month is never given to it.
assert.deepEqual(codes(bta6PowerBasis(evidence([line("22")], { printedMaximum: "18 kW dal 01/08/2026 al 31/08/2026" }), ONE)), [["BILLED_ABOVE_PRINTED_MAXIMUM", "BLOCCANTE", "2026-08"]]);
const otherMonth = bta6PowerBasis(evidence([line("22")], { printedMaximum: "18 kW luglio 2026" }), ONE);
assert.deepEqual([codes(otherMonth), otherMonth.months.length, otherMonth.printedMaximumMonths], [[["PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED", "AVVISO", null]], 1, ["2026-07"]]);
assert.deepEqual(bta6PowerBasis(evidence([], { printedMaximum: "18 kW luglio 2026" }), ONE).undetermined, [{ month: "2026-08", reason: "MONTH_NOT_DOCUMENTED" }], "a maximum of another month is not the month's power");
// Printed maximum without an identifiable month: never attributed, signalled only when it differs, never blocking.
const yearly = bta6PowerBasis(evidence([line("22")], { printedMaximum: "18 kW ultimi 12 mesi" }), ONE);
assert.deepEqual([codes(yearly), yearly.months.length, yearly.printedMaximumMonths], [[["PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED", "AVVISO", null]], 1, null]);
assert.deepEqual(bta6PowerBasis(evidence([], { printedMaximum: "18 kW ultimi 12 mesi" }), ONE).undetermined.map((item) => item.reason), ["MONTH_NOT_DOCUMENTED"]);
// Several months with different monthly maxima.
const lines2 = [line("13,4", AUG), line("15", SEP)];
//   a maximum with no period: given to no month, differs from August → AVVISO, both months priced.
const unstated = bta6PowerBasis(evidence(lines2, { printedMaximum: "15 kW" }), TWO);
assert.deepEqual([codes(unstated), unstated.months.map((item) => item.kw)], [[["PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED", "AVVISO", null]], [13.4, 15]]);
assert.match(unstated.checks[0].message, /periodo non identificato.*08\/2026: 13,4 kW/);
//   the maximum of the whole period (dates printed): it bounds each month; reached by September → no check.
assert.deepEqual(codes(bta6PowerBasis(evidence(lines2, { printedMaximum: "15 kW dal 01/08/2026 al 30/09/2026" }), TWO)), []);
//   September billed above the period maximum → that month only is BLOCCANTE, August stays priced.
const overPeriod = bta6PowerBasis(evidence(lines2, { printedMaximum: "14 kW dal 01/08/2026 al 30/09/2026" }), TWO);
assert.deepEqual([codes(overPeriod), overPeriod.months.map((item) => item.month), overPeriod.undetermined], [[["BILLED_ABOVE_PRINTED_MAXIMUM", "BLOCCANTE", "2026-09"]], ["2026-08"], [{ month: "2026-09", reason: "BILLED_ABOVE_PRINTED_MAXIMUM" }]]);
//   a period maximum that no month is billed on → AVVISO.
assert.deepEqual(codes(bta6PowerBasis(evidence(lines2, { printedMaximum: "16 kW dal 01/08/2026 al 30/09/2026" }), TWO)), [["PERIOD_MAXIMUM_NOT_BILLED", "AVVISO", null]]);
//   a maximum of September only: compared with September (equal), August is not compared with it.
assert.deepEqual(codes(bta6PowerBasis(evidence(lines2, { printedMaximum: "15 kW settembre 2026" }), TWO)), [["PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED", "AVVISO", null]]);
assert.deepEqual(codes(bta6PowerBasis(evidence([line("15", AUG), line("15", SEP)], { printedMaximum: "15 kW settembre 2026" }), TWO)), []);
// Billed kW above the available power (TIC art. 8.1): AVVISO, still the basis of the calculation, never NON DETERMINABILE.
const overAvailable = bta6PowerBasis(evidence([line("26", AUG), line("27", SEP)], { availableKw: 24.2, committedKw: 22 }), TWO);
assert.deepEqual([codes(overAvailable), overAvailable.months.map((item) => item.kw), overAvailable.undetermined], [[["BILLED_ABOVE_AVAILABLE", "AVVISO", "2026-08"], ["BILLED_ABOVE_AVAILABLE", "AVVISO", "2026-09"]], [26, 27], []]);
assert.match(overAvailable.checks[0].message, /TIC art\. 8\.1.*almeno due mesi.*TIC art\. 8\.2/);
const onceAbove = bta6PowerBasis(evidence([line("26", AUG), line("20", SEP)], { availableKw: 24.2 }), TWO);
assert.deepEqual(codes(onceAbove), [["BILLED_ABOVE_AVAILABLE", "AVVISO", "2026-08"]]);
assert.doesNotMatch(onceAbove.checks[0].message, /TIC art\. 8\.2/);
//   one month: billed above both the available power and the maximum of the month → the maximum decides (BLOCCANTE).
assert.deepEqual(codes(bta6PowerBasis(evidence([line("26")], { availableKw: 24.2, printedMaximum: "24 kW" }), ONE)), [["BILLED_ABOVE_PRINTED_MAXIMUM", "BLOCCANTE", "2026-08"]]);
//   printed maximum above the available power: AVVISO; the maximum of a one-month bill stays its power.
const maxOver = bta6PowerBasis(evidence([], { availableKw: 24.2, printedMaximum: "25 kW" }), ONE);
assert.deepEqual([codes(maxOver), maxOver.months[0]?.kw], [[["BILLED_ABOVE_AVAILABLE", "AVVISO", "2026-08"], ["MAXIMUM_ABOVE_AVAILABLE", "AVVISO", null]], 25]);
//   no available power printed: no check against it.
assert.deepEqual(codes(bta6PowerBasis(evidence([line("26", AUG), line("27", SEP)]), TWO)), []);
// Missing or ambiguous data: an unreadable maximum text blocks as before (P12), no check is run on ambiguous data.
assert.equal(bta6PowerBasis(evidence([line("18")], { printedMaximum: "18 kW boh" }), ONE).blocked?.reason, "MAXIMUM_AMBIGUOUS");
assert.deepEqual(codes(bta6PowerBasis(evidence([line("1l,4")], { printedMaximum: "18 kW", availableKw: 1 }), ONE)), []);
console.log("BTA6_POWER_CHECKS=PASS");

// 2. The regulated calculation, with amounts checked by hand.
const tenantId = "tenant_bta6-monthly";
const scope = "NON_DOMESTIC_BT_BTA6";
const sourceReference = "https://www.arera.it/fileadmin/allegati/docs/26/227-2026-R-com-TABELLE.xlsx";
// Tony 22/12/2026 18:02Z, punto 9: a value archived without an end date applies only to the quarters its resolutions prove;
// the fixture states the period its values apply to (until 31/12/2026).
const record = (componentCode, normalizedUnit, value, regulatoryVariant, effectiveFrom = "2026-07-01", effectiveTo = "2027-01-01") => createRegulatoryValue({ tenantId, sourceType: "OFFICIAL_ATTACHMENT", sourceReference, officialIdentifier: "227/2026/R/com", publicationDate: "2026-06-25", retrievedAt: "2026-09-07T00:00:00Z", effectiveFrom, effectiveTo, componentCode, customerScope: scope, ...(regulatoryVariant ? { regulatoryVariant } : {}), originalValue: value, originalUnit: normalizedUnit, applicationBasis: "BTA6 monthly power test fixture", sourceSha256: "e".repeat(64) });
// NETWORK_POWER 10 €/kW/anno until 30/9, 12 €/kW/anno from 1/10 (a tariff segment boundary inside the bill).
const records = [
  record("NETWORK_FIXED", "EUR/POD/YEAR", 5), record("NETWORK_POWER", "EUR/KW/YEAR", 10, undefined, "2026-07-01", "2026-10-01"), record("NETWORK_POWER", "EUR/KW/YEAR", 12, undefined, "2026-10-01"),
  record("NETWORK_ENERGY", "EUR/KWH", 0.00066), record("METERING_FIXED", "EUR/POD/YEAR", 19.6826), record("TRANSMISSION_ENERGY", "EUR/KWH", 0.0119),
  record("UC3", "EUR/KWH", 0.00276), record("UC6", "EUR/KWH", 0.00007), record("UC6", "EUR/POD/YEAR", 1.68),
  record("ARIM", "EUR/POD/YEAR", 3.0276), record("ARIM", "EUR/KW/YEAR", 3.4524), record("ARIM", "EUR/KWH", 0.001614),
  record("ASOS", "EUR/POD/YEAR", 12.9924, "ASOS_CLASS_0"), record("ASOS", "EUR/KW/YEAR", 14.8164, "ASOS_CLASS_0"), record("ASOS", "EUR/KWH", 0.031875, "ASOS_CLASS_0"),
];
const bridge = { list: async (_tenant, query) => records.filter((item) => item.componentCode === query.componentCode && item.customerScope === query.customerScope && item.normalizedUnit === query.normalizedUnit && (query.regulatoryVariant === undefined || item.regulatoryVariant === query.regulatoryVariant)) };
const request = (periodStart, periodEnd) => ({ schemaVersion: 1, tenantId, calculationDate: "2026-11-15", supplyPeriod: { periodStart, periodEnd }, customerCategory: "NON_RESIDENTIAL", currency: "EUR", taxTreatment: "EXCLUDED", vector: "EE", voltageLevel: "LV", consumption: { basis: "PERIOD", unit: "KWH", f1: 1000, f2: 0, f3: 0 } });
const context = (bta6PowerEvidence, contractedPowerKw = 22) => ({ vector: "EE", contractedPowerKw, availablePowerKw: Math.round(contractedPowerKw * 110) / 100, supplyUseCategory: "OTHER_USE", domesticResidenceStatus: "NOT_APPLICABLE", voltageLevel: "LV", regulatoryCustomerScope: scope, bta6PowerEvidence, asosClass: "ASOS_CLASS_0", energyIntensiveStatus: "NOT_ENERGY_INTENSIVE", asosClassTemporalStatus: "VALID" });
const run = (period, bta6PowerEvidence, contractedPowerKw) => calculateRegulatedEeSubset(request(...period), { trustedElectricityContext: context(bta6PowerEvidence, contractedPowerKw), regulatoryBridge: bridge });
const cents = (result, prefix) => result.components.filter((component) => component.componentId.startsWith(prefix)).map((component) => component.amount.minorUnits);
const AUG_SEP = ["2026-08-01", "2026-10-01"], SEP_OCT = ["2026-09-01", "2026-11-01"];

// Two months, different maxima 13,4 kW (August) and 15 kW (September): Σ kW·mese = 28,4.
//   rete 10 × 28,4 / 12 = 23,6667 → 23,67 €; ARIM 3,4524 × 28,4 / 12 = 8,1707 → 8,17 €; ASOS 14,8164 × 28,4 / 12 = 35,0655 → 35,07 €.
//   Before: the completion took the highest (15 kW) for both months: rete 10 × 15 × 2 / 12 = 25,00 €.
const differing = await run(AUG_SEP, evidence([line("13,4", AUG), line("15", SEP)]));
assert.deepEqual([cents(differing, "regulated:bta6-network-power"), cents(differing, "regulated:bta6-arim-power"), cents(differing, "regulated:bta6-asos-power")], [[2367], [817], [3507]]);
const networkPower = differing.components.find((component) => component.componentId.startsWith("regulated:bta6-network-power"));
assert.deepEqual([networkPower.formulaInputs.powerBasisKind, networkPower.formulaInputs.powerBasisByMonth, networkPower.formulaInputs.kwMonths, networkPower.formulaInputs.powerBasisKw], ["BILLED_KW_LINES", "2026-08=13.4 kW BILLED_KW_LINES; 2026-09=15 kW BILLED_KW_LINES", 28.4, undefined]);
assert.equal(differing.bta6PowerQuotaMissing, undefined);
assert.ok(["NETWORK_POWER", "ARIM_POWER", "ASOS_POWER"].every((component) => differing.includedComponents.includes(component)));
// A tariff change inside the bill: September 15 kW at 10 €/kW/anno = 12,50 €; October 18 kW at 12 €/kW/anno = 18,00 €.
assert.deepEqual(cents(await run(SEP_OCT, evidence([line("15", SEP), line("18", OCT)])), "regulated:bta6-network-power"), [1250, 1800]);
// Above 30 kW, two months billed on 38 and 41,5 kW: 10 × 79,5 / 12 = 66,25 € (before: stopped, monthly maxima required).
assert.deepEqual(cents(await run(AUG_SEP, evidence([line("38", AUG), line("41,5", SEP)], { committedKw: 45 }), 45), "regulated:bta6-network-power"), [6625]);
// Documented limiter 20 kW over two months: 10 × 40 / 12 = 33,33 €.
assert.deepEqual(cents(await run(AUG_SEP, evidence([], { statedBasis: "CONTRACTUAL_COMMITTED", committedKw: 20 }), 20), "regulated:bta6-network-power"), [3333]);
// One month: the same amount as before (rate × kW × 1/12): printed maximum 24 kW → ASOS 14,8164 × 24 / 12 = 29,63 €.
assert.deepEqual(cents(await run(["2026-08-01", "2026-09-01"], evidence([], { printedMaximum: "24 kW" })), "regulated:bta6-asos-power"), [2963]);
console.log("BTA6_POWER_MONTHLY_AMOUNTS=PASS");

// Not determinable: every other charge is priced, the power quota is left out with the reason, never an invented amount.
for (const [label, power, reason] of [
  ["one maximum for two months", evidence([], { printedMaximum: "18 kW" }), "MONTH_NOT_DOCUMENTED"],
  ["a month without its line", evidence([line("13,4", AUG)]), "MONTH_NOT_DOCUMENTED"],
  ["nothing, no limiter presumed", evidence([]), "MONTH_NOT_DOCUMENTED"],
  ["P12 at the root", evidence([line("1l,4", AUG), line("15", SEP)]), "KW_QUANTITY_AMBIGUOUS"],
]) {
  const result = await run(AUG_SEP, power);
  assert.equal(result.bta6PowerQuotaMissing, reason, label);
  assert.equal(result.components.some((component) => component.category === "REGULATED_POWER"), false, label);
  assert.ok(result.components.some((component) => component.componentId.startsWith("regulated:bta6-network-fixed")), label);
  assert.equal(["NETWORK_POWER", "ARIM_POWER", "ASOS_POWER"].some((component) => result.includedComponents.includes(component)), false, label);
}
console.log("BTA6_POWER_NOT_DETERMINABLE=PASS");

// 3. The engine: NON DETERMINABILE reaches the result, the receipt and the proposal (blocked on the server).
const tenant = tenantId;
const fee = (feeId, amount) => ({ feeId, label: feeId, amount, currency: "EUR", unit: "EUR_PER_KWH", taxTreatment: "EXCLUDED" });
const contract = (id) => ({
  ...structuredClone(syntheticElectricityCte), tenantId: tenant, recordId: id, cteId: id,
  supplier: { supplierId: `${id}-supplier`, name: id }, offer: { offerId: `${id}-offer`, name: id, code: `${id}-CODE` },
  approval: { status: "APPROVED", reviewer: "attivita-06", reviewedAt: "2026-07-01T00:00:00.000Z", decisionId: `${id}-approval` },
  eligibility: { customerTypes: ["NON_RESIDENTIAL"], voltageLevels: ["LV"] },
  pricing: { mode: "FIXED", reference: "NONE", fixedPrice: fee(`${id}-energy`, 0.2), spread: { status: "NOT_DECLARED", reason: "NOT_APPLICABLE" } },
  commercialTerms: { fixedFees: [], variableFees: [], imbalance: { status: "NOT_DECLARED", reason: "NOT_APPLICABLE" }, oneOffFees: [], commercialDiscounts: [] },
});
const simulation = parseSimulationRequest({ schemaVersion: 1, tenantId: tenant, vector: "EE", calculationDate: "2026-11-15", supplyPeriod: { periodStart: "2026-08-01", periodEnd: "2026-10-01" }, customerCategory: "NON_RESIDENTIAL", voltageLevel: "LV", currency: "EUR", taxTreatment: "EXCLUDED", sourceBill: { billId: "bill-bta6-monthly", version: "v1" }, consumption: { basis: "PERIOD", unit: "KWH", f1: 600, f2: 300, f3: 100 } }, tenant);
const root = await mkdtemp(path.join(os.tmpdir(), "bta6-monthly-"));
try {
  const cteRepository = new LocalCteArchiveRepository(path.join(root, "cte"));
  const archive = await createCteArchive(cteRepository, { tenantId: tenant, contract: contract("monthly"), now: "2026-07-01T00:00:00.000Z", actor: "ATTIVITA_06" });
  const prepared = await prepareApprovedOffer(cteRepository, { async list() { return []; } }, simulation, archive.archiveId);
  const calculate = (power) => calculatePreparedOffer(simulation, prepared, { trustedElectricityContext: context(power), regulatoryBridge: bridge });
  const priced = await calculate(evidence([line("13,4", AUG), line("15", SEP)]));
  assert.equal(priced.warnings.some((warning) => warning.startsWith("OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA")), false);
  assert.equal(priced.components.filter((component) => component.category === "REGULATED_POWER").reduce((sum, component) => sum + component.amount.minorUnits, 0), 2367 + 817 + 3507);
  const undetermined = await calculate(evidence([], { printedMaximum: "18 kW" }));
  assert.ok(undetermined.warnings.includes("OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:MONTH_NOT_DOCUMENTED"), undetermined.warnings.join());
  assert.equal(undetermined.costScope, "COMMERCIAL_PLUS_REGULATED_PARTIAL");
  assert.equal(undetermined.components.some((component) => component.category === "REGULATED_POWER"), false);
  // The proposal service refuses a calculation with a charge left NON DETERMINABILE (server side).
  const proposalRequest = (calculation) => ({ schemaVersion: 1, tenantId: tenant, sourceType: "CALCULATION", calculation, selectedOffer: { archiveId: calculation.sourceCte.archiveId, cteId: calculation.sourceCte.cteId, versionId: calculation.sourceCte.versionId, version: calculation.sourceCte.version, supplier: calculation.sourceCte.supplier, offerCode: calculation.sourceCte.offerCode }, customer: { customerId: "bta6-customer", category: "NON_RESIDENTIAL" }, supply: { supplyId: "bta6-supply", pod: "POD-BTA6", voltageLevel: "LV" }, proposalIssueDate: "2026-11-15", offerValidity: { periodStart: "2026-01-01", periodEnd: "2027-01-01" }, requestedExportFormat: "JSON" });
  assert.throws(() => generateProposal(proposalRequest(undetermined), tenant), /PROPOSAL_BTA6_POWER_QUOTA_NOT_DETERMINABLE/);
  assert.doesNotThrow(() => generateProposal(proposalRequest(priced), tenant));
  console.log("BTA6_POWER_ENGINE_NOT_DETERMINABLE=PASS");

  // The receipt names the missing power quota with no amount, so no saving is declared (missingComponents in QuickQuoteFlow).
  const bill = buildCurrentBillEconomicAnalysis([
    { code: "SELLER_ENERGY_FEE", description: "Energia", amount: "200,00", quantity: "1000", unitPrice: "0,20", unit: "€/kWh", period: null },
    { code: null, description: "Quota potenza trasporto", amount: "25,00", quantity: "15", unitPrice: "", unit: "€/kW", period: null },
  ], null);
  const receipt = buildQuoteReceipt({ vector: "EE", offerSupplyCost: 200, analysis: bill, domestic: false, validUntil: null, offerComponents: [], warnings: undetermined.warnings });
  const detail = receipt.rows.find((row) => row.key === "NETWORK").details.find((item) => item.key === "BTA6_POWER_QUOTA");
  assert.deepEqual([detail.current, detail.offer, detail.difference], [null, null, null]);
  assert.match(detail.missingReason, /^NON DETERMINABILE: la bolletta non documenta la potenza di ogni mese/);
  const missing = receipt.rows.flatMap((row) => row.details ?? []).filter((item) => item.offer === null && item.missingReason);
  assert.ok(missing.length > 0, "the offer total is provisional: no saving, no proposal");
  const complete = buildQuoteReceipt({ vector: "EE", offerSupplyCost: 200, analysis: bill, domestic: false, validUntil: null, offerComponents: [], warnings: priced.warnings });
  assert.equal(complete.rows.flatMap((row) => row.details ?? []).some((item) => item.key === "BTA6_POWER_QUOTA"), false);
  console.log("BTA6_POWER_RECEIPT_NOT_DETERMINABLE=PASS");

  // Tony (19/12/2026, anomalia BTA6): the complete commercial proposal stays refused; the «prospetto tecnico parziale» can be
  // prepared, names the power quota as not determinable, prints only verified amounts and no overall saving or convenience.
  // The power quota calculation is unchanged (same engine calls as above).
  assert.throws(() => generateProposal({ ...proposalRequest(undetermined), requestedDocument: "COMMERCIAL" }, tenant), /PROPOSAL_BTA6_POWER_QUOTA_NOT_DETERMINABLE/);
  assert.throws(() => generateProposal({ ...proposalRequest(undetermined), requestedDocument: "FATTURA" }, tenant), /PROPOSAL_DOCUMENT_INVALID/);
  const partialProposal = generateProposal({ ...proposalRequest(undetermined), requestedDocument: "TECHNICAL_PARTIAL" }, tenant);
  assert.ok(partialProposal.warnings.includes("OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:MONTH_NOT_DOCUMENTED"));
  const flatRows = receipt.rows.flatMap((row) => [{ label: row.label, current: row.current, offer: row.offer, difference: row.difference ?? null, detail: false }, ...(row.details ?? []).map((item) => ({ label: item.label, current: item.current, offer: item.offer, difference: item.difference, detail: true, ...(item.offer === null && item.missingReason ? { note: `non calcolato: ${item.missingReason}` } : {}) }))]);
  const screen = { customerName: "Cliente di prova", supplyLabel: "POD IT001E000000", billSupplier: "Concorrente", billOfferName: "", offerSupplier: partialProposal.selectedOffer.supplier, offerName: "Offerta BTA6", offerCode: partialProposal.selectedOffer.offerCode, periodLabel: "01/08/2026 – 30/09/2026", consumptionLabel: "1.000 kWh", taxesIncluded: false, sameOffer: false, currentTotal: receipt.currentTotal, offerTotal: receipt.offerTotal, savings: receipt.savings, savingsPercent: receipt.savingsPercent, annualSaving: 300, annualCurrent: 3000, annualBasisLabel: "", validUntil: "2026-12-31", rows: flatRows, comparison: [], excluded: [], missing: [] };
  assert.throws(() => assertExportAllowed("PDF", partialProposal, parseProposalPresentation({ ...screen, documentKind: "COMMERCIAL" })), /PROPOSAL_SAVING_NOT_DETERMINABLE/, "direct API call: commercial PDF refused");
  for (const format of ["JSON", "CSV", "HTML"]) assert.throws(() => assertExportAllowed(format, partialProposal, null), /PROPOSAL_SAVING_NOT_DETERMINABLE/);
  const partialScreen = parseProposalPresentation({ ...screen, documentKind: "TECHNICAL_PARTIAL" });
  const gaps = assertExportAllowed("PDF", partialProposal, partialScreen);
  assert.ok(gaps.some((gap) => /^quota potenza bta6/i.test(gap)), gaps.join(" | "));
  const words = (Buffer.from(renderReceiptProposal(partialProposal, partialScreen, null, [], { gaps })).toString("latin1").match(/\((?:[^()\\]|\\.)*\)\s*Tj/g) ?? []).map((item) => item.replace(/\)\s*Tj$/, "").slice(1).replace(/\\([()\\])/g, "$1")).join(" ").replace(/\s+/g, " ");
  assert.ok(words.includes("PROSPETTO TECNICO PARZIALE") && !words.includes("PROPOSTA COMMERCIALE"));
  assert.ok(/quota potenza BTA6 \(rete, ARIM, ASOS\)/i.test(words) && words.includes("COMPONENTI NON DETERMINABILI"), "power quota named");
  assert.ok(!/RISPARMIO|MAGGIOR COSTO|pi\xf9 conveniente|Offerta valida fino al/i.test(words.replace("non indica risparmi complessivi", "")), "no overall saving or convenience");
  const network = receipt.rows.find((row) => row.key === "NETWORK");
  assert.ok(words.includes("importo dell'offerta non determinabile"), "the incomplete network quota shows no offer amount");
  if (network.offer !== null) assert.ok(!words.includes(`${new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(network.offer)} \x80`) || network.current === network.offer, "partial offer amount not printed");
  console.log("BTA6_PARTIAL_PROSPECT_ONLY=PASS");

  // Tony (28/11/2026, decisione A): the same checks in the engine, the scontrino and the proposal.
  // Above the available power: priced (26 + 27 kW·mese: rete 10 × 53 / 12 = 44,17 €), an AVVISO, the proposal allowed.
  const overAvailableCalc = await calculate(evidence([line("26", AUG), line("27", SEP)], { availableKw: 24.2 }));
  assert.deepEqual(overAvailableCalc.warnings.filter((warning) => warning.startsWith("BTA6_POWER_CHECK:")), ["BTA6_POWER_CHECK:BILLED_ABOVE_AVAILABLE:2026-08", "BTA6_POWER_CHECK:BILLED_ABOVE_AVAILABLE:2026-09"]);
  assert.equal(overAvailableCalc.warnings.some((warning) => warning.startsWith("OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA")), false);
  assert.deepEqual(overAvailableCalc.components.filter((component) => component.componentId.startsWith("regulated:bta6-network-power")).map((component) => component.amount.minorUnits), [4417]);
  assert.doesNotThrow(() => generateProposal(proposalRequest(overAvailableCalc), tenant));
  const noticeReceipt = buildQuoteReceipt({ vector: "EE", offerSupplyCost: 200, analysis: bill, domestic: false, validUntil: null, offerComponents: [], warnings: overAvailableCalc.warnings });
  const notice = noticeReceipt.rows.find((row) => row.key === "NETWORK").details.find((item) => item.key === "BTA6_POWER_CHECK_BILLED_ABOVE_AVAILABLE");
  assert.match(notice.currentNote, /potenza disponibile.*\(08\/2026, 09\/2026\)/);
  const missingOf = (value) => value.rows.flatMap((row) => row.details ?? []).filter((item) => item.offer === null && item.missingReason).map((item) => item.key);
  assert.deepEqual(missingOf(noticeReceipt), missingOf(complete), "an AVVISO is not a missing component");
  assert.equal(missingOf(noticeReceipt).some((key) => key.startsWith("BTA6_")), false);
  // Above the maximum of the period: the month is NON DETERMINABILE, the power quota left out, the proposal refused.
  const overMaximumCalc = await calculate(evidence([line("13,4", AUG), line("15", SEP)], { printedMaximum: "14 kW dal 01/08/2026 al 30/09/2026" }));
  assert.ok(overMaximumCalc.warnings.includes("OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:BILLED_ABOVE_PRINTED_MAXIMUM"), overMaximumCalc.warnings.join());
  assert.equal(overMaximumCalc.components.some((component) => component.category === "REGULATED_POWER"), false);
  assert.throws(() => generateProposal(proposalRequest(overMaximumCalc), tenant), /PROPOSAL_BTA6_POWER_QUOTA_NOT_DETERMINABLE/);
  const blockedReceipt = buildQuoteReceipt({ vector: "EE", offerSupplyCost: 200, analysis: bill, domestic: false, validUntil: null, offerComponents: [], warnings: overMaximumCalc.warnings });
  assert.match(blockedReceipt.rows.find((row) => row.key === "NETWORK").details.find((item) => item.key === "BTA6_POWER_QUOTA").missingReason, /superiori alla potenza massima prelevata/);
  console.log("BTA6_POWER_CHECKS_ENGINE_RECEIPT_PROPOSAL=PASS");
} finally {
  await rm(root, { recursive: true, force: true });
}
console.log("bta6-power-monthly: ok");
