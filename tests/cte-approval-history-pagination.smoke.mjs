// Tony 23/12/2026 12:49Z, «STORICO APPROVAZIONI CTE»: the history must show every approval, refusal and denied attempt.
// The shared database answers at most 1,000 rows per request, so a plain read stops there without saying so.
// This test uses a fake provider with that same 1,000-row cap (no database, no network) and checks that:
// - the old plain read really stops at 1,000 (the problem exists);
// - the filtered read by action goes page by page and returns every relevant event, complete;
// - when a read cannot be finished (page cap, or a repository without the filtered read), the history says it is incomplete;
// - the screen pages through all events (500 per page) and shows the incompleteness warning.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { SupabaseRecordRepository } from "../app/lib/production/supabase.ts";
import { LocalFilesystemRepository } from "../app/lib/persistence/local.ts";
import { cteApprovalHistory, parseCteApprovalHistoryFilters } from "../app/lib/cte/approval-history.ts";

const ROW_CAP = 1000;
const TENANT = "tenant_alfa-energia";
const rows = [];
const requests = [];

function fakeClient() {
  return {
    from(table) {
      const state = { table, eq: [], in: null, order: [], range: null, single: false };
      const builder = {
        select() { return builder; },
        eq(column, value) { state.eq.push([column, value]); return builder; },
        in(column, values) { state.in = [column, values]; return builder; },
        order(column, options) { state.order.push([column, options?.ascending !== false]); return builder; },
        range(from, to) { state.range = [from, to]; return builder; },
        maybeSingle() { state.single = true; return builder; },
        then(resolve, reject) {
          requests.push(state);
          let result = rows.filter((row) => state.eq.every(([column, value]) => row[column] === value));
          if (state.in) {
            const field = state.in[0].replace(/^payload->>/, "");
            result = result.filter((row) => state.in[1].includes(String(row.payload[field])));
          }
          for (const [column, ascending] of [...state.order].reverse()) result = [...result].sort((a, b) => (a[column] < b[column] ? -1 : a[column] > b[column] ? 1 : 0) * (ascending ? 1 : -1));
          if (state.range) result = result.slice(state.range[0], state.range[1] + 1);
          result = result.slice(0, ROW_CAP); // the provider's own row limit, as on Supabase
          return Promise.resolve(state.single ? { data: result[0] ?? null, error: null } : { data: result, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
  };
}

const RELEVANT_COUNT = 1300;
const OTHER_COUNT = 1800;
const base = Date.parse("2026-12-01T08:00:00.000Z");
for (let index = 0; index < RELEVANT_COUNT + OTHER_COUNT; index += 1) {
  const relevant = index % 7 < 3 || index >= OTHER_COUNT + 600; // relevant events spread among the others
  rows.push({ index, relevant });
}
let relevantMade = 0;
for (const item of rows.splice(0)) {
  const relevant = relevantMade < RELEVANT_COUNT && (item.relevant || rows.length - relevantMade >= OTHER_COUNT);
  if (relevant) relevantMade += 1;
  const at = new Date(base + item.index * 60_000).toISOString();
  const eventId = `evt-${String(item.index).padStart(5, "0")}`;
  rows.push({
    collection: "audit-events", tenant_id: TENANT, record_id: eventId, schema_version: 1, version: 1, created_at: at, updated_at: at, idempotency_key: null,
    payload: relevant
      ? { schemaVersion: 1, eventId, tenantId: TENANT, principalId: "user_alfa-admin", role: "ADMIN", action: "CTE_INGESTION_APPROVAL", resourceType: "CTE", resourceId: `cte-${item.index}`, timestamp: at, outcome: "ALLOWED", correlationId: "test", metadata: { cteName: `CTE ${item.index}`, versione: "v1" } }
      : { schemaVersion: 1, eventId, tenantId: TENANT, principalId: "user_alfa-admin", role: "ADMIN", action: "BILL_INGESTION_UPLOAD", resourceType: "BILL", resourceId: `bill-${item.index}`, timestamp: at, outcome: "ALLOWED", correlationId: "test", metadata: {} },
  });
}
assert.equal(rows.length, RELEVANT_COUNT + OTHER_COUNT);
assert.equal(rows.filter((row) => row.payload.action === "CTE_INGESTION_APPROVAL").length, RELEVANT_COUNT);

const audit = new SupabaseRecordRepository(fakeClient(), "audit-events");

// 1. The problem: a plain read stops at the provider's 1,000 rows, silently.
const plain = await audit.list(TENANT);
assert.equal(plain.length, ROW_CAP, "the plain read is cut at 1,000 rows");

// 2. The filtered read by action, page by page: every relevant event, nothing else, complete.
requests.length = 0;
const read = await audit.listWhere(TENANT, "action", ["CTE_INGESTION_APPROVAL", "CTE_APPROVAL_ACCESS_DENIED"]);
assert.equal(read.complete, true);
assert.equal(read.records.length, RELEVANT_COUNT);
assert.equal(new Set(read.records.map((record) => record.recordId)).size, RELEVANT_COUNT, "no event read twice");
assert.ok(read.records.every((record) => record.payload.action === "CTE_INGESTION_APPROVAL"));
const pagesRead = requests.length;
assert.equal(pagesRead, 2, "1,300 events = two pages of 1,000");
assert.deepEqual(requests.map((request) => request.range), [[0, 999], [1000, 1999]]);
assert.ok(requests.every((request) => request.in?.[0] === "payload->>action" && request.eq.some(([column, value]) => column === "tenant_id" && value === TENANT)), "filtered on the server, one company only");
assert.deepEqual(requests[0].order.map(([column]) => column), ["created_at", "record_id"], "stable order between pages");

// 3. A read that hits the page cap is reported as incomplete, never as complete.
const capped = await audit.listWhere(TENANT, "action", ["CTE_INGESTION_APPROVAL"], { maxPages: 1 });
assert.equal(capped.complete, false);
assert.equal(capped.records.length, ROW_CAP);
await assert.rejects(() => audit.listWhere(TENANT, "payload'; drop", ["X"]), /PERSISTENCE_FILTER_INVALID/);
await assert.rejects(() => audit.listWhere(TENANT, "action", []), /PERSISTENCE_FILTER_INVALID/);
await assert.rejects(() => audit.listWhere(TENANT, "action", ["A,B)"]), /PERSISTENCE_FILTER_INVALID/);
assert.equal(typeof LocalFilesystemRepository.prototype.listWhere, "function", "the local archive offers the same filtered read");

// 4. The history built on this repository: all 1,300 approvals, 500 per page, complete.
const empty = { list: async () => [], get: async () => null };
const repositories = (auditEvents) => ({ auditEvents, cteArchives: empty, cteArchiveRepository: empty, companies: empty, accessAccounts: empty, foundationMemberships: empty });
const admin = { userId: "user_alfa-admin", tenantId: TENANT, role: "ADMIN", sessionId: "s", issuedAt: "2026-12-23T00:00:00.000Z", expiresAt: "2026-12-24T00:00:00.000Z", source: "LOCAL_DEV" };
const view = (filters, auditEvents = audit) => cteApprovalHistory({ principal: admin, filters: parseCteApprovalHistoryFilters(new URLSearchParams(filters)), repositories: repositories(auditEvents) });

const first = await view("");
assert.equal(first.complete, true);
assert.deepEqual(first.incomplete, []);
assert.equal(first.total, RELEVANT_COUNT, "the history counts every approval, beyond 1,000");
assert.equal(first.pages, 3);
assert.equal(first.page, 1);
assert.equal(first.entries.length, 500);
const last = await view("pagina=3");
assert.equal(last.entries.length, RELEVANT_COUNT - 1000);
const all = [...first.entries, ...(await view("pagina=2")).entries, ...last.entries];
assert.equal(new Set(all.map((entry) => entry.id)).size, RELEVANT_COUNT, "every event reachable through the pages");
assert.ok(all.every((entry, index) => index === 0 || all[index - 1].at >= entry.at), "newest first across pages");
assert.equal((await view("pagina=99")).page, 3, "a page beyond the end shows the last one");
assert.throws(() => parseCteApprovalHistoryFilters(new URLSearchParams("pagina=0")), /CTE_APPROVAL_HISTORY_FILTER_INVALID/);
assert.throws(() => parseCteApprovalHistoryFilters(new URLSearchParams("pagina=abc")), /CTE_APPROVAL_HISTORY_FILTER_INVALID/);

// 5. Incomplete reads are said, with the company and what is missing.
const cappedRepo = { list: audit.list.bind(audit), get: audit.get.bind(audit), listWhere: (tenantId, field, values) => audit.listWhere(tenantId, field, values, { maxPages: 1 }) };
const cut = await view("", cappedRepo);
assert.equal(cut.complete, false);
assert.ok(cut.incomplete.some((item) => /non letti per intero/.test(item)), cut.incomplete.join(" | "));
const withoutFilter = { list: audit.list.bind(audit), get: audit.get.bind(audit) };
const fallback = await view("", withoutFilter);
assert.equal(fallback.complete, false, "a plain read that reaches 1,000 rows cannot be called complete");

// 6. The screen pages through the events and shows the warning when a read is incomplete.
const panel = await readFile(new URL("../app/components/CteApprovalHistoryPanel.tsx", import.meta.url), "utf8");
assert.match(panel, /!view\.complete/);
assert.match(panel, /Storico incompleto/);
assert.match(panel, /view\.incomplete\.map/);
assert.match(panel, /Meno recenti/);
assert.match(panel, /pagina \$\{view\.page\} di \$\{view\.pages\}/);
const route = await readFile(new URL("../app/lib/cte/approval-history.ts", import.meta.url), "utf8");
assert.match(route, /listWhere/);

console.log(`PASS cte-approval-history-pagination: ${RELEVANT_COUNT} approvals among ${rows.length} audit events, provider cap ${ROW_CAP}; plain read ${plain.length}, filtered read ${read.records.length} in ${pagesRead} pages, history ${first.total} events in ${first.pages} pages; incomplete reads reported`);
