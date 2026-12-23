import { isPlatformOwner } from "../../../lib/access/service";
import { requestPrincipal } from "../../../lib/auth/request";
import { runtimeRepositories } from "../../../lib/persistence/adapter";
import { canonicalSha256, planArchiveCleanup, type ArchiveCleanupPlan } from "../../../lib/archive-cleanup/plan";
import { ARCHIVE_CLEANUP_CONFIRMATION, RECOVERY_DAYS, executeArchiveCleanup, restoreArchiveDeletion, type DeletionRegisterEntry } from "../../../lib/archive-cleanup/execute";
import { APPROVED_ARCHIVE_CLEANUP_MANIFEST, APPROVED_DRY_RUN, APPROVED_MANIFEST_SHA256, ARCHIVE_CLEANUP_EXCLUSIONS } from "../../../lib/archive-cleanup/approved-manifest";
import { archiveCleanupExecutionEnabled, createArchiveCleanupSource, createArchiveCleanupTarget, listArchiveCleanupRegister } from "../../../lib/archive-cleanup/runtime";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * Control Room → «Bonifica archivi» (Tony, 13/12/2026). Solo il proprietario della piattaforma (ADMIN di tenant_piattaforma),
 * verificato qui sul server dalla sessione. Tre operazioni distinte:
 * - GET: elenco approvato dei 46 record (26 senza revoca, 20 dopo revoca), esclusioni, protetti e storico. Solo lettura.
 * - POST "dry-run" (Prova a vuoto): rilegge l'archivio e dice cosa succederebbe a ogni record. Non scrive nulla.
 * - POST "execute" / "restore" (Bonifica effettiva / ripristino entro 30 giorni): disponibili solo con l'interruttore
 *   ARCHIVE_CLEANUP_EXECUTION=enabled (spento per impostazione), la frase di conferma, il riferimento dell'autorizzazione e una
 *   prova a vuoto dell'elenco approvato fatta da meno di 30 minuti. Al massimo 5 record per richiesta, avviata a mano: nessuna
 *   operazione automatica o pianificata.
 */
const headers = { "cache-control": "no-store, private" };
const denied = () => Response.json({ error: { code: "AUTHORIZATION_DENIED", detail: "Riservato al proprietario della piattaforma." } }, { status: 403, headers });
const bad = (code: string, detail: string, status = 400) => Response.json({ error: { code, detail } }, { status, headers });
const PLAN_MAX_AGE_MS = 30 * 60_000;
const RECORDS_PER_REQUEST = 5;
const keyOf = (ref: { readonly collection: string; readonly tenantId: string; readonly recordId: string }) => `${ref.collection}|${ref.tenantId}|${ref.recordId}`;

async function owner(request: Request) {
  try { const principal = await requestPrincipal(request, "ADMIN"); return isPlatformOwner(principal) ? principal : null; } catch { return null; }
}

/** The approved list must still be the one Tony approved: a changed list is never shown as approved nor executed. */
const manifestIntact = () => canonicalSha256(APPROVED_ARCHIVE_CLEANUP_MANIFEST) === APPROVED_MANIFEST_SHA256;

/** History without the stored copies (they stay in the register for the restoration). */
const historyView = (entries: readonly DeletionRegisterEntry[]) => entries.slice(0, 300).map((entry) => ({
  entryId: entry.entryId, kind: entry.kind, ref: entry.ref, category: entry.category, reasons: entry.reasons, operator: entry.operator, authorization: entry.authorization,
  at: entry.at, recoverableUntil: entry.recoverableUntil, copySha256: entry.copySha256, cascade: entry.cascade.map((item) => item.hit), quarantinedObjects: entry.quarantinedObjects.length, revokedApproval: entry.revokedApproval,
}));

/** Records whose last register entry is a deletion (restored records count as present again). */
function deletedByRegister(entries: readonly DeletionRegisterEntry[]): ReadonlySet<string> {
  const last = new Map<string, string>();
  for (const entry of [...entries].sort((a, b) => a.at.localeCompare(b.at))) if (entry.ref && (entry.kind === "DELETED" || entry.kind === "RESTORED")) last.set(keyOf(entry.ref), entry.kind);
  return new Set([...last].filter(([, kind]) => kind === "DELETED").map(([key]) => key));
}

function approvedList() {
  const expected = new Map(APPROVED_DRY_RUN.records.map((record) => [record.key, record]));
  return APPROVED_ARCHIVE_CLEANUP_MANIFEST.deletions.map((entry) => {
    const approved = expected.get(keyOf(entry.ref));
    return { ref: entry.ref, category: entry.category, keeper: entry.keeper ?? null, note: entry.note ?? null, group: approved?.verdict === "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA" ? "CON_REVOCA" : "SENZA_REVOCA", approvedVersion: approved?.expectedVersion ?? null, approvedReasons: approved?.reasons ?? [] };
  });
}

export async function GET(request: Request) {
  if (!(await owner(request))) return denied();
  if (!manifestIntact()) return bad("ARCHIVE_CLEANUP_MANIFEST_ALTERED", "L'elenco approvato non corrisponde più alla sua impronta: bonifica bloccata.", 500);
  const repositories = runtimeRepositories();
  let history: ReturnType<typeof historyView> = []; let historyError: string | null = null;
  try { history = historyView(await listArchiveCleanupRegister(repositories)); } catch (error) { historyError = error instanceof Error ? error.message : "ARCHIVE_CLEANUP_HISTORY_UNAVAILABLE"; }
  return Response.json({
    manifest: { sha256: APPROVED_MANIFEST_SHA256, approvedBy: APPROVED_ARCHIVE_CLEANUP_MANIFEST.approvedBy, approvedAt: APPROVED_ARCHIVE_CLEANUP_MANIFEST.approvedAt, approvedDryRun: { checkedAt: APPROVED_DRY_RUN.checkedAt, planSha256: APPROVED_DRY_RUN.planSha256 } },
    records: approvedList(),
    protected: APPROVED_ARCHIVE_CLEANUP_MANIFEST.protected,
    exclusions: ARCHIVE_CLEANUP_EXCLUSIONS,
    execution: { enabled: archiveCleanupExecutionEnabled(), confirmation: ARCHIVE_CLEANUP_CONFIRMATION, recordsPerRequest: RECORDS_PER_REQUEST, recoveryDays: RECOVERY_DAYS, planMaxAgeMinutes: PLAN_MAX_AGE_MS / 60_000 },
    history, historyError,
  }, { headers });
}

type Body = { readonly action?: unknown; readonly plan?: unknown; readonly confirmation?: unknown; readonly authorization?: unknown; readonly entryId?: unknown };

export async function POST(request: Request) {
  const principal = await owner(request);
  if (!principal) return denied();
  if (!manifestIntact()) return bad("ARCHIVE_CLEANUP_MANIFEST_ALTERED", "L'elenco approvato non corrisponde più alla sua impronta: bonifica bloccata.", 500);
  const body = await request.json().catch(() => null) as Body | null;
  if (!body || typeof body.action !== "string") return bad("ARCHIVE_CLEANUP_ACTION_INVALID", "Operazione non riconosciuta.");
  const repositories = runtimeRepositories();
  const now = new Date().toISOString();

  if (body.action === "dry-run") {
    // Prova a vuoto: only reads.
    try {
      const plan = await planArchiveCleanup(createArchiveCleanupSource(repositories), APPROVED_ARCHIVE_CLEANUP_MANIFEST, now);
      const expected = new Map(APPROVED_DRY_RUN.records.map((record) => [record.key, record]));
      const comparison = plan.deletions.map((check) => { const approved = expected.get(keyOf(check.ref)); return { key: keyOf(check.ref), approvedVerdict: approved?.verdict ?? null, verdict: check.verdict, approvedVersion: approved?.expectedVersion ?? null, version: check.expectedVersion, same: Boolean(approved && approved.verdict === check.verdict && approved.expectedVersion === check.expectedVersion) }; });
      const conflicts = plan.deletions.filter((check) => check.verdict === "CONFLITTO" || check.verdict === "MANTENERE").length;
      // A record already absent is fine only when this cleanup deleted it (register); otherwise it is an anomaly and stops the run.
      const deleted = deletedByRegister(await listArchiveCleanupRegister(repositories));
      const anomalies = plan.deletions.filter((check) => check.verdict === "GIA_ASSENTE" && !deleted.has(keyOf(check.ref))).length;
      const pending = plan.deletions.filter((check) => check.verdict === "ELIMINABILE" || check.verdict === "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA").length;
      return Response.json({ plan, comparison, differences: comparison.filter((item) => !item.same).length, conflicts, anomalies, pending, executable: conflicts === 0 && anomalies === 0 && pending > 0 }, { headers });
    } catch (error) {
      return bad("ARCHIVE_CLEANUP_DRY_RUN_FAILED", `Prova a vuoto non riuscita: ${error instanceof Error ? error.message : "errore di lettura"}.`, 500);
    }
  }

  if (body.action !== "execute" && body.action !== "restore") return bad("ARCHIVE_CLEANUP_ACTION_INVALID", "Operazione non riconosciuta.");
  if (!archiveCleanupExecutionEnabled()) return bad("ARCHIVE_CLEANUP_EXECUTION_DISABLED", "Bonifica effettiva non attiva in questo ambiente: è disponibile solo la prova a vuoto.", 409);
  const authorization = typeof body.authorization === "string" ? body.authorization.trim().slice(0, 200) : "";
  if (authorization.length < 8) return bad("ARCHIVE_CLEANUP_AUTHORIZATION_REQUIRED", "Indica il riferimento dell'autorizzazione (data e testo dell'approvazione).");
  const target = createArchiveCleanupTarget(repositories, principal);

  if (body.action === "restore") {
    if (typeof body.entryId !== "string" || !/^[A-Za-z0-9_-]{1,120}$/.test(body.entryId)) return bad("ARCHIVE_CLEANUP_REGISTER_ENTRY_NOT_FOUND", "Voce del registro non valida.");
    try { await restoreArchiveDeletion(target, body.entryId, { now, operator: principal.userId, authorization }); }
    catch (error) { return bad(error instanceof Error ? error.message.split(":")[0] : "ARCHIVE_CLEANUP_RESTORE_FAILED", `Ripristino non eseguito: ${error instanceof Error ? error.message : "errore"}.`, 409); }
    return Response.json({ restored: body.entryId }, { headers });
  }

  if (body.confirmation !== ARCHIVE_CLEANUP_CONFIRMATION) return bad("ARCHIVE_CLEANUP_NOT_CONFIRMED", `Per la bonifica effettiva scrivi esattamente ${ARCHIVE_CLEANUP_CONFIRMATION}.`);
  const plan = body.plan as ArchiveCleanupPlan | undefined;
  if (!plan || typeof plan !== "object" || plan.manifestSha256 !== APPROVED_MANIFEST_SHA256) return bad("ARCHIVE_CLEANUP_PLAN_REQUIRED", "Serve una prova a vuoto dell'elenco approvato.");
  const age = Date.parse(now) - Date.parse(String(plan.checkedAt));
  if (!Number.isFinite(age) || age < 0 || age > PLAN_MAX_AGE_MS) return bad("ARCHIVE_CLEANUP_PLAN_STALE", "La prova a vuoto ha più di 30 minuti: ripetila prima della bonifica effettiva.");
  if (!Array.isArray(plan.deletions) || plan.deletions.some((check) => check.verdict === "CONFLITTO" || check.verdict === "MANTENERE")) return bad("ARCHIVE_CLEANUP_PLAN_HAS_CONFLICTS", "La prova a vuoto ha record in conflitto o da mantenere: bonifica effettiva bloccata.", 409);
  const alreadyDeleted = deletedByRegister(await listArchiveCleanupRegister(repositories));
  if (plan.deletions.some((check) => check.verdict === "GIA_ASSENTE" && !alreadyDeleted.has(keyOf(check.ref)))) return bad("ARCHIVE_CLEANUP_PLAN_HAS_ANOMALIES", "Alcuni record non sono più in archivio senza che questa bonifica li abbia eliminati: bonifica effettiva bloccata.", 409);
  try {
    const result = await executeArchiveCleanup(target, APPROVED_ARCHIVE_CLEANUP_MANIFEST, plan, { now, operator: principal.userId, authorization, confirmation: ARCHIVE_CLEANUP_CONFIRMATION, maxRecords: RECORDS_PER_REQUEST });
    return Response.json({ result }, { headers });
  } catch (error) {
    return bad(error instanceof Error ? error.message.split(":")[0] : "ARCHIVE_CLEANUP_FAILED", `Bonifica non avviata: ${error instanceof Error ? error.message : "errore"}.`, 409);
  }
}
