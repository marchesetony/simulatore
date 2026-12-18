import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { billDisplayEnd, formatBillDisplayPeriod } from "../app/lib/ui/format.ts";
import { parseItalianPeriod } from "../app/lib/ingestion/billing-period.ts";

// Tony (3/12/2026): «se il documento indica 31/08, l'interfaccia deve visualizzare 31/08, non 30/08».
const shown = (printed) => { const period = parseItalianPeriod(printed); return formatBillDisplayPeriod(period.from, period.to); };
assert.equal(shown("01/08/2026 - 31/08/2026"), "01/08/2026 – 31/08/2026");
assert.equal(shown("dal 01/09/2026 al 30/09/2026"), "01/09/2026 – 30/09/2026");
assert.equal(shown("01/07/2026 - 31/08/2026"), "01/07/2026 – 31/08/2026", "two months printed");
assert.equal(formatBillDisplayPeriod("2026-10-01", "2026-10-31"), "01/10/2026 – 31/10/2026", "ISO dates from the reader");
assert.equal(shown("15/07/2026 - 14/08/2026"), "15/07/2026 – 14/08/2026", "partial period");
assert.equal(shown("01/02/2026 - 28/02/2026"), "01/02/2026 – 28/02/2026");
// Month names: stored with the next month's first day, shown as the month's last day.
assert.equal(shown("Agosto 2026"), "01/08/2026 – 31/08/2026");
assert.equal(shown("Settembre 2026"), "01/09/2026 – 30/09/2026");
assert.equal(shown("luglio - agosto 2026"), "01/07/2026 – 31/08/2026");
assert.equal(shown("Febbraio 2028"), "01/02/2028 – 29/02/2028", "leap year");
// Stored values of the archive (3/12/2026): f47d8208 «Agosto 2026», 3475a6bf «dal 01.07.2026 al 31.07.2026».
assert.equal(formatBillDisplayPeriod("2026-08-01", "2026-09-01"), "01/08/2026 – 31/08/2026");
assert.equal(formatBillDisplayPeriod("2026-07-01", "2026-07-31"), "01/07/2026 – 31/07/2026");
assert.equal(formatBillDisplayPeriod("2026-08-01", null), "");
console.log("BILL_PERIOD_PRINTED_END_SHOWN=PASS");
console.log("BILL_PERIOD_MONTH_NAME_END_SHOWN=PASS");

// The simulation panel shows the stored period with the same rule (it subtracted one day from every end before).
assert.equal(billDisplayEnd("2026-08-01", "2026-08-31"), "2026-08-31");
assert.equal(billDisplayEnd("2026-08-01", "2026-09-01"), "2026-08-31");
const panel = readFileSync(new URL("../app/components/BillDrivenSimulationPanel.tsx", import.meta.url), "utf8");
assert.match(panel, /billDisplayEnd\(context\.billingPeriod\.periodStart, context\.billingPeriod\.periodEnd/);
assert.doesNotMatch(panel, /periodEnd\.slice\(0, 10\)\}T00:00:00Z`\) - 86_400_000/);
console.log("BILL_PERIOD_SIMULATION_PANEL_END_SHOWN=PASS");
