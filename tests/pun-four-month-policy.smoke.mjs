import assert from "node:assert/strict";
import { closedPunTargetMonths } from "../app/lib/market-refresh/service.ts";
import { MINIMUM_PUN_HISTORY_MONTHS } from "../app/lib/market-refresh/registry.ts";

// Rule changed by Tony on 17/11/2026 (binding): PUN and PSV are kept for the six closed months before the current Italian
// month (was five since 26/10). The expectations below follow the new rule.
assert.equal(MINIMUM_PUN_HISTORY_MONTHS, 6);
assert.deepEqual(closedPunTargetMonths("2026-09-11T00:00:00.000Z"), ["2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03"]);
assert.deepEqual(closedPunTargetMonths("2026-08-01T00:00:00.000Z"), ["2026-07", "2026-06", "2026-05", "2026-04", "2026-03", "2026-02"]);
assert.deepEqual(closedPunTargetMonths("2027-01-15T00:00:00.000Z"), ["2026-12", "2026-11", "2026-10", "2026-09", "2026-08", "2026-07"]);
// The month is the Italian one: 31 October 23:30 UTC is already 1 November in Rome, so October is closed.
assert.deepEqual(closedPunTargetMonths("2026-10-31T23:30:00.000Z")[0], "2026-10");
// Tony 17/12/2026: the yearly MGP archive (one per year) is no longer read: no fallback for the PUN Index.
assert.ok(!(await import("node:fs")).existsSync(new URL("../app/lib/market/gme-historical-archive.ts", import.meta.url)));
console.log("PUN_HISTORY_REQUIRED_MONTHS=6");
console.log("CURRENT_PARTIAL_MONTH_INCLUDED=NO");
console.log("pun four-month policy smoke: ok");
