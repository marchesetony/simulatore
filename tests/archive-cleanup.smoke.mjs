// Tony (13/12/2026, bonifica archivi, preparazione tecnica): the cleanup is checked record by record right before any
// deletion; approved values in use, cited records and «Periodo non determinabile» bills are never deleted; official
// replacements are new versions next to the cited ones; integrations add only missing official values; every deletion is
// registered first with a full copy and recoverable for 30 days.
import assert from "node:assert/strict";

import { billEligibleFrom, planArchiveCleanup, regulatoryEligibleFrom } from "../app/lib/archive-cleanup/plan.ts";
import { ARCHIVE_CLEANUP_CONFIRMATION, executeArchiveCleanup, restoreArchiveDeletion } from "../app/lib/archive-cleanup/execute.ts";

const EP = "tenant_energia-priva";
const NOW = "2026-12-13T17:00:00.000Z";
const k = (ref) => `${ref.collection}|${ref.tenantId}|${ref.recordId}`;
const ref = (collection, recordId, tenantId = EP) => ({ collection, tenantId, recordId });

// Plan v3 dates: ARERA (effectiveTo − 1 day) + 5 + 4 months, next day; bill period start + 5 + 4 months, next day.
assert.equal(regulatoryEligibleFrom("2026-03-01"), "2026-11-29");
assert.equal(regulatoryEligibleFrom("2026-04-01"), "2027-01-01");
assert.equal(regulatoryEligibleFrom(null), null);
assert.equal(billEligibleFrom("2026-03-01"), "2026-12-02");
assert.equal(billEligibleFrom("2026-07-01"), "2027-04-02");

function world() {
  const reg = (id, value, from, to, extra = {}) => ({ version: 1, payload: { componentCode: "DISPATCHING_TOTAL", customerScope: "DOMESTIC_RESIDENT_BT", effectiveFrom: from, effectiveTo: to, normalizedUnit: "EUR/KWH", normalizedValue: value, ...extra } });
  const records = new Map(Object.entries({
    [k(ref("regulatory-values", "arera_old"))]: reg("arera_old", 0.02, "2026-09-01", "2026-10-01"),
    [k(ref("regulatory-values", "arera_approved"))]: reg("arera_approved", 0.02, "2026-09-01", "2026-10-01"),
    [k(ref("regulatory-values", "arera_inuse"))]: reg("arera_inuse", 0.05, "2026-10-01", "2026-11-01"),
    [k(ref("regulatory-values", "arera_inuse_twin"))]: reg("arera_inuse_twin", 0.05, "2026-10-01", "2026-11-01"),
    [k(ref("regulatory-values", "arera_cited"))]: reg("arera_cited", 0.03, "2026-08-01", "2026-09-01"),
    [k(ref("regulatory-values", "arera_cited_twin"))]: reg("arera_cited_twin", 0.03, "2026-08-01", "2026-09-01"),
    [k(ref("regulatory-values", "arera_expired"))]: reg("arera_expired", 0.04, "2026-01-01", "2026-02-01"),
    [k(ref("regulatory-values", "arera_wrong"))]: reg("arera_wrong", 19.6826, "2026-01-01", "2027-01-01", { componentCode: "METERING_FIXED", normalizedUnit: "EUR/POD/YEAR" }),
    [k(ref("regulatory-values", "arera_right"))]: reg("arera_right", 21.8469, "2026-01-01", "2027-01-01", { componentCode: "METERING_FIXED", normalizedUnit: "EUR/POD/YEAR" }),
    [k(ref("bills", "bill_copy"))]: { version: 1, payload: { sha256: "a".repeat(64), objectKey: `${EP}/bill_copy.pdf`, structuredBill: { billingPeriod: { value: { from: "2026-09-01", to: "2026-09-30" } } } } },
    [k(ref("bills", "bill_keep"))]: { version: 4, payload: { sha256: "a".repeat(64), objectKey: `${EP}/bill_keep.pdf`, structuredBill: { billingPeriod: { value: { from: "2026-09-01", to: "2026-09-30" } } } } },
    [k(ref("bills", "bill_unknown"))]: { version: 1, payload: { sha256: "b".repeat(64), objectKey: `${EP}/bill_unknown.pdf`, structuredBill: { billingPeriod: { value: "" } } } },
    [k(ref("bills", "bill_unknown_twin"))]: { version: 1, payload: { sha256: "b".repeat(64), objectKey: `${EP}/bill_unknown_twin.pdf`, structuredBill: { billingPeriod: { value: { from: "2026-07-01", to: "2026-08-31" } } } } },
    [k(ref("bills", "bill_old"))]: { version: 1, payload: { sha256: "c".repeat(64), objectKey: `${EP}/bill_old.pdf`, structuredBill: { billingPeriod: { value: { from: "2026-03-01", to: "2026-04-30" } } } } },
    [k(ref("bills", "bill_recent"))]: { version: 1, payload: { sha256: "d".repeat(64), objectKey: `${EP}/bill_recent.pdf`, structuredBill: { billingPeriod: { value: { from: "2026-07-01", to: "2026-07-31" } } } } },
    [k({ collection: "document-metadata", tenantId: EP, recordId: "bill_copy" })]: { version: 1, payload: { storageKey: `${EP}/bill_copy.pdf` } },
    [k(ref("market-archives", "gme-pun-2026-09-v2"))]: { version: 2, payload: { status: "APPROVED", record: { version: "2", monthly: 207.54125 } } },
  }));
  const references = new Map(Object.entries({
    [k(ref("regulatory-values", "arera_approved"))]: [{ collection: "regulatory-approval-domains", tenantId: EP, recordId: "domain_1" }],
    [k(ref("regulatory-values", "arera_cited"))]: [{ collection: "proposals", tenantId: EP, recordId: "proposal_1" }],
    [k(ref("regulatory-values", "arera_wrong"))]: [{ collection: "proposals", tenantId: EP, recordId: "proposal_2" }, { collection: "audit-events", tenantId: EP, recordId: "audit_1" }],
    [k(ref("bills", "bill_copy"))]: [{ collection: "document-metadata", tenantId: EP, recordId: "bill_copy" }, { collection: "audit-events", tenantId: EP, recordId: "audit_2" }],
    [k(ref("market-archives", "gme-pun-2026-09-v2"))]: [{ collection: "comparisons", tenantId: EP, recordId: "comparison_1" }],
  }));
  const approvals = new Map([["arera_approved", { effectiveFrom: "2026-09-01", effectiveTo: "2026-10-01" }], ["arera_inuse", { effectiveFrom: "2026-10-01", effectiveTo: "2026-11-01" }], ["arera_expired", { effectiveFrom: "2026-01-01", effectiveTo: "2026-02-01" }], ["arera_right", { effectiveFrom: "2026-01-01", effectiveTo: "2027-01-01" }]]);
  const source = {
    async get(r) { const row = records.get(k(r)); return row ? structuredClone(row) : null; },
    async referencesTo(r) { return structuredClone(references.get(k(r)) ?? []); },
    async effectiveApprovals() { return approvals; },
    async regulatoryValues(tenantId) { return [...records.entries()].filter(([key]) => key.startsWith(`regulatory-values|${tenantId}|`)).map(([, row]) => row.payload); },
  };
  return { records, references, approvals, source };
}

const manifest = {
  approvedBy: "Tony", approvedAt: "2026-12-13T16:25:33Z",
  protected: [{ ref: ref("bills", "bill_unknown"), reason: "«Periodo non determinabile»" }],
  deletions: [
    { ref: ref("regulatory-values", "arera_old"), category: "DUPLICATO", keeper: ref("regulatory-values", "arera_approved") },
    { ref: ref("regulatory-values", "arera_inuse"), category: "DUPLICATO", keeper: ref("regulatory-values", "arera_inuse_twin") },
    { ref: ref("regulatory-values", "arera_cited"), category: "DUPLICATO", keeper: ref("regulatory-values", "arera_cited_twin") },
    { ref: ref("regulatory-values", "arera_expired"), category: "SCADUTO" },
    { ref: ref("regulatory-values", "arera_wrong"), category: "ERRATO" },
    { ref: ref("bills", "bill_copy"), category: "DUPLICATO", keeper: ref("bills", "bill_keep") },
    { ref: ref("bills", "bill_unknown"), category: "DUPLICATO", keeper: ref("bills", "bill_unknown_twin") },
    { ref: ref("bills", "bill_old"), category: "SCADUTO" },
    { ref: ref("bills", "bill_recent"), category: "SCADUTO" },
    { ref: ref("bills", "bill_gone"), category: "SCADUTO" },
  ],
  replacements: [
    { kind: "PUN_NEWSLETTER", tenantId: EP, month: "2026-09", current: { archiveId: "gme-pun-2026-09-v2", version: "2" }, monthly: 207.54, newsletter: "n.207", documentSha256: "eaf07cd8afd1", evidence: "dry run" },
    { kind: "PUN_NEWSLETTER", tenantId: EP, month: "2026-09", current: { archiveId: "gme-pun-2026-09-v2", version: "1" }, monthly: 207.54, newsletter: "n.207", documentSha256: "eaf07cd8afd1", evidence: "stale" },
    { kind: "APPROVED_CORRECTION", tenantId: EP, wrong: "arera_wrong", correct: "arera_right", expectedValue: 21.8469 },
  ],
  integrations: [
    { tenantId: EP, componentCode: "CAPACITY_MARKET_OFF_PEAK", customerScope: "DOMESTIC_RESIDENT_BT", effectiveFrom: "2026-07-01", effectiveTo: "2026-10-01", normalizedValue: 0.003197, normalizedUnit: "EUR/KWH", officialIdentifier: "TERNA_CAPACITY_MARKET_2026Q3", sourceReference: "https://dati.terna.it/x.pdf", sourceSha256Prefix: "5f98898de7d03a31", evidence: "dry run" },
    { tenantId: EP, componentCode: "DISPATCHING_TOTAL", customerScope: "DOMESTIC_RESIDENT_BT", effectiveFrom: "2026-09-01", effectiveTo: "2026-10-01", normalizedValue: 0.02, normalizedUnit: "EUR/KWH", officialIdentifier: "x", sourceReference: "https://www.arera.it/x.pdf", sourceSha256Prefix: "5f98898de7d03a31", evidence: "dry run" },
    { tenantId: EP, componentCode: "CAPACITY_MARKET_OFF_PEAK", customerScope: "DOMESTIC_RESIDENT_BT", effectiveFrom: "2026-10-01", effectiveTo: "2027-01-01", normalizedValue: 0.003423, normalizedUnit: "EUR/KWH", officialIdentifier: "x", sourceReference: "https://example.com/x.pdf", sourceSha256Prefix: "cfc83bb752be4361", evidence: "unofficial" },
  ],
};

// 1. Dry run: verdicts, no write possible (the source has no write function at all).
{
  const { source } = world();
  const plan = await planArchiveCleanup(source, manifest, NOW);
  const verdict = (id) => plan.deletions.find((entry) => entry.ref.recordId === id);
  assert.equal(verdict("arera_old").verdict, "ELIMINABILE");
  assert.equal(verdict("arera_inuse").verdict, "CONFLITTO", "the approved value in use is never deleted");
  assert.match(verdict("arera_inuse").reasons.join(" "), /approvato in uso/);
  assert.equal(verdict("arera_cited").verdict, "MANTENERE");
  assert.match(verdict("arera_cited").reasons.join(" "), /proposte commerciali/);
  assert.equal(verdict("arera_expired").verdict, "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA");
  assert.equal(verdict("arera_wrong").verdict, "MANTENERE", "wrong value cited by a proposal stays until its snapshot exists");
  assert.equal(verdict("bill_copy").verdict, "ELIMINABILE");
  assert.deepEqual(verdict("bill_copy").cascade.map((hit) => hit.collection), ["document-metadata"]);
  assert.equal(verdict("bill_copy").history, 1, "audit is history, not a block");
  assert.equal(verdict("bill_unknown").verdict, "CONFLITTO", "«Periodo non determinabile» is protected even when duplicated");
  assert.equal(verdict("bill_old").verdict, "ELIMINABILE");
  assert.equal(verdict("bill_recent").verdict, "CONFLITTO");
  assert.equal(verdict("bill_gone").verdict, "GIA_ASSENTE");
  assert.equal(plan.replacements[0].verdict, "PREDISPOSTA");
  assert.equal(plan.replacements[0].target, "gme-pun-2026-09-v3");
  assert.equal(plan.replacements[0].citedOld, 1, "the cited version stays as it is");
  assert.equal(plan.replacements[1].verdict, "BLOCCATA", "a version changed since the manifest blocks the replacement");
  assert.equal(plan.replacements[2].verdict, "GIA_ATTIVA");
  assert.deepEqual(plan.integrations.map((entry) => entry.verdict), ["PREDISPOSTA", "GIA_PRESENTE", "BLOCCATA"]);
  assert.match(plan.planSha256, /^[a-f0-9]{64}$/);
  const again = await planArchiveCleanup(source, manifest, NOW);
  assert.equal(again.planSha256, plan.planSha256, "same archive, same plan");
  await assert.rejects(() => planArchiveCleanup(source, { ...manifest, deletions: [...manifest.deletions, manifest.deletions[0]] }, NOW), /DUPLICATE_ENTRY/);
}

// 2. Execution (only in memory here): approved plan, confirmation, pre-flight, fresh check before each operation, revocation
// of expired approvals, register and audit first, automatic stop on any inconsistency, 30-day recovery.
function target(state, { failAudit = false } = {}) {
  const register = new Map(); const quarantined = new Map(); const removed = []; const audits = []; const reapproved = [];
  return {
    register, quarantined, removed, audits, reapproved,
    source: state.source,
    async read(r) { const row = state.records.get(k(r)); return row ? structuredClone(row) : null; },
    async remove(r, expectedVersion) { const row = state.records.get(k(r)); if (!row || row.version !== expectedVersion) throw new Error("PERSISTENCE_VERSION_CONFLICT"); state.records.delete(k(r)); removed.push(k(r)); },
    async restore(r, copy) { state.records.set(k(r), structuredClone({ ...copy, version: copy.version + 1 })); },
    async quarantine(objectKey) { const q = `quarantine/${objectKey}`; quarantined.set(q, objectKey); return q; },
    async unquarantine(q) { quarantined.delete(q); },
    async revokeApproval(tenantId, recordId) { const approval = state.approvals.get(recordId); state.approvals.delete(recordId); return { tenantId, recordId, ...approval, decisionEventId: "audit_revoke" }; },
    async reapprove(tenantId, recordId) { reapproved.push(recordId); state.approvals.set(recordId, { effectiveFrom: "2026-01-01", effectiveTo: "2026-02-01" }); },
    async appendRegister(entry) { if (register.has(entry.entryId)) throw new Error("PERSISTENCE_APPEND_ONLY_CONFLICT"); register.set(entry.entryId, structuredClone(entry)); },
    async readRegister(id) { return structuredClone(register.get(id) ?? null); },
    async listRegister() { return structuredClone([...register.values()]); },
    async audit(event) { if (failAudit && event.outcome === "ALLOWED") throw new Error("AUDIT_UNAVAILABLE"); audits.push(event); },
  };
}
const execManifest = { ...manifest, deletions: manifest.deletions.filter((entry) => ["arera_old", "arera_expired", "bill_copy", "bill_old"].includes(entry.ref.recordId)), replacements: [], integrations: [] };
const options = { now: NOW, operator: "user_tony-marchese", authorization: "Tony 13/12 test", confirmation: ARCHIVE_CLEANUP_CONFIRMATION };
{
  const state = world();
  const plan = await planArchiveCleanup(state.source, execManifest, NOW);
  await assert.rejects(() => executeArchiveCleanup(target(state), execManifest, plan, { ...options, confirmation: "si" }), /NOT_CONFIRMED/);
  await assert.rejects(() => executeArchiveCleanup(target(state), execManifest, plan, { ...options, authorization: " " }), /AUTHORIZATION_REQUIRED/);
  await assert.rejects(() => executeArchiveCleanup(target(state), manifest, plan, options), /PLAN_MANIFEST_MISMATCH/);
  await assert.rejects(() => executeArchiveCleanup(target(state), execManifest, { ...plan, summary: { ...plan.summary, x: 1 } }, options), /PLAN_ALTERED/);
  assert.equal(state.records.size, 17, "nothing deleted without confirmation and an intact plan");
}
{
  // Complete run: 1 approval revoked, 4 records deleted, register and audit for each, approval gone.
  const state = world();
  const plan = await planArchiveCleanup(state.source, execManifest, NOW);
  const t = target(state);
  const result = await executeArchiveCleanup(t, execManifest, plan, options);
  assert.equal(result.completed, true);
  assert.deepEqual(result.deleted.map((r) => r.recordId), ["arera_old", "arera_expired", "bill_copy", "bill_old"]);
  assert.deepEqual(result.revoked.map((r) => r.recordId), ["arera_expired"]);
  assert.ok(!state.approvals.has("arera_expired") && state.approvals.has("arera_approved"));
  assert.ok(!state.records.has(k({ collection: "document-metadata", tenantId: EP, recordId: "bill_copy" })), "own metadata goes with the bill");
  assert.ok(state.records.has(k(ref("bills", "bill_keep"))) && state.records.has(k(ref("regulatory-values", "arera_approved"))));
  const entries = [...t.register.values()];
  assert.equal(entries.filter((entry) => entry.kind === "DELETED").length, 4);
  assert.equal(entries.filter((entry) => entry.kind === "APPROVAL_REVOKED").length, 1);
  assert.equal(t.audits.filter((event) => event.action === "ARCHIVE_RECORD_DELETED").length, 4);
  assert.equal(t.audits.filter((event) => event.action === "ARCHIVE_APPROVAL_REVOKED").length, 1);
  const billEntry = entries.find((entry) => entry.kind === "DELETED" && entry.ref.recordId === "bill_copy");
  assert.equal(billEntry.recoverableUntil, "2027-01-12T17:00:00.000Z");
  assert.equal(billEntry.planSha256, plan.planSha256);
  assert.deepEqual(billEntry.quarantinedObjects.map((item) => item.objectKey), [`${EP}/bill_copy.pdf`]);
  // Recovery within 30 days: bill, metadata and PDF back; the revoked value comes back approved.
  await restoreArchiveDeletion(t, billEntry.entryId, { now: "2027-01-10T10:00:00.000Z", operator: "user_tony-marchese", authorization: "ripristino" });
  assert.ok(state.records.has(k(ref("bills", "bill_copy"))) && state.records.has(k({ collection: "document-metadata", tenantId: EP, recordId: "bill_copy" })));
  assert.ok(!t.quarantined.has(`quarantine/${EP}/bill_copy.pdf`) && t.quarantined.has(`quarantine/${EP}/bill_old.pdf`));
  const expiredEntry = entries.find((entry) => entry.kind === "DELETED" && entry.ref.recordId === "arera_expired");
  assert.ok(expiredEntry.revokedApproval);
  await restoreArchiveDeletion(t, expiredEntry.entryId, { now: "2027-01-10T10:00:00.000Z", operator: "user_tony-marchese", authorization: "ripristino" });
  assert.deepEqual(t.reapproved, ["arera_expired"]);
  assert.equal(t.audits.filter((event) => event.action === "ARCHIVE_RECORD_RESTORED").length, 2);
  await assert.rejects(() => restoreArchiveDeletion(t, billEntry.entryId, { now: "2027-01-10T11:00:00.000Z", operator: "x", authorization: "x" }), /ALREADY_PRESENT/);
  const regEntry = entries.find((entry) => entry.kind === "DELETED" && entry.ref.recordId === "arera_old");
  await assert.rejects(() => restoreArchiveDeletion(t, regEntry.entryId, { now: "2027-01-13T10:00:00.000Z", operator: "x", authorization: "x" }), /RECOVERY_EXPIRED/);
  t.register.set(regEntry.entryId, { ...regEntry, copy: { ...regEntry.copy, payload: { ...regEntry.copy.payload, normalizedValue: 1 } } });
  await assert.rejects(() => restoreArchiveDeletion(t, regEntry.entryId, { now: "2027-01-01T10:00:00.000Z", operator: "x", authorization: "x" }), /COPY_ALTERED/);
}
{
  // A link appears after the dry run: the pre-flight stops the whole run before anything is touched.
  const state = world();
  const plan = await planArchiveCleanup(state.source, execManifest, NOW);
  state.references.set(k(ref("bills", "bill_old")), [{ collection: "comparisons", tenantId: EP, recordId: "comparison_new" }]);
  const t = target(state);
  const result = await executeArchiveCleanup(t, execManifest, plan, options);
  assert.equal(result.completed, false);
  assert.equal(result.stoppedAt.ref.recordId, "bill_old");
  assert.match(result.stoppedAt.reasons.join(" "), /MANTENERE/);
  assert.equal(t.removed.length, 0);
  assert.ok(state.approvals.has("arera_expired"), "no revocation either");
  assert.ok([...t.register.values()].some((entry) => entry.kind === "STOPPED"));
  assert.ok(t.audits.some((event) => event.action === "ARCHIVE_CLEANUP_STOPPED" && event.outcome === "DENIED"));
}
{
  // A version changed since the dry run: stop.
  const state = world();
  const plan = await planArchiveCleanup(state.source, execManifest, NOW);
  state.records.get(k(ref("bills", "bill_copy"))).version = 2;
  const result = await executeArchiveCleanup(target(state), execManifest, plan, options);
  assert.equal(result.completed, false);
  assert.match(result.stoppedAt.reasons.join(" "), /versione cambiata/);
  assert.equal(state.records.size, 17);
}
{
  // Audit unavailable: the run stops at the first record, nothing deleted.
  const state = world();
  const plan = await planArchiveCleanup(state.source, execManifest, NOW);
  const t = target(state, { failAudit: true });
  const result = await executeArchiveCleanup(t, execManifest, plan, options);
  assert.equal(result.completed, false);
  assert.equal(result.deleted.length, 0);
  assert.equal(t.removed.length, 0);
  assert.match(result.stoppedAt.reasons.join(" "), /AUDIT_UNAVAILABLE/);
}
{
  // In steps (a request has a time limit): 2 records per call, the next call resumes from the register, same plan.
  const state = world();
  const plan = await planArchiveCleanup(state.source, execManifest, NOW);
  const t = target(state);
  const first = await executeArchiveCleanup(t, execManifest, plan, { ...options, maxRecords: 2 });
  assert.equal(first.completed, false); assert.equal(first.stoppedAt, null); assert.equal(first.remaining, 2);
  const second = await executeArchiveCleanup(t, execManifest, plan, { ...options, now: "2026-12-13T17:05:00.000Z", maxRecords: 2 });
  assert.equal(second.completed, true); assert.equal(second.remaining, 0);
  assert.deepEqual([...first.deleted, ...second.deleted].map((r) => r.recordId), ["arera_old", "arera_expired", "bill_copy", "bill_old"]);
  // A record listed as deleted in the register but present again (not through a restoration) stops the run.
  state.records.set(k(ref("bills", "bill_old")), { version: 1, payload: { sha256: "c".repeat(64), structuredBill: { billingPeriod: { value: { from: "2026-03-01", to: "2026-04-30" } } } } });
  const third = await executeArchiveCleanup(t, execManifest, plan, { ...options, now: "2026-12-13T17:10:00.000Z" });
  assert.equal(third.completed, false);
  assert.match(third.stoppedAt.reasons.join(" "), /registro/);
}
console.log("archive-cleanup smoke PASS");
