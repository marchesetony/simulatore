// Tony (13/12/2026, «Bonifica archivi» nella Control Room): the real reader/executor over an isolated local archive, with the
// real approval service and audit logger. Checks: dry run writes nothing; owner only; links block; revocation through the
// approval service; register + audit in the owner's company; PDF quarantine; restore within 30 days (re-approval included);
// the execution switch is off by default. Never touches the shared database.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { checksumFor } from "../app/lib/foundation/regulatory-validation.ts";
import { LocalFilesystemAdapter } from "../app/lib/persistence/local.ts";
import { RegulatoryApprovalDomainService } from "../app/lib/regulatory-approval-domain.ts";
import { planArchiveCleanup, canonicalSha256 } from "../app/lib/archive-cleanup/plan.ts";
import { ARCHIVE_CLEANUP_CONFIRMATION, executeArchiveCleanup, restoreArchiveDeletion } from "../app/lib/archive-cleanup/execute.ts";
import { archiveCleanupExecutionEnabled, createArchiveCleanupSource, createArchiveCleanupTarget, listArchiveCleanupRegister } from "../app/lib/archive-cleanup/runtime.ts";
import { APPROVED_ARCHIVE_CLEANUP_MANIFEST, APPROVED_DRY_RUN, APPROVED_MANIFEST_SHA256 } from "../app/lib/archive-cleanup/approved-manifest.ts";

const EP = "tenant_energia-priva";
const PF = "tenant_piattaforma";
const NOW = "2026-12-13T18:30:00.000Z";
const owner = { userId: "user_tony-marchese", tenantId: PF, role: "ADMIN", sessionId: "s", issuedAt: NOW, expiresAt: NOW, source: "LOCAL" };

// The approved list in the code is exactly the one Tony approved (46 = 26 + 20).
assert.equal(canonicalSha256(APPROVED_ARCHIVE_CLEANUP_MANIFEST), APPROVED_MANIFEST_SHA256);
assert.equal(APPROVED_ARCHIVE_CLEANUP_MANIFEST.deletions.length, 46);
assert.equal(APPROVED_DRY_RUN.records.filter((r) => r.verdict === "ELIMINABILE").length, 26);
assert.equal(APPROVED_DRY_RUN.records.filter((r) => r.verdict === "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA").length, 20);
assert.deepEqual(new Set(APPROVED_DRY_RUN.records.map((r) => r.key)), new Set(APPROVED_ARCHIVE_CLEANUP_MANIFEST.deletions.map((d) => `${d.ref.collection}|${d.ref.tenantId}|${d.ref.recordId}`)));
// Execution switch: off unless exactly "enabled".
assert.equal(archiveCleanupExecutionEnabled({}), false);
assert.equal(archiveCleanupExecutionEnabled({ ARCHIVE_CLEANUP_EXECUTION: "true" }), false);
assert.equal(archiveCleanupExecutionEnabled({ ARCHIVE_CLEANUP_EXECUTION: "enabled" }), true);

function regulatory(id, value, effectiveFrom, effectiveTo) {
  const base = { tenantId: EP, id, identityKey: `${EP}|${id}`, version: "1", parentVersionId: null, authority: "ARERA", sourceType: "OFFICIAL_ATTACHMENT", sourceReference: "https://www.arera.it/x", officialIdentifier: `OFF-${id}`, publicationDate: "2025-01-01T00:00:00.000Z", retrievedAt: "2025-01-02T00:00:00.000Z", effectiveFrom, effectiveTo, vector: "EE", customerScope: "DOMESTIC_RESIDENT_BT", componentCode: "UC3", originalValue: value, originalUnit: "EUR/KWH", normalizedValue: value, normalizedUnit: "EUR/KWH", applicationBasis: "smoke", sourceSha256: "a".repeat(64), conversionProvenance: ["smoke"], approvalStatus: "IMPORTED", reviewStatus: "NEEDS_REVIEW" };
  return { ...base, checksum: checksumFor(base) };
}

const root = await mkdtemp(path.join(os.tmpdir(), "archive-cleanup-runtime-"));
try {
  const local = new LocalFilesystemAdapter(root);
  const col = (name) => local.collection(name);
  const metadata = col("document-metadata");
  const blobs = new Map();
  const documentStorage = {
    async store(tenantId, id, bytes) { const key = `${tenantId}/${id}.pdf`; if (blobs.has(key)) throw new Error("EXISTS"); blobs.set(key, bytes); const previous = await metadata.get(tenantId, id); await metadata.put({ tenantId, recordId: id, expectedVersion: previous?.version, payload: { documentId: id, storageKey: key, sha256: createHash("sha256").update(bytes).digest("hex"), mime: "application/pdf", size: bytes.byteLength } }); return key; },
    async read(tenantId, id) { const bytes = blobs.get(`${tenantId}/${id}.pdf`); if (!bytes) throw new Error("DOCUMENT_STORAGE_NOT_FOUND"); return bytes; },
    async remove(tenantId, id) { blobs.delete(`${tenantId}/${id}.pdf`); if (await metadata.get(tenantId, id)) await metadata.delete({ tenantId, recordId: id }); },
  };
  const allowed = new Set(["bills", "document-metadata", "bill-analyses", "official-documents", "official-publications", "market-archives", "regulatory-values", "regulatory-approval-domains", "proposals", "proposal-snapshots", "proposal-presentations", "comparisons", "calculations", "cte-archives", "cte-records", "eligibility-overrides", "exports", "customer-bill-links", "cte-forcing-records", "archive-cleanup-register"]);
  const repos = {
    archiveCollection: (name) => { if (!allowed.has(name)) throw new Error("ARCHIVE_CLEANUP_COLLECTION_FORBIDDEN"); return col(name); },
    documentStorage, regulatoryValues: col("regulatory-values"), approvalDomains: col("regulatory-approval-domains"), auditEvents: col("audit-events"),
  };
  const service = new RegulatoryApprovalDomainService({ regulatoryValues: repos.regulatoryValues, approvalDomains: repos.approvalDomains, auditEvents: repos.auditEvents });

  // Seed: R1 expired and approved (needs revocation), R2 expired twin not approved, R3 expired but cited by a proposal.
  for (const [id, value] of [["arera_r1", 0.01], ["arera_r2", 0.02], ["arera_r3", 0.03]]) await repos.regulatoryValues.put({ tenantId: EP, recordId: id, payload: regulatory(id, value, "2025-01-01T00:00:00.000Z", "2025-04-01T00:00:00.000Z") });
  await service.approveRegulatoryValue({ tenantId: EP, targetRecordId: "arera_r1", principalId: "user_tony-marchese", role: "ADMIN", correlationId: "seed", idempotencyKey: "seed-r1", evidenceReference: "https://www.arera.it/x" });
  await col("proposals").put({ tenantId: EP, recordId: "proposal_1", payload: { regulatoryValueIds: ["arera_r3"] } });
  // Bills: B1 duplicate of B2 (same PDF), with its analysis.
  const pdf = new TextEncoder().encode("%PDF-1.4 smoke");
  for (const id of ["bill-b1", "bill-b2"]) { await documentStorage.store(EP, id, pdf); await col("bills").put({ tenantId: EP, recordId: id, payload: { id, structuredBill: { billingPeriod: { value: { from: "2026-01-01", to: "2026-02-28" } } } } }); }
  await col("bill-analyses").put({ tenantId: EP, recordId: "analysis_b1", payload: { billId: "bill-b1" } });

  const ref = (collection, recordId) => ({ collection, tenantId: EP, recordId });
  const manifest = { approvedBy: "smoke", approvedAt: NOW, protected: [], replacements: [], integrations: [], deletions: [
    { ref: ref("regulatory-values", "arera_r1"), category: "SCADUTO" },
    { ref: ref("regulatory-values", "arera_r2"), category: "SCADUTO" },
    { ref: ref("bills", "bill-b1"), category: "DUPLICATO", keeper: ref("bills", "bill-b2") },
  ] };
  const cited = { ...manifest, deletions: [...manifest.deletions, { ref: ref("regulatory-values", "arera_r3"), category: "SCADUTO" }] };

  // Dry run: verdicts from the real archive, nothing written.
  const before = JSON.stringify(await Promise.all(["regulatory-values", "regulatory-approval-domains", "bills", "audit-events", "archive-cleanup-register"].map((name) => col(name).list(name === "archive-cleanup-register" || name === "audit-events" ? PF : EP))));
  const dry = await planArchiveCleanup(createArchiveCleanupSource(repos), cited, NOW);
  const verdict = Object.fromEntries(dry.deletions.map((check) => [check.ref.recordId, check.verdict]));
  assert.deepEqual(verdict, { arera_r1: "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA", arera_r2: "ELIMINABILE", "bill-b1": "ELIMINABILE", arera_r3: "MANTENERE" });
  assert.deepEqual(dry.deletions.find((check) => check.ref.recordId === "bill-b1").cascade.map((hit) => hit.collection).sort(), ["bill-analyses", "document-metadata"]);
  assert.equal(JSON.stringify(await Promise.all(["regulatory-values", "regulatory-approval-domains", "bills", "audit-events", "archive-cleanup-register"].map((name) => col(name).list(name === "archive-cleanup-register" || name === "audit-events" ? PF : EP)))), before, "the dry run writes nothing");

  // Owner only.
  assert.throws(() => createArchiveCleanupTarget(repos, { ...owner, tenantId: EP }), /ARCHIVE_CLEANUP_OWNER_REQUIRED/);
  assert.throws(() => createArchiveCleanupTarget(repos, { ...owner, role: "ANALYST" }), /ARCHIVE_CLEANUP_OWNER_REQUIRED/);
  const target = createArchiveCleanupTarget(repos, owner);
  await assert.rejects(() => target.remove({ collection: "audit-events", tenantId: EP, recordId: "x" }, 1), /ARCHIVE_CLEANUP_COLLECTION_FORBIDDEN/);

  // A link added after the dry run stops the run before anything is touched.
  const plan = await planArchiveCleanup(createArchiveCleanupSource(repos), manifest, NOW);
  await col("comparisons").put({ tenantId: EP, recordId: "comparison_new", payload: { values: ["arera_r2"] } });
  const stopped = await executeArchiveCleanup(target, manifest, plan, { now: NOW, operator: owner.userId, authorization: "smoke authorization", confirmation: ARCHIVE_CLEANUP_CONFIRMATION });
  assert.equal(stopped.deleted.length, 0); assert.equal(stopped.revoked.length, 0); assert.ok(stopped.stoppedAt);
  assert.ok(await repos.regulatoryValues.get(EP, "arera_r1")); assert.ok((await repos.approvalDomains.list(EP)).some((domain) => domain.payload.effectiveApprovals.some((a) => a.targetRecordId === "arera_r1")));
  await col("comparisons").delete({ tenantId: EP, recordId: "comparison_new" });

  // Real run on the isolated archive.
  const plan2 = await planArchiveCleanup(createArchiveCleanupSource(repos), manifest, NOW);
  const result = await executeArchiveCleanup(target, manifest, plan2, { now: NOW, operator: owner.userId, authorization: "smoke authorization", confirmation: ARCHIVE_CLEANUP_CONFIRMATION });
  assert.equal(result.completed, true, JSON.stringify(result.stoppedAt));
  assert.equal(result.deleted.length, 3); assert.equal(result.revoked.length, 1);
  assert.equal(await repos.regulatoryValues.get(EP, "arera_r1"), null);
  assert.ok(!(await repos.approvalDomains.list(EP)).some((domain) => domain.payload.effectiveApprovals.some((a) => a.targetRecordId === "arera_r1")), "approval revoked through the service");
  assert.equal(await col("bills").get(EP, "bill-b1"), null); assert.equal(await col("bill-analyses").get(EP, "analysis_b1"), null); assert.equal(blobs.has(`${EP}/bill-b1.pdf`), false);
  assert.ok(blobs.has(`${EP}/archive-quarantine_bill-b1.pdf`), "PDF kept in quarantine");
  assert.ok(await col("bills").get(EP, "bill-b2"), "the kept copy stays");
  const register = await listArchiveCleanupRegister(repos);
  assert.deepEqual(register.map((entry) => entry.kind).sort(), ["APPROVAL_REVOKED", "DELETED", "DELETED", "DELETED", "STOPPED"]);
  const audits = (await repos.auditEvents.list(PF)).map((record) => record.payload);
  assert.equal(audits.filter((event) => event.action === "ARCHIVE_RECORD_DELETED").length, 3);
  assert.equal(audits.filter((event) => event.action === "ARCHIVE_APPROVAL_REVOKED").length, 1);
  assert.ok(audits.every((event) => event.metadata.targetTenant), "company concerned in every audit event");
  assert.ok(audits.some((event) => event.action === "ARCHIVE_CLEANUP_STOPPED"), "the stop is audited");

  // Restore within 30 days: record, cascade, PDF and approval come back.
  for (const entry of register.filter((item) => item.kind === "DELETED")) await restoreArchiveDeletion(target, entry.entryId, { now: "2026-12-20T10:00:00.000Z", operator: owner.userId, authorization: "smoke restore" });
  assert.ok(await repos.regulatoryValues.get(EP, "arera_r1")); assert.ok(await col("bills").get(EP, "bill-b1")); assert.ok(await col("bill-analyses").get(EP, "analysis_b1"));
  assert.deepEqual(await documentStorage.read(EP, "bill-b1"), pdf); assert.equal(blobs.has(`${EP}/archive-quarantine_bill-b1.pdf`), false);
  assert.ok((await repos.approvalDomains.list(EP)).some((domain) => domain.payload.effectiveApprovals.some((a) => a.targetRecordId === "arera_r1")), "approval restored");
  assert.equal((await listArchiveCleanupRegister(repos)).filter((entry) => entry.kind === "RESTORED").length, 3);
  console.log("archive-cleanup-runtime smoke: PASS");
} finally {
  await rm(root, { recursive: true, force: true });
}
