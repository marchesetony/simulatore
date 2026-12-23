import assert from "node:assert/strict";
import { buildCurrentBillEconomicAnalysis } from "../app/lib/foundation/bill-economic-analysis.ts";
import { buildQuoteReceipt, COMPARISON_BASE_INCOMPLETE } from "../app/lib/quote/receipt.ts";

// Collaudo economico 23/12/2026 (D4, bolletta Axpo: «Quota per consumi – totale» 198 € not classified, saving shown as determined
// on 118,77 of 314,08 €). Tony 22/12 regola 8 and 23/12 punto 5: lines that stay outside the compared amounts make the base
// incomplete, so the saving is not final and the lines are named; nothing is moved to make the total match (regola 4).
const line = (description, amount, code = null) => ({ code, description, amount, quantity: "", unitPrice: "", unit: "", period: null });
const receiptOf = (lines, total) => buildQuoteReceipt({ vector: "EE", offerSupplyCost: 50, analysis: buildCurrentBillEconomicAnalysis(lines, total), domestic: false, validUntil: null, offerComponents: [] });

const outside = receiptOf([line("Spesa per la vendita di energia elettrica", "60,00", "SELLER_ENERGY_FEE"), line("Quota mai vista", "40,00", "LINEA_NON_CATALOGATA"), line("Totale bolletta", "100,00", "BILL_TOTAL")], "100,00");
assert.equal(outside.currentTotal, 60, "the compared base keeps only the classified supply");
assert.ok(outside.officialMissing?.some((item) => item.startsWith(COMPARISON_BASE_INCOMPLETE) && /Quota mai vista/.test(item) && /40,00 €/.test(item)), "the line outside the base is named and the saving is not final");

// Control: the compared amounts already equal the printed total; an unclassified detail inside them does not block.
const inside = receiptOf([line("Spesa per la vendita di energia elettrica", "60,00", "SELLER_ENERGY_FEE"), line("Totale bolletta", "60,00", "BILL_TOTAL")], "60,00");
assert.equal(inside.officialMissing?.some((item) => item.startsWith(COMPARISON_BASE_INCOMPLETE)) ?? false, false, "control: a reconciled base is never blocked");
console.log("base-confronto-incompleta smoke: ok");
