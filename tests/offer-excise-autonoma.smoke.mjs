import assert from "node:assert/strict";
import { buildCurrentBillEconomicAnalysis } from "../app/lib/foundation/bill-economic-analysis.ts";
import { buildQuoteReceipt, OFFER_EXCISE_MISSING } from "../app/lib/quote/receipt.ts";
import { offerExcise } from "../app/lib/quote/offer-excise.ts";

// Tony 15/11/2026 («Accise calcolate autonomamente, mai dalla fattura») and collaudo economico 23/12/2026 (D8): the offer column
// computes its own excise by law (D.Lgs. 504/1995 art. 52, Allegato I) and never copies the excise printed on the bill.
const line = (description, amount, code = null) => ({ code, description, amount, quantity: "", unitPrice: "", unit: "", period: null });
// Business BT, October 2026, 400 kWh. The bill prints 6,00 € of excise (law: 400 × 0,0125 = 5,00 €) and IVA 22%.
const analysis = buildCurrentBillEconomicAnalysis([
  line("Spesa per la vendita di energia elettrica", "100,00", "SELLER_ENERGY_FEE"),
  line("Imposte erariali", "6,00", "EXCISE"),
  line("IVA 22%", "23,32", "VAT"),
], null);
const supply = { vector: "EE", domestic: false, supplyPeriod: { periodStart: "2026-10-01", periodEnd: "2026-11-01" }, bands: { f1: 200, f2: 100, f3: 100 } };
const excise = offerExcise(supply);
assert.deepEqual([excise.status, excise.amount], ["DETERMINED", 5], "400 kWh × 0,0125 €/kWh");
const base = { vector: "EE", offerSupplyCost: 90, analysis, domestic: false, validUntil: null, offerComponents: [] };

const receipt = buildQuoteReceipt({ ...base, offerExcise: excise });
const taxes = receipt.rows.find((row) => row.key === "TAXES");
assert.equal(taxes.current, 29.32, "the bill's taxes stay as printed");
assert.equal(taxes.offer, 25.9, "own excise 5,00 + (90 + 5,00) × 22% = 25,90, never the bill's 6,00");
assert.deepEqual(receipt.exciseCheck, { bill: 6, computed: 5, difference: 1, source: excise.source }, "the bill's excise gap is a visible competitor anomaly");
assert.equal(receipt.officialMissing, undefined, "a determined excise is not missing");

// Control: without the computed excise the old estimate copies the bill's excise (the bill's taxes moved by the supply delta) and differs.
const legacy = buildQuoteReceipt(base);
assert.notEqual(legacy.rows.find((row) => row.key === "TAXES").offer, 25.9, "control: the bill-based estimate is a different amount");

// Not determinable (household, 3 kW, residence unknown): the offer taxes are only a reference and the saving is not final.
const household = offerExcise({ ...supply, domestic: true, committedPowerKw: 3, resident: null });
assert.equal(household.status, "NOT_DETERMINABLE");
const unknown = buildQuoteReceipt({ ...base, domestic: true, offerExcise: household });
assert.ok(unknown.officialMissing.some((item) => item.startsWith(OFFER_EXCISE_MISSING) && /residenza/.test(item)), "the missing excise is listed with its reason");

// 2027: rates not verified, never presumed.
assert.equal(offerExcise({ ...supply, supplyPeriod: { periodStart: "2027-01-01", periodEnd: "2027-02-01" } }).status, "NOT_DETERMINABLE");
// Gas: excise not computed by the engine; the gas receipt already lists it as missing.
assert.equal(offerExcise({ ...supply, vector: "GAS" }), null);
console.log("offer-excise-autonoma smoke: ok");
