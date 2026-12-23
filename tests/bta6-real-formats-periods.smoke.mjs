import assert from "node:assert/strict";
import { billedMonths, bta6PowerBasis, lastBilledDay, lineKw } from "../app/lib/ingestion/bta6-power-basis.ts";
import { parseItalianPeriod } from "../app/lib/ingestion/billing-period.ts";
import { simulationPeriodOf } from "../app/lib/calculation/bill-driven.ts";
import { monthsInSimulationPeriod } from "../app/lib/calculation/input.ts";
import { archiveMonthOf, competenceMonths } from "../app/lib/ui/bill-archive-month.ts";

// Tony (3/12/2026, collaudo di cbbdd72, problema 1): «Agosto 2026» is stored 2026-08-01 → 2026-09-01 (month names end on the
// next month's first day) and must count August only, like the calculation. Printed day dates keep their last day.
const august = parseItalianPeriod("Agosto 2026");
assert.deepEqual([august.from, august.to], ["2026-08-01", "2026-09-01"]);
assert.equal(lastBilledDay(august.from, august.to), "2026-08-31");
assert.deepEqual(billedMonths(august.from, august.to), ["2026-08"]);
assert.deepEqual(billedMonths("2026-09-01", "2026-10-01"), ["2026-09"], "Settembre 2026");
const julAug = parseItalianPeriod("luglio - agosto 2026");
assert.deepEqual(billedMonths(julAug.from, julAug.to), ["2026-07", "2026-08"], "two months named: both, no third");
const decJan = parseItalianPeriod("dic 2025 / gen 2026");
assert.deepEqual(billedMonths(decJan.from, decJan.to), ["2025-12", "2026-01"], "across the year end");
// Printed day dates: unchanged, partial and multi-month periods included.
assert.deepEqual(billedMonths("2026-08-01", "2026-08-31"), ["2026-08"]);
assert.deepEqual(billedMonths("2026-07-01", "2026-08-31"), ["2026-07", "2026-08"]);
assert.deepEqual(billedMonths("2026-03-01", "2026-04-30"), ["2026-03", "2026-04"]);
assert.deepEqual(billedMonths("2026-07-15", "2026-08-14"), ["2026-07", "2026-08"], "partial months: both touched");
assert.deepEqual(billedMonths("2026-08-01", "2026-08-01"), ["2026-08"], "one day on the 1st");
assert.equal(lastBilledDay("2026-08-01", null), null);
// Same months as the calculation for every stored form.
for (const [from, to] of [["2026-08-01", "2026-09-01"], ["2026-08-01", "2026-08-31"], ["2026-07-01", "2026-08-31"], ["2026-07-01", "2026-09-01"], ["2025-12-01", "2026-02-01"]]) {
  assert.deepEqual(billedMonths(from, to), monthsInSimulationPeriod(simulationPeriodOf({ periodStart: from, periodEnd: to })), `${from} → ${to}`);
}
// Archive: the bill is filed under August, not September, and found only in August.
assert.equal(archiveMonthOf("2026-08-01", "2026-09-01"), "2026-08");
assert.deepEqual(competenceMonths("2026-08-01", "2026-09-01"), ["2026-08"]);
assert.equal(archiveMonthOf("2026-08-01", "2026-08-31"), "2026-08");
assert.deepEqual(competenceMonths("2026-07-01", "2026-08-31"), ["2026-07", "2026-08"]);
assert.deepEqual(competenceMonths("2026-11-15", "2027-01-14"), ["2026-11", "2026-12", "2027-01"]);
console.log("BILL_PERIOD_MONTH_NAMES_NO_EXTRA_MONTH=PASS");

// The real bill f47d8208 (francesco, Agosto 2026, 22 kW): 13,4 kW billed for August, nothing else; before, September was
// added and left NON DETERMINABILE, so the power quota was blocked.
const francesco = { lines: [{ unit: "EUR/KW", quantity: "13,4 kW", unitPrice: "4,266418", amount: "57,17", periodRaw: "01/08/2026 - 31/08/2026" }], printedMaximum: null, statedBasis: "UNKNOWN", committedKw: 22, availableKw: 22 };
const francescoBasis = bta6PowerBasis(francesco, billedMonths("2026-08-01", "2026-09-01"));
assert.deepEqual(francescoBasis.months, [{ month: "2026-08", kw: 13.4, origin: "BILLED_KW_LINES" }]);
assert.deepEqual(francescoBasis.undetermined, []);
assert.equal(francescoBasis.blocked, null);
console.log("BTA6_FRANCESCO_AUGUST_ONLY=PASS");

// Tony (3/12/2026, problema 2): the real formats, with the lines as stored.
const mercuri = { unit: "EUR/KW di potenza impegnata/mese", quantity: "14,5000000 kW x 1,0000000 mese", unitPrice: "1,2347000", amount: "17,90", periodRaw: "dal 01.07.2026 al 31.07.2026" };
assert.equal(lineKw(mercuri), 14.5);
assert.equal(lineKw({ unit: "EUR/KW/mese", quantity: "3,0 kW x 1 mesi", periodRaw: "01/07/2026 - 31/07/2026" }), 3);
assert.equal(lineKw({ unit: "EUR/KW/mese", quantity: "9,0 kW per 1 mesi", periodRaw: "01/03/2026 - 31/03/2026" }), 9);
const pappalardo = { unit: "EUR/KW/mese", quantity: "9,26 / 1", unitPrice: "2,74414167", amount: "25,41", periodRaw: "01/09/2026 - 30/09/2026" };
assert.equal(lineKw(pappalardo), 9.26);
// The oneri line of the same bill: price × kW does not give its amount, its one-month period confirms it.
assert.equal(lineKw({ ...pappalardo, unitPrice: "0,01000000", amount: "0,01" }), 9.26);
// Without a period, the amount confirms it; with neither, or without a per-kW-per-month unit, «/ 1» is never presumed a power.
assert.equal(lineKw({ ...pappalardo, periodRaw: "" }), 9.26);
assert.equal(lineKw({ ...pappalardo, periodRaw: "", amount: "30,00" }), null);
assert.equal(lineKw({ ...pappalardo, unit: "EUR/KW" }), null, "unit not per month");
assert.equal(lineKw({ ...pappalardo, unit: "kW" }), null);
assert.equal(lineKw({ ...pappalardo, periodRaw: "01/08/2026 - 30/09/2026" }), null, "a two-month line does not confirm «/ 1»");
// Still ambiguous: another month count, multiplications, misread digits.
for (const quantity of ["9,0 kW per 0 mesi", "13,4 kW x 2 mesi", "13,4 x 2", "9,26 / 2", "1l,4", "3l5", "l3,4", "14,5 kW x 1,5 mese", "9,26 / 1 / 1", "/ 1"]) {
  assert.equal(lineKw({ unit: "EUR/KW/mese", quantity, unitPrice: "1", amount: "1", periodRaw: "01/09/2026 - 30/09/2026" }), null, quantity);
}
// The rule: Mercuri July 14,5 kW (printed maximum 14,500 KW), Pappalardo September 9,26 kW.
const mercuriBasis = bta6PowerBasis({ lines: [{ unit: "kW", quantity: "14,500", periodRaw: "" }, mercuri, { ...mercuri, unitPrice: "0,2877000", amount: "4,17" }], printedMaximum: "14,500 KW", statedBasis: "UNKNOWN", committedKw: 17, availableKw: 17 }, billedMonths("2026-07-01", "2026-07-31"));
assert.equal(mercuriBasis.blocked, null);
assert.deepEqual(mercuriBasis.months, [{ month: "2026-07", kw: 14.5, origin: "BILLED_KW_LINES" }]);
const pappalardoLines = [{ unit: "kW", quantity: "9,26", periodRaw: "" }, pappalardo, { ...pappalardo, unitPrice: "0,01000000", amount: "0,01" }, { ...pappalardo, unitPrice: "1,23470000", amount: "11,43" }, { ...pappalardo, unitPrice: "0,28770000", amount: "2,66" }];
const pappalardoBasis = bta6PowerBasis({ lines: pappalardoLines, printedMaximum: null, statedBasis: "UNKNOWN", committedKw: 19.8, availableKw: 19.8 }, billedMonths("2026-09-01", "2026-09-30"));
assert.equal(pappalardoBasis.blocked, null);
assert.deepEqual(pappalardoBasis.months, [{ month: "2026-09", kw: 9.26, origin: "BILLED_KW_LINES" }]);
// One genuinely ambiguous line still blocks the whole bill.
const mixed = bta6PowerBasis({ lines: [pappalardo, { ...pappalardo, quantity: "9,26 / 2" }], printedMaximum: null, statedBasis: "UNKNOWN", committedKw: 19.8 }, ["2026-09"]);
assert.deepEqual(mixed.blocked, { reason: "KW_QUANTITY_AMBIGUOUS", texts: ["9,26 / 2"] });
console.log("P12_REAL_FORMATS_READ=PASS");
console.log("P12_AMBIGUOUS_STILL_BLOCKED=PASS");
