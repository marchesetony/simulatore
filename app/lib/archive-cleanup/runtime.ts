// Tony (13/12/2026, «Bonifica archivi» nella Control Room): the real reader and the real executor of the approved cleanup,
// over the same archive the platform uses. Reading (dry run, status) never writes. The executor is only built for a request
// of the platform owner and only used when the execution switch is on; it writes through the existing services (approval
// service for revocations, audit logger, document storage) and keeps its own append-only register in the owner's company.
import { createHash } from "node:crypto";
import type { AuthenticatedPrincipal } from "../auth/types";
import type { DocumentStoragePort } from "../foundation/real-bill";
import type { RegulatoryValueRecord } from "../foundation/regulatory-types";
import type { AuditEventRepository, DeletableTenantRecordRepository, TenantRecordRepository } from "../persistence/types";
import type { RegulatoryApprovalDomainState } from "../regulatory-approval-domain";
import { approveRegulatoryValue, revokeRegulatoryValue } from "../regulatory-approval-domain";
import { AuditLogger } from "../persistence/audit";
import { ARCHIVE_CLEANUP_COLLECTIONS, type ArchiveCleanupCollectionName } from "./collections";
import type { ArchiveCleanupSource, CleanupRef, ReferenceHit, SnapshotRecord } from "./plan";
import type { ArchiveCleanupTarget, CleanupAuditEvent, DeletionRegisterEntry, RevokedApproval } from "./execute";

export const ARCHIVE_CLEANUP_OWNER_TENANT = "tenant_piattaforma";
export const ARCHIVE_CLEANUP_REGISTER = "archive-cleanup-register" as const;
/** Off unless set to exactly "enabled" in the environment: until then only the dry run and the history are available. */
export const ARCHIVE_CLEANUP_EXECUTION_SWITCH = "ARCHIVE_CLEANUP_EXECUTION";
export const archiveCleanupExecutionEnabled = (env: Readonly<Record<string, string | undefined>> = process.env): boolean => env[ARCHIVE_CLEANUP_EXECUTION_SWITCH] === "enabled";

export interface ArchiveCleanupRepositories {
  readonly archiveCollection: (name: ArchiveCleanupCollectionName) => DeletableTenantRecordRepository<unknown>;
  readonly documentStorage: DocumentStoragePort;
  readonly regulatoryValues: TenantRecordRepository<RegulatoryValueRecord>;
  readonly approvalDomains: TenantRecordRepository<RegulatoryApprovalDomainState>;
  readonly auditEvents: AuditEventRepository;
}

/** Collections scanned for links to a record (the register is the cleanup's own history and never blocks). */
const LINK_COLLECTIONS = ARCHIVE_CLEANUP_COLLECTIONS.filter((name) => name !== ARCHIVE_CLEANUP_REGISTER);
const QUARANTINE_PREFIX = "archive-quarantine_";
const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const short = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

/** Read side: what the dry run, the status page and the executor read. Lists are read once per instance (one request). */
export function createArchiveCleanupSource(repos: ArchiveCleanupRepositories): ArchiveCleanupSource & { readonly reset: () => void } {
  let lists = new Map<string, Promise<readonly { readonly recordId: string; readonly text: string }[]>>();
  const listed = (collection: ArchiveCleanupCollectionName, tenantId: string) => {
    const id = `${collection}|${tenantId}`;
    if (!lists.has(id)) lists.set(id, repos.archiveCollection(collection).list(tenantId).then((records) => records.map((record) => ({ recordId: record.recordId, text: JSON.stringify(record.payload ?? null) }))));
    return lists.get(id)!;
  };
  return {
    reset: () => { lists = new Map(); },
    async get(ref: CleanupRef): Promise<SnapshotRecord | null> {
      const record = await repos.archiveCollection(ref.collection).get(ref.tenantId, ref.recordId);
      if (!record) return null;
      const payload = { ...asRecord(record.payload) };
      if (ref.collection === "bills" && typeof payload.sha256 !== "string") {
        const metadata = await repos.archiveCollection("document-metadata").get(ref.tenantId, ref.recordId);
        const sha = asRecord(metadata?.payload).sha256;
        if (typeof sha === "string") payload.sha256 = sha;
      }
      return { version: record.version, payload };
    },
    async referencesTo(ref: CleanupRef): Promise<readonly ReferenceHit[]> {
      // Conservative on purpose: any record of the same company whose content names the identifier counts as a link.
      const pattern = new RegExp(`(^|[^A-Za-z0-9_-])${escape(ref.recordId)}($|[^A-Za-z0-9_-])`);
      const hits: ReferenceHit[] = [];
      for (const collection of LINK_COLLECTIONS) {
        for (const record of await listed(collection, ref.tenantId)) {
          if (collection === ref.collection && record.recordId === ref.recordId) continue;
          if (record.recordId === ref.recordId || pattern.test(record.text)) hits.push({ collection, tenantId: ref.tenantId, recordId: record.recordId });
        }
      }
      return hits;
    },
    async effectiveApprovals(tenantId: string) {
      lists.delete(`regulatory-approval-domains|${tenantId}`);
      const result = new Map<string, { readonly effectiveFrom: string; readonly effectiveTo: string | null }>();
      for (const domain of await repos.approvalDomains.list(tenantId)) for (const approval of domain.payload.effectiveApprovals ?? []) result.set(approval.targetRecordId, { effectiveFrom: approval.effectiveFrom, effectiveTo: approval.effectiveTo });
      return result;
    },
    async regulatoryValues(tenantId: string) {
      return (await repos.regulatoryValues.list(tenantId)).map((record) => asRecord(record.payload));
    },
  };
}

const objectId = (objectKey: string): { readonly tenantId: string; readonly id: string } => {
  const match = /^(tenant_[a-z0-9-]+)\/([A-Za-z0-9._:-]+)\.pdf$/.exec(objectKey);
  if (!match) throw new Error(`ARCHIVE_CLEANUP_OBJECT_KEY_UNSUPPORTED: ${short(objectKey, 120)}`);
  return { tenantId: match[1], id: match[2] };
};

/** Audit metadata must be short plain values without sensitive-looking names: the authorisation reference goes as «mandato». */
const auditMetadata = (metadata: Readonly<Record<string, string>>, targetTenant: string): Record<string, string> => {
  const result: Record<string, string> = { targetTenant };
  for (const [name, value] of Object.entries(metadata)) result[name === "authorization" ? "mandato" : name] = short(value, 256);
  return result;
};

/**
 * Write side, for one request of the platform owner. Every change goes through the existing services: revocations and
 * re-approvals through the approval service (its own audit, version check), audit events through the audit logger, PDFs
 * through the document storage. The register is append-only: entries are never changed or removed.
 */
export function createArchiveCleanupTarget(repos: ArchiveCleanupRepositories, principal: AuthenticatedPrincipal): ArchiveCleanupTarget {
  if (principal.tenantId !== ARCHIVE_CLEANUP_OWNER_TENANT || principal.role !== "ADMIN") throw new Error("ARCHIVE_CLEANUP_OWNER_REQUIRED");
  const source = createArchiveCleanupSource(repos);
  const register = repos.archiveCollection(ARCHIVE_CLEANUP_REGISTER);
  const audit = new AuditLogger(repos.auditEvents);
  const approvalRepos = { regulatoryValues: repos.regulatoryValues, approvalDomains: repos.approvalDomains, auditEvents: repos.auditEvents };
  const correlation = (value: string) => `archive-cleanup-${hash(value).slice(0, 32)}`;
  const read = async (ref: CleanupRef | ReferenceHit): Promise<SnapshotRecord | null> => {
    const record = await repos.archiveCollection(ref.collection as ArchiveCleanupCollectionName).get(ref.tenantId, ref.recordId);
    return record ? { version: record.version, payload: asRecord(record.payload) } : null;
  };
  const collection = (ref: CleanupRef | ReferenceHit) => {
    if (!(ARCHIVE_CLEANUP_COLLECTIONS as readonly string[]).includes(ref.collection) || ref.collection === ARCHIVE_CLEANUP_REGISTER) throw new Error("ARCHIVE_CLEANUP_COLLECTION_FORBIDDEN");
    return repos.archiveCollection(ref.collection as ArchiveCleanupCollectionName);
  };
  return {
    source,
    // Called by the executor immediately before each record: its links are read again from the archive.
    refresh: () => source.reset(),
    read,
    async remove(ref, expectedVersion) {
      // A PDF's metadata goes together with its file (already copied to quarantine by the executor).
      source.reset();
      if (ref.collection === "document-metadata") { await repos.documentStorage.remove(ref.tenantId, ref.recordId); return; }
      await collection(ref).delete({ tenantId: ref.tenantId, recordId: ref.recordId, expectedVersion });
    },
    async restore(ref, copy) {
      if (await read(ref)) throw new Error("ARCHIVE_CLEANUP_RECORD_ALREADY_PRESENT");
      source.reset();
      await collection(ref).put({ tenantId: ref.tenantId, recordId: ref.recordId, payload: copy.payload });
    },
    async quarantine(objectKey) {
      const { tenantId, id } = objectId(objectKey);
      const quarantineId = `${QUARANTINE_PREFIX}${id}`;
      const existing = await repos.archiveCollection("document-metadata").get(tenantId, quarantineId);
      if (!existing) await repos.documentStorage.store(tenantId, quarantineId, await repos.documentStorage.read(tenantId, id));
      return `${tenantId}/${quarantineId}.pdf`;
    },
    async unquarantine(quarantineKey, objectKey) {
      const from = objectId(quarantineKey); const to = objectId(objectKey);
      if (from.tenantId !== to.tenantId || from.id !== `${QUARANTINE_PREFIX}${to.id}`) throw new Error("ARCHIVE_CLEANUP_QUARANTINE_MISMATCH");
      await repos.documentStorage.store(to.tenantId, to.id, await repos.documentStorage.read(from.tenantId, from.id));
      await repos.documentStorage.remove(from.tenantId, from.id);
    },
    async revokeApproval(tenantId, recordId, evidence): Promise<RevokedApproval> {
      const before = (await source.effectiveApprovals(tenantId)).get(recordId);
      if (!before) throw new Error("ARCHIVE_CLEANUP_APPROVAL_NOT_FOUND");
      const result = await revokeRegulatoryValue(approvalRepos, { tenantId, targetRecordId: recordId, principalId: principal.userId, role: "ADMIN", correlationId: correlation(`revoke|${tenantId}|${recordId}|${evidence}`), idempotencyKey: `archive-cleanup-revoke-${hash(`${tenantId}|${recordId}|${evidence}`).slice(0, 48)}`, evidenceReference: short(`Bonifica archivi: ${evidence}`, 256) });
      if (!result.effective && !result.idempotent) throw new Error("ARCHIVE_CLEANUP_REVOCATION_NOT_EFFECTIVE");
      return { tenantId, recordId, effectiveFrom: before.effectiveFrom, effectiveTo: before.effectiveTo, decisionEventId: result.decisionEventId };
    },
    async reapprove(tenantId, recordId, evidence) {
      const result = await approveRegulatoryValue(approvalRepos, { tenantId, targetRecordId: recordId, principalId: principal.userId, role: "ADMIN", correlationId: correlation(`reapprove|${tenantId}|${recordId}|${evidence}`), idempotencyKey: `archive-cleanup-reapprove-${hash(`${tenantId}|${recordId}|${evidence}`).slice(0, 48)}`, evidenceReference: short(`Ripristino bonifica archivi: ${evidence}`, 256) });
      if (!result.effective && !result.idempotent) throw new Error("ARCHIVE_CLEANUP_REAPPROVAL_NOT_EFFECTIVE");
    },
    async appendRegister(entry: DeletionRegisterEntry) {
      await register.append({ tenantId: ARCHIVE_CLEANUP_OWNER_TENANT, recordId: entry.entryId, payload: entry, idempotencyKey: entry.entryId, now: entry.at });
    },
    async readRegister(entryId) {
      const record = await register.get(ARCHIVE_CLEANUP_OWNER_TENANT, entryId);
      return record ? record.payload as DeletionRegisterEntry : null;
    },
    listRegister: () => listArchiveCleanupRegister(repos),
    async audit(event: CleanupAuditEvent) {
      // Written in the owner's company (the operator's own tenant); the company concerned is in the metadata.
      await audit.record({ principal, tenantId: ARCHIVE_CLEANUP_OWNER_TENANT, action: event.action, resourceType: event.resourceType, resourceId: short(event.resourceId.replace(/[^A-Za-z0-9._:-]/g, "_"), 160), outcome: event.outcome, correlationId: event.correlationId, metadata: auditMetadata(event.metadata, event.tenantId) });
    },
  };
}

/** The cleanup's history (register), newest first. Read only. */
export async function listArchiveCleanupRegister(repos: Pick<ArchiveCleanupRepositories, "archiveCollection">): Promise<readonly DeletionRegisterEntry[]> {
  const records = await repos.archiveCollection(ARCHIVE_CLEANUP_REGISTER).list(ARCHIVE_CLEANUP_OWNER_TENANT);
  return records.map((record) => record.payload as DeletionRegisterEntry).sort((a, b) => b.at.localeCompare(a.at));
}
