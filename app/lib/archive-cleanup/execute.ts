// Tony (13/12/2026, bonifica archivi, piano esecutivo definitivo dei 46 record): what a future, separately authorised cleanup
// run will do. Nothing calls it today: it is not routed, not scheduled and needs the approved plan, an explicit confirmation
// and the reference of Tony's authorisation.
// - Before starting, the whole approved plan is checked again: any record whose state differs from the plan stops the run
//   before anything is touched.
// - Immediately before each operation the record is checked again (links, protection, approval in use, reason, version).
// - An expired approval is revoked first, through the existing approval service (audit written before the change), then the
//   record is checked again and must now be free.
// - Before each deletion a full copy goes into the append-only deletion register and an audit event is written; PDFs are
//   copied to quarantine. Without register or audit nothing is deleted.
// - Any inconsistency or error stops the run at once (nothing after it is done) and is registered.
// - Everything deleted can be restored for 30 days, revoked approvals included.
import { canonicalSha256, checkDeletion, type ArchiveCleanupManifest, type ArchiveCleanupPlan, type ArchiveCleanupSource, type CleanupRef, type DeletionCheck, type DeletionVerdict, type ReferenceHit, type SnapshotRecord } from "./plan";

export const ARCHIVE_CLEANUP_CONFIRMATION = "ESEGUI_BONIFICA_AUTORIZZATA" as const;
export const RECOVERY_DAYS = 30;

export interface RevokedApproval { readonly tenantId: string; readonly recordId: string; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly decisionEventId: string }

export interface DeletionRegisterEntry {
  readonly entryId: string;
  readonly kind: "DELETED" | "APPROVAL_REVOKED" | "NOT_COMPLETED" | "STOPPED" | "RESTORED";
  readonly ref: CleanupRef | null;
  readonly category: string;
  readonly reasons: readonly string[];
  readonly operator: string;
  readonly authorization: string;
  readonly planSha256: string;
  readonly at: string;
  readonly recoverableUntil: string;
  readonly copy: SnapshotRecord | null;
  readonly copySha256: string | null;
  readonly cascade: readonly { readonly hit: ReferenceHit; readonly copy: SnapshotRecord | null }[];
  readonly quarantinedObjects: readonly { readonly objectKey: string; readonly quarantineKey: string }[];
  readonly revokedApproval: RevokedApproval | null;
}

export interface CleanupAuditEvent { readonly action: "ARCHIVE_APPROVAL_REVOKED" | "ARCHIVE_RECORD_DELETED" | "ARCHIVE_CLEANUP_STOPPED" | "ARCHIVE_RECORD_RESTORED"; readonly tenantId: string; readonly resourceType: string; readonly resourceId: string; readonly outcome: "ALLOWED" | "DENIED"; readonly correlationId: string; readonly metadata: Readonly<Record<string, string>> }

export interface ArchiveCleanupTarget {
  readonly source: ArchiveCleanupSource;
  /** Optional: drops what the source keeps in memory, so the next check reads links again from the archive. */
  refresh?(): void;
  /** Full stored record (not the summary the planner reads). */
  read(ref: CleanupRef | ReferenceHit): Promise<SnapshotRecord | null>;
  remove(ref: CleanupRef | ReferenceHit, expectedVersion: number): Promise<void>;
  restore(ref: CleanupRef | ReferenceHit, copy: SnapshotRecord): Promise<void>;
  /** Copies a stored PDF to quarantine (kept 30 days) before its record is deleted; returns the quarantine key. A copy, so a
   * run that stops before the deletion leaves the original in place. */
  quarantine(objectKey: string): Promise<string>;
  /** Puts a quarantined PDF back at its original key. */
  unquarantine(quarantineKey: string, objectKey: string): Promise<void>;
  /** Revokes the approval of an expired regulatory value through the approval service (ADMIN, audit first). */
  revokeApproval(tenantId: string, recordId: string, evidence: string): Promise<RevokedApproval>;
  /** Approves the value again (restoration within 30 days), through the approval service. */
  reapprove(tenantId: string, recordId: string, evidence: string): Promise<void>;
  appendRegister(entry: DeletionRegisterEntry): Promise<void>;
  readRegister(entryId: string): Promise<DeletionRegisterEntry | null>;
  listRegister(): Promise<readonly DeletionRegisterEntry[]>;
  audit(event: CleanupAuditEvent): Promise<void>;
}

export interface ExecutionOptions {
  readonly now: string; readonly operator: string; readonly authorization: string; readonly confirmation: string;
  /** At most this many records in one call (a request has a time limit); the next call resumes from the register. */
  readonly maxRecords?: number;
}
export interface ExecutionResult {
  readonly completed: boolean;
  readonly deleted: readonly CleanupRef[];
  readonly revoked: readonly CleanupRef[];
  readonly stoppedAt: { readonly ref: CleanupRef | null; readonly reasons: readonly string[] } | null;
  /** Records of the plan still to do (0 when the plan is complete). */
  readonly remaining: number;
}

const EXECUTABLE: readonly DeletionVerdict[] = ["ELIMINABILE", "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA"];
const keyOf = (ref: CleanupRef) => `${ref.collection}|${ref.tenantId}|${ref.recordId}`;
const objectKeys = (payload: Record<string, unknown>): string[] => {
  const keys = new Set<string>();
  const visit = (node: unknown) => { if (!node || typeof node !== "object") return; for (const [name, value] of Object.entries(node as Record<string, unknown>)) { if ((name === "objectKey" || name === "storageKey") && typeof value === "string" && value) keys.add(value); else visit(value); } };
  visit(payload);
  return [...keys];
};

class StopRun extends Error {
  readonly ref: CleanupRef | null;
  readonly reasons: readonly string[];
  constructor(ref: CleanupRef | null, reasons: readonly string[]) { super("ARCHIVE_CLEANUP_STOPPED"); this.ref = ref; this.reasons = reasons; }
}

export async function executeArchiveCleanup(target: ArchiveCleanupTarget, manifest: ArchiveCleanupManifest, plan: ArchiveCleanupPlan, options: ExecutionOptions): Promise<ExecutionResult> {
  if (options.confirmation !== ARCHIVE_CLEANUP_CONFIRMATION) throw new Error("ARCHIVE_CLEANUP_NOT_CONFIRMED");
  if (!options.authorization.trim() || !options.operator.trim()) throw new Error("ARCHIVE_CLEANUP_AUTHORIZATION_REQUIRED");
  if (plan.manifestSha256 !== canonicalSha256(manifest)) throw new Error("ARCHIVE_CLEANUP_PLAN_MANIFEST_MISMATCH");
  const { planSha256: claimed, ...body } = plan;
  if (canonicalSha256(body) !== claimed) throw new Error("ARCHIVE_CLEANUP_PLAN_ALTERED");
  const planned = new Map(plan.deletions.map((check) => [keyOf(check.ref), check]));
  const protectedKeys = new Map(manifest.protected.map((entry) => [keyOf(entry.ref), entry.reason]));
  const listed = new Set(manifest.deletions.map((entry) => keyOf(entry.ref)));
  const recoverableUntil = new Date(Date.parse(options.now) + RECOVERY_DAYS * 86_400_000).toISOString();
  const correlationId = `cleanup_${claimed.slice(0, 24)}`;
  const deleted: CleanupRef[] = []; const revoked: CleanupRef[] = [];
  const base = { operator: options.operator, authorization: options.authorization, planSha256: claimed, at: options.now, recoverableUntil };
  // Resuming: what earlier calls of the same approved list already did, from the register (restored records count again).
  const history = await target.listRegister();
  const lastKind = new Map<string, string>();
  for (const item of [...history].sort((a, b) => a.at.localeCompare(b.at))) if (item.ref && ["DELETED", "APPROVAL_REVOKED", "RESTORED"].includes(item.kind)) {
    const id = keyOf(item.ref); const previous = lastKind.get(id);
    lastKind.set(id, item.kind === "APPROVAL_REVOKED" && previous === "DELETED" ? previous : item.kind);
  }
  const alreadyDeleted = new Set([...lastKind].filter(([, kind]) => kind === "DELETED").map(([id]) => id));
  const alreadyRevoked = new Set([...lastKind].filter(([, kind]) => kind === "APPROVAL_REVOKED").map(([id]) => id));
  const limit = options.maxRecords ?? Number.POSITIVE_INFINITY;

  /** The record must be in the state the approved plan says: same verdict, same version. */
  const expect = (fresh: DeletionCheck, allowed: readonly DeletionVerdict[]) => {
    const approved = planned.get(keyOf(fresh.ref));
    const problems: string[] = [];
    if (!approved) problems.push("record non presente nel piano approvato");
    else {
      if (!EXECUTABLE.includes(approved.verdict)) problems.push(`nel piano approvato l'esito era ${approved.verdict}`);
      if (fresh.expectedVersion !== approved.expectedVersion) problems.push(`versione cambiata (${fresh.expectedVersion ?? "assente"} invece di ${approved.expectedVersion ?? "—"})`);
    }
    if (!allowed.includes(fresh.verdict)) problems.push(`esito attuale ${fresh.verdict}: ${fresh.reasons.join("; ")}`);
    if (problems.length) throw new StopRun(fresh.ref, problems);
  };

  try {
    // 1. Pre-flight: the whole plan again, before touching anything.
    target.refresh?.();
    for (const entry of manifest.deletions) {
      const id = keyOf(entry.ref);
      if (alreadyDeleted.has(id)) { if (await target.read(entry.ref)) throw new StopRun(entry.ref, ["risulta eliminato nel registro ma il record è presente"]); continue; }
      const fresh = await checkDeletion(target.source, entry, protectedKeys, listed, options.now);
      const approved = planned.get(id);
      const allowed: DeletionVerdict[] = approved ? [approved.verdict] : [];
      if (approved?.verdict === "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA" && alreadyRevoked.has(id)) allowed.push("ELIMINABILE");
      expect(fresh, allowed);
    }
    // 2. One record at a time, checked again immediately before each operation.
    let done = 0;
    for (const entry of manifest.deletions) {
      if (alreadyDeleted.has(keyOf(entry.ref))) continue;
      if (done >= limit) break;
      target.refresh?.();
      let fresh = await checkDeletion(target.source, entry, protectedKeys, listed, options.now);
      expect(fresh, EXECUTABLE);
      if (fresh.verdict === "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA") {
        const copy = await target.read(entry.ref);
        const approval = (await target.source.effectiveApprovals(entry.ref.tenantId)).get(entry.ref.recordId);
        if (!copy || !approval) throw new StopRun(entry.ref, ["approvazione o record non più presenti prima della revoca"]);
        await target.audit({ action: "ARCHIVE_APPROVAL_REVOKED", tenantId: entry.ref.tenantId, resourceType: "REGULATORY_VALUE", resourceId: entry.ref.recordId, outcome: "ALLOWED", correlationId, metadata: { planSha256: claimed, effectiveFrom: approval.effectiveFrom, effectiveTo: approval.effectiveTo ?? "", authorization: options.authorization } });
        const revocation = await target.revokeApproval(entry.ref.tenantId, entry.ref.recordId, `${options.authorization} | ${correlationId}`);
        await target.appendRegister({ entryId: `revoke_${canonicalSha256({ ref: entry.ref, at: options.now }).slice(0, 32)}`, kind: "APPROVAL_REVOKED", ref: entry.ref, category: entry.category, reasons: fresh.reasons, ...base, copy, copySha256: canonicalSha256(copy.payload), cascade: [], quarantinedObjects: [], revokedApproval: revocation });
        revoked.push(entry.ref);
        target.refresh?.();
        // After the revocation the record must be free.
        fresh = await checkDeletion(target.source, entry, protectedKeys, listed, options.now);
        if (fresh.verdict !== "ELIMINABILE") throw new StopRun(entry.ref, [`dopo la revoca l'esito è ${fresh.verdict}: ${fresh.reasons.join("; ")}`]);
      }
      const copy = await target.read(entry.ref);
      if (!copy || copy.version !== fresh.expectedVersion) throw new StopRun(entry.ref, ["il record è cambiato durante il controllo"]);
      const cascade = await Promise.all(fresh.cascade.map(async (hit) => ({ hit, copy: await target.read(hit) })));
      const quarantined: { objectKey: string; quarantineKey: string }[] = [];
      for (const objectKey of [...objectKeys(copy.payload), ...cascade.flatMap((item) => item.copy ? objectKeys(item.copy.payload) : [])].filter((value, index, all) => all.indexOf(value) === index)) quarantined.push({ objectKey, quarantineKey: await target.quarantine(objectKey) });
      const revocation = [...history, ...(revoked.some((ref) => keyOf(ref) === keyOf(entry.ref)) ? [await target.readRegister(`revoke_${canonicalSha256({ ref: entry.ref, at: options.now }).slice(0, 32)}`)] : [])].filter((item): item is DeletionRegisterEntry => Boolean(item && item.kind === "APPROVAL_REVOKED" && item.ref && keyOf(item.ref) === keyOf(entry.ref))).at(-1)?.revokedApproval ?? null;
      // Register and audit first: without them nothing is deleted.
      await target.appendRegister({ entryId: `deletion_${canonicalSha256({ ref: entry.ref, at: options.now, version: copy.version }).slice(0, 32)}`, kind: "DELETED", ref: entry.ref, category: entry.category, reasons: fresh.reasons, ...base, copy, copySha256: canonicalSha256(copy.payload), cascade, quarantinedObjects: quarantined, revokedApproval: revocation });
      await target.audit({ action: "ARCHIVE_RECORD_DELETED", tenantId: entry.ref.tenantId, resourceType: entry.ref.collection, resourceId: entry.ref.recordId, outcome: "ALLOWED", correlationId, metadata: { category: entry.category, planSha256: claimed, copySha256: canonicalSha256(copy.payload), recoverableUntil, authorization: options.authorization } });
      for (const item of cascade) if (item.copy) await target.remove(item.hit, item.copy.version);
      await target.remove(entry.ref, copy.version);
      deleted.push(entry.ref);
      done += 1;
    }
    const remaining = manifest.deletions.filter((entry) => !alreadyDeleted.has(keyOf(entry.ref)) && !deleted.some((ref) => keyOf(ref) === keyOf(entry.ref))).length;
    return { completed: remaining === 0, deleted, revoked, stoppedAt: null, remaining };
  } catch (error) {
    const stop = error instanceof StopRun ? error : new StopRun(null, [error instanceof Error ? error.message : String(error)]);
    await target.appendRegister({ entryId: `stop_${canonicalSha256({ at: options.now, plan: claimed }).slice(0, 32)}`, kind: "STOPPED", ref: stop.ref, category: "", reasons: stop.reasons, ...base, copy: null, copySha256: null, cascade: [], quarantinedObjects: [], revokedApproval: null }).catch(() => undefined);
    await target.audit({ action: "ARCHIVE_CLEANUP_STOPPED", tenantId: stop.ref?.tenantId ?? manifest.deletions[0]?.ref.tenantId ?? "tenant_piattaforma", resourceType: stop.ref?.collection ?? "ARCHIVE_CLEANUP", resourceId: stop.ref?.recordId ?? correlationId, outcome: "DENIED", correlationId, metadata: { reasons: stop.reasons.join("; ").slice(0, 500), deleted: String(deleted.length), revoked: String(revoked.length), planSha256: claimed } }).catch(() => undefined);
    const remaining = manifest.deletions.filter((entry) => !alreadyDeleted.has(keyOf(entry.ref)) && !deleted.some((ref) => keyOf(ref) === keyOf(entry.ref))).length;
    return { completed: false, deleted, revoked, stoppedAt: { ref: stop.ref, reasons: stop.reasons }, remaining };
  }
}

/** Within 30 days a deleted record (and what went with it) is put back as it was, its approval too; registered and audited. */
export async function restoreArchiveDeletion(target: ArchiveCleanupTarget, entryId: string, options: Omit<ExecutionOptions, "confirmation">): Promise<void> {
  const entry = await target.readRegister(entryId);
  if (!entry || entry.kind !== "DELETED" || !entry.copy || !entry.ref) throw new Error("ARCHIVE_CLEANUP_REGISTER_ENTRY_NOT_FOUND");
  if (Date.parse(options.now) > Date.parse(entry.recoverableUntil)) throw new Error("ARCHIVE_CLEANUP_RECOVERY_EXPIRED");
  if (canonicalSha256(entry.copy.payload) !== entry.copySha256) throw new Error("ARCHIVE_CLEANUP_REGISTER_COPY_ALTERED");
  if (await target.read(entry.ref)) throw new Error("ARCHIVE_CLEANUP_RECORD_ALREADY_PRESENT");
  await target.restore(entry.ref, entry.copy);
  for (const item of entry.cascade) if (item.copy && !(await target.read(item.hit))) await target.restore(item.hit, item.copy);
  for (const object of entry.quarantinedObjects) await target.unquarantine(object.quarantineKey, object.objectKey);
  if (entry.revokedApproval) await target.reapprove(entry.ref.tenantId, entry.ref.recordId, `ripristino ${entryId} | ${options.authorization}`);
  await target.appendRegister({ ...entry, entryId: `${entryId}_restored_${options.now.slice(0, 10)}`, kind: "RESTORED", operator: options.operator, authorization: options.authorization, at: options.now });
  await target.audit({ action: "ARCHIVE_RECORD_RESTORED", tenantId: entry.ref.tenantId, resourceType: entry.ref.collection, resourceId: entry.ref.recordId, outcome: "ALLOWED", correlationId: `restore_${entryId.slice(0, 40)}`, metadata: { registerEntry: entryId, reapproved: entry.revokedApproval ? "true" : "false", authorization: options.authorization } });
}
