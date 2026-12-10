import assert from "node:assert/strict";
import { completeSupplyProfile } from "../app/lib/ingestion/supply-profile-completion.ts";
import { buildBillSupplyProfile } from "../app/lib/ingestion/bill-supply-profile.ts";
import { buildTrustedElectricitySupplyContext } from "../app/lib/calculation/trusted-ee-supply-context.ts";
import { bta6PowerBasis } from "../app/lib/ingestion/bta6-power-basis.ts";

// Tony (30/10, Duferco FLEX BUSINESS, agosto 2026, 22 kW impegnati e disponibili): "ecco la bolletta leggi bene". The bill
// prints "Massima 22,00 kW" beside the contract, but the network and oneri quota potenza is billed on 13,4 kW, the power
// drawn in the month: no limiter, so by TIT art. 1 the potenza impegnata is the monthly maximum. The simulator billed 22 kW
// (rete quota potenza 60,37 € against 36,77 €). Values are test values shaped like that bill, no customer data.
const fact = (code, value) => ({ code, value, status: "FOUND" });
const facts = [
  fact("SUPPLY_USE_CATEGORY_RAW", "Altri usi"),
  fact("DOMESTIC_RESIDENCE_STATUS_RAW", "Non applicabile"),
  fact("VOLTAGE_CLASS_RAW", "BT"),
  fact("POWER_COMMITTED", "22,00 kW"),
  fact("POWER_AVAILABLE", "22,00 kW"),
  fact("POWER_MAXIMUM_DRAWN", "22,00 kW"),
];
const notFound = () => ({ value: null, status: "NOT_FOUND", confidence: 0, source: "DOCUMENT_AI" });
const evidence = (lines) => ({ customerType: notFound(), customerTaxIdentifier: notFound(), extendedFacts: facts, powerKw: notFound(), economicChargeLines: lines });
const line = (description, quantity, unit, unitPrice, amount) => ({ code: "OTHER", description, quantity, unit, unitPrice, amount, periodRaw: "" });
const billed = [
  line("Quota potenza", "13,4 kW per 1 mese", "€/kW", "4,266418", "57,17"),
  line("ASOS quota potenza", "13.4", "€/kW", "1,234700", "16,54"),
  line("ASOS quota energia", "741", "€/kWh", "0,031875", "23,62"),
];
const read = buildBillSupplyProfile(facts);
const profile = completeSupplyProfile(read, evidence(billed));
// The completion keeps the maximum drawn from the one value the kW lines carry (13,4 kW, «per 1 mese» is a plain quantity).
assert.equal(profile.powerMaximumDrawn.normalizedValue, "13.4 kW");
// Tony (27/11/2026, attività 06): the calculation takes the power of the month from the bill's own lines and printed values.
const contextOf = (lines) => buildTrustedElectricitySupplyContext(completeSupplyProfile(read, evidence(lines)), { powerEvidence: { lines, printedMaximum: read.powerMaximumDrawn, statedBasis: read.powerBillingBasis } });
const context = contextOf(billed);
assert.equal(context.regulatoryCustomerScope, "NON_DOMESTIC_BT_BTA6");
assert.equal(context.contractedPowerKw, 22);
// The billed 13,4 kW win over the printed «Massima 22,00 kW» that only repeats the contract (Tony 30/10), and the difference is kept.
const basis = bta6PowerBasis(context.bta6PowerEvidence, ["2026-08"]);
assert.deepEqual(basis.months, [{ month: "2026-08", kw: 13.4, origin: "BILLED_KW_LINES" }]);
assert.equal(basis.printedMaximumKw, 22);
// Tony (28/11/2026, decisione A): billed below the maximum of the same month is an AVVISO, the billed kW stay the basis.
assert.deepEqual(basis.checks.map((check) => [check.code, check.severity, check.month]), [["BILLED_BELOW_PRINTED_MAXIMUM", "AVVISO", "2026-08"]]);
// A bill billed on 22 kW keeps 22 kW, from its own line.
assert.deepEqual(bta6PowerBasis(contextOf([line("Quota potenza", "22 kW", "€/kW", "2,74", "60,37")]).bta6PowerEvidence, ["2026-08"]).months, [{ month: "2026-08", kw: 22, origin: "BILLED_KW_LINES" }]);
// P12 at the root: «1l,4» is not read as 1 kW. No maximum derived, the basis is marked to review with the original text.
const garbled = completeSupplyProfile(read, evidence([line("Quota potenza", "1l,4", "€/kW", "4,27", "57,17")]));
assert.equal(garbled.powerMaximumDrawn.rawValue, "22,00 kW");
assert.equal(garbled.powerBillingBasis.status, "NEEDS_REVIEW");
assert.match(garbled.powerBillingBasis.rawValue, /«1l,4»/);
assert.equal(bta6PowerBasis(contextOf([line("Quota potenza", "1l,4", "€/kW", "4,27", "57,17")]).bta6PowerEvidence, ["2026-08"]).blocked.reason, "KW_QUANTITY_AMBIGUOUS");
// Different kW values (two months) are no longer one maximum: nothing derived, the highest is not spread over the bill.
const twoValues = completeSupplyProfile(read, evidence([{ ...line("Quota potenza", "13,4", "€/kW", "4,27", "57,17"), periodRaw: "01/08/2026-31/08/2026" }, { ...line("Quota potenza", "15", "€/kW", "4,27", "64,00"), periodRaw: "01/09/2026-30/09/2026" }]));
assert.equal(twoValues.powerMaximumDrawn.rawValue, "22,00 kW");
console.log("BTA6_MAX_DRAWN_FROM_BILLED_KW=PASS");
