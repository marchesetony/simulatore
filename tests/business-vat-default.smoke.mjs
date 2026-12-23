import assert from "node:assert/strict";
import { buildCurrentBillEconomicAnalysis } from "../app/lib/foundation/bill-economic-analysis.ts";
import { buildQuoteReceipt } from "../app/lib/quote/receipt.ts";

// Tony 18/11 (regola IVA definitiva, supera il 3/11 «busines sempre 22»): the commercial simulation starts from the IVA the
// bill prints; never 22% automatically. Synthetic business bill printed at 10%: the offer keeps 10% unless the operator changes it.
const line = (description, amount, code = null, unit = "", quantity = "", unitPrice = "") => ({ code, description, amount, quantity, unitPrice, unit, period: null });
const analysis = buildCurrentBillEconomicAnalysis([
  line("Energia Attiva F1", "100,00", "SELLER_ENERGY_FEE", "€/kWh", "400", "0,25"),
  line("Imposte erariali", "10,00", "EXCISE"),
  line("IVA 10%", "11,00", "VAT"),
], null);
const base = { vector: "EE", offerSupplyCost: 100, analysis, validUntil: null, offerComponents: [] };

const business = buildQuoteReceipt({ ...base, domestic: false });
assert.equal(business.billVatRate, 0.1, "the bill's own rate is kept for the bill column");
assert.equal(business.vatRate, 0.1, "business offer starts from the bill's printed 10% (Tony 18/11)");
assert.equal(business.rows.find((row) => row.key === "TAXES").current, 21, "bill taxes as printed");
assert.equal(business.rows.find((row) => row.key === "TAXES").offer, 21, "10,00 excise + (100 + 10) x 10%, as the bill");
const raised = buildQuoteReceipt({ ...base, domestic: false, offerVatRate: 0.22 });
assert.equal(raised.rows.find((row) => row.key === "TAXES").offer, 34.2, "the operator can set 22% after checking the requisites");

const eligible = buildQuoteReceipt({ ...base, domestic: false, offerVatRate: 0.1 });
assert.equal(eligible.vatRate, 0.1, "an explicit 10% is kept");
assert.equal(eligible.rows.find((row) => row.key === "TAXES").offer, 21, "same as the bill at 10%");

const household = buildQuoteReceipt({ ...base, domestic: true });
assert.equal(household.vatRate, 0.1, "households keep the bill's rate");
console.log("business vat default ok");
