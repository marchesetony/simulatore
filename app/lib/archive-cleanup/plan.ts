// Tony (13/12/2026, bonifica archivi, preparazione tecnica): the cleanup of the archives is prepared, checked and simulated
// without touching anything. A frozen manifest (the classification Tony approved) is checked again against the archive as it
// is at that moment: a record is deletable only if it still exists, is not protected, is not cited by proposals, snapshots,
// comparisons or other operational records, is not the approved value in use, and its reason (duplicate, expired, wrong,
// rejected) still holds. Official replacements are new versions next to the old ones (the cited versions are never altered);
// integrations add only official values already acquired and checked by the data service and still missing.
import { createHash } from "node:crypto";

export type CleanupCollection = "bills" | "official-documents" | "market-archives" | "regulatory-values" | "cte-archives";
export interface CleanupRef { readonly collection: CleanupCollection; readonly tenantId: string; readonly recordId: string }
export type DeletionCategory = "DUPLICATO" | "SCADUTO" | "ERRATO" | "RIFIUTATO" | "DERIVATO_NON_CONFORME";

export interface DeletionEntry { readonly ref: CleanupRef; readonly category: DeletionCategory; readonly keeper?: CleanupRef; readonly note?: string }
export interface ProtectedEntry { readonly ref: CleanupRef; readonly reason: string }
export interface PunReplacementEntry {
  readonly kind: "PUN_NEWSLETTER";
  readonly tenantId: string;
  readonly month: string;
  /** The version in use today (derived monthly value); it stays in the archive, approved and readable. */
  readonly current: { readonly archiveId: string; readonly version: string };
  readonly monthly: number;
  readonly newsletter: string;
  readonly documentSha256: string;
  readonly evidence: string;
}
export interface ApprovalCorrectionEntry {
  readonly kind: "APPROVED_CORRECTION";
  readonly tenantId: string;
  readonly wrong: string;
  readonly correct: string;
  readonly expectedValue: number;
}
export type ReplacementEntry = PunReplacementEntry | ApprovalCorrectionEntry;
export interface IntegrationEntry {
  readonly tenantId: string;
  readonly componentCode: string;
  readonly customerScope: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string;
  readonly normalizedValue: number;
  readonly normalizedUnit: string;
  readonly officialIdentifier: string;
  readonly sourceReference: string;
  readonly sourceSha256Prefix: string;
  readonly evidence: string;
}
export interface ArchiveCleanupManifest {
  readonly approvedBy: string;
  readonly approvedAt: string;
  readonly deletions: readonly DeletionEntry[];
  readonly protected: readonly ProtectedEntry[];
  readonly replacements: readonly ReplacementEntry[];
  readonly integrations: readonly IntegrationEntry[];
}

export interface SnapshotRecord { readonly version: number; readonly payload: Record<string, unknown> }
export interface ReferenceHit { readonly collection: string; readonly tenantId: string; readonly recordId: string }
/** What the planner reads: the archive as it is now (read only). */
export interface ArchiveCleanupSource {
  /** For bills the payload also carries `sha256`, the hash of the PDF taken from its document metadata. */
  get(ref: CleanupRef): Promise<SnapshotRecord | null>;
  /** Every record of the same company whose content names this record (any collection, the record itself excluded). */
  referencesTo(ref: CleanupRef): Promise<readonly ReferenceHit[]>;
  /** Regulatory values currently approved (approval domains), with the period of each approval. */
  effectiveApprovals(tenantId: string): Promise<ReadonlyMap<string, { readonly effectiveFrom: string; readonly effectiveTo: string | null }>>;
  /** Regulatory values of one company (to check that an integration is still missing). */
  regulatoryValues(tenantId: string): Promise<readonly Record<string, unknown>[]>;
}

export type DeletionVerdict = "ELIMINABILE" | "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA" | "MANTENERE" | "CONFLITTO" | "GIA_ASSENTE";
export interface DeletionCheck {
  readonly ref: CleanupRef;
  readonly category: DeletionCategory;
  readonly verdict: DeletionVerdict;
  readonly expectedVersion: number | null;
  readonly reasons: readonly string[];
  /** Records deleted together with this one (its own metadata and analyses), never records of others. */
  readonly cascade: readonly ReferenceHit[];
  /** History that stays (audit, service runs): it keeps naming the deleted record on purpose. */
  readonly history: number;
  readonly keeper?: CleanupRef;
}
export interface ReplacementCheck { readonly entry: ReplacementEntry; readonly verdict: "PREDISPOSTA" | "GIA_ATTIVA" | "BLOCCATA"; readonly target?: string; readonly reasons: readonly string[]; readonly citedOld: number }
export interface IntegrationCheck { readonly entry: IntegrationEntry; readonly verdict: "PREDISPOSTA" | "GIA_PRESENTE" | "BLOCCATA"; readonly reasons: readonly string[] }
export interface ArchiveCleanupPlan {
  readonly policy: "ARCHIVE_CLEANUP_V1";
  readonly mode: "DRY_RUN";
  readonly checkedAt: string;
  readonly manifestSha256: string;
  readonly deletions: readonly DeletionCheck[];
  readonly replacements: readonly ReplacementCheck[];
  readonly integrations: readonly IntegrationCheck[];
  readonly summary: Readonly<Record<string, number>>;
  readonly planSha256: string;
}

/** Collections whose records are the history of the platform: they name records on purpose and never block a deletion. */
export const HISTORY_COLLECTIONS: readonly string[] = ["audit-events", "official-service-runs", "official-service-audits", "regulatory-refresh-runs", "market-refresh-runs", "deletion-register"];
/** Records that belong to the deleted record itself and go with it (bill PDF metadata, bill analyses). */
const OWN_RECORDS: Readonly<Record<string, readonly string[]>> = { bills: ["document-metadata", "bill-analyses"], "official-documents": [], "market-archives": [], "regulatory-values": [], "cte-archives": [] };

const sortValue = (value: unknown): unknown => Array.isArray(value) ? value.map(sortValue) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value as object).sort().map((key) => [key, sortValue((value as Record<string, unknown>)[key])])) : value;
export const canonicalSha256 = (value: unknown): string => createHash("sha256").update(JSON.stringify(sortValue(value))).digest("hex");
const key = (ref: CleanupRef) => `${ref.collection}|${ref.tenantId}|${ref.recordId}`;
const text = (value: unknown): string | null => typeof value === "string" && value.trim() ? value.trim() : null;
const num = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;

/** Day after (date + months), ISO yyyy-mm-dd, calendar months clamped to the month end. */
export function addMonths(date: string, months: number): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}
const addDays = (date: string, days: number) => { const at = new Date(`${date.slice(0, 10)}T00:00:00Z`); at.setUTCDate(at.getUTCDate() + days); return at.toISOString().slice(0, 10); };

/** Plan v3 (D2): ARERA/Terna value expires (effectiveTo − 1 day) + 5 months; deletable from the day after + 4 months. */
export function regulatoryEligibleFrom(effectiveTo: string | null): string | null {
  return effectiveTo ? addDays(addMonths(addMonths(addDays(effectiveTo, -1), 5), 4), 1) : null;
}
/** Plan v3 (D1): bill operational expiry = period start + 5 months (quote window); deletable from the day after + 4 months. */
export function billEligibleFrom(periodStart: string | null): string | null {
  return periodStart ? addDays(addMonths(addMonths(periodStart, 5), 4), 1) : null;
}
/** The billing period read from the bill (current reading); null = «Periodo non determinabile». */
export function billPeriod(payload: Record<string, unknown>): { readonly from: string | null; readonly to: string | null } {
  const seen: unknown[] = [payload];
  while (seen.length) {
    const node = seen.pop();
    if (!node || typeof node !== "object") continue;
    const period = (node as Record<string, unknown>).billingPeriod as Record<string, unknown> | undefined;
    const value = period && typeof period === "object" ? period.value : undefined;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const from = text((value as Record<string, unknown>).from); const to = text((value as Record<string, unknown>).to);
      if (from || to) return { from, to };
    }
    for (const child of Object.values(node as Record<string, unknown>)) if (child && typeof child === "object") seen.push(child);
  }
  return { from: null, to: null };
}

const BLOCKING_LABEL: Readonly<Record<string, string>> = {
  proposals: "citato da proposte commerciali", "proposal-snapshots": "citato da snapshot di proposte", "proposal-presentations": "citato da presentazioni di proposte",
  comparisons: "citato da confronti", calculations: "citato da calcoli", "regulatory-approval-domains": "valore approvato in uso",
  "market-archives": "collegato ad altra versione dello stesso mese", "cte-records": "collegato a CTE", "official-publications": "documento pubblicato",
  "eligibility-overrides": "collegato a forzature CTE", exports: "collegato a esportazioni",
};

export async function checkDeletion(source: ArchiveCleanupSource, entry: DeletionEntry, protectedKeys: ReadonlyMap<string, string>, listed: ReadonlySet<string>, now: string): Promise<DeletionCheck> {
  const today = now.slice(0, 10);
  const base = { ref: entry.ref, category: entry.category, ...(entry.keeper ? { keeper: entry.keeper } : {}) };
  const record = await source.get(entry.ref);
  if (!record) return { ...base, verdict: "GIA_ASSENTE", expectedVersion: null, reasons: ["il record non esiste più: nulla da eliminare"], cascade: [], history: 0 };
  const reasons: string[] = []; let conflict = false; let keep = false; let revoke = false;
  const protectedReason = protectedKeys.get(key(entry.ref));
  if (protectedReason) { conflict = true; reasons.push(`protetto: ${protectedReason}`); }
  const hits = await source.referencesTo(entry.ref);
  const own = new Set(OWN_RECORDS[entry.ref.collection] ?? []);
  const cascade = hits.filter((hit) => own.has(hit.collection) && hit.tenantId === entry.ref.tenantId);
  const history = hits.filter((hit) => HISTORY_COLLECTIONS.includes(hit.collection)).length;
  const blocking = hits.filter((hit) => !own.has(hit.collection) && !HISTORY_COLLECTIONS.includes(hit.collection));
  const approvals = entry.ref.collection === "regulatory-values" ? await source.effectiveApprovals(entry.ref.tenantId) : new Map();
  const approval = approvals.get(entry.ref.recordId);
  for (const [collection, count] of Object.entries(blocking.reduce<Record<string, number>>((acc, hit) => ({ ...acc, [hit.collection]: (acc[hit.collection] ?? 0) + 1 }), {}))) {
    if (collection === "regulatory-approval-domains") continue; // judged below on the approval itself
    keep = true; reasons.push(`${BLOCKING_LABEL[collection] ?? `collegato a ${collection}`} (${count})`);
  }
  const payload = record.payload;
  switch (entry.ref.collection) {
    case "regulatory-values": {
      const eligible = regulatoryEligibleFrom(text(payload.effectiveTo));
      const expired = Boolean(eligible && eligible <= today);
      if (entry.category === "SCADUTO" && !expired) { conflict = true; reasons.push(`non ancora scaduto oltre 4 mesi (ammissibile dal ${eligible ?? "mai: validità aperta"})`); }
      if (entry.keeper) {
        const keeper = await source.get(entry.keeper);
        // A copy already deleted in this same run is fine only when both are expired beyond 4 months.
        if (!keeper) { if (expired && listed.has(key(entry.keeper))) reasons.push("copia scaduta già eliminata nella stessa bonifica"); else { conflict = true; reasons.push("la copia da conservare non esiste"); } }
        else if (num(keeper.payload.normalizedValue) !== num(payload.normalizedValue) || text(keeper.payload.componentCode) !== text(payload.componentCode) || text(keeper.payload.customerScope) !== text(payload.customerScope) || text(keeper.payload.effectiveFrom) !== text(payload.effectiveFrom) || text(keeper.payload.effectiveTo) !== text(payload.effectiveTo) || text(keeper.payload.normalizedUnit) !== text(payload.normalizedUnit)) { conflict = true; reasons.push("la copia da conservare non è identica (valore, componente, ambito, periodo o unità)"); }
        // Both copies may go only when the whole period is expired beyond 4 months; otherwise one copy must stay.
        if (listed.has(key(entry.keeper))) { if (expired) reasons.push("scaduto oltre 4 mesi come la sua copia"); else { conflict = true; reasons.push("anche la copia da conservare è in elenco"); } }
      }
      if (approval) {
        const expiredApproval = (() => { const until = regulatoryEligibleFrom(approval.effectiveTo); return Boolean(until && until <= today); })();
        if (expiredApproval) { revoke = true; reasons.push(`approvazione del periodo ${approval.effectiveFrom} → ${approval.effectiveTo} scaduta: va revocata prima, con audit`); }
        else { conflict = true; reasons.push(`è il valore approvato in uso (${approval.effectiveFrom} → ${approval.effectiveTo ?? "aperto"}): eliminarlo romperebbe i calcoli`); }
      }
      if (entry.category === "ERRATO" && approval) { conflict = true; reasons.push("il valore errato risulta ancora approvato"); }
      break;
    }
    case "bills": {
      const period = billPeriod(payload);
      if (!period.from) { conflict = true; reasons.push("«Periodo non determinabile»: escluso dalla cancellazione finché non è chiarito"); }
      if (entry.category === "SCADUTO") {
        const eligible = billEligibleFrom(period.from);
        if (!(eligible && eligible <= today)) { conflict = true; reasons.push(`scadenza operativa non superata di 4 mesi (ammissibile dal ${eligible ?? "—"})`); }
      }
      if (entry.category === "DUPLICATO") {
        const keeper = entry.keeper ? await source.get(entry.keeper) : null;
        const sha = text(payload.sha256);
        if (!keeper) { conflict = true; reasons.push("la copia da conservare non esiste"); }
        else if (!sha || sha !== text(keeper.payload.sha256)) { conflict = true; reasons.push("SHA-256 del PDF diverso dalla copia da conservare"); }
        if (entry.keeper && listed.has(key(entry.keeper))) { conflict = true; reasons.push("anche la copia da conservare è in elenco"); }
      }
      break;
    }
    case "official-documents": {
      if (entry.category === "RIFIUTATO" && text(payload.status) !== "REJECTED") { conflict = true; reasons.push(`stato ${text(payload.status) ?? "—"}, non RIFIUTATO`); }
      if (entry.keeper) {
        const keeper = await source.get(entry.keeper);
        if (!keeper || text(keeper.payload.status) !== "VALIDATED") { conflict = true; reasons.push("il documento validato da conservare non c'è"); }
      }
      break;
    }
    case "market-archives": {
      const status = text(payload.status);
      if (status !== "REJECTED" && !entry.keeper) { conflict = true; reasons.push(`versione ${status ?? "—"} senza una versione sostitutiva indicata`); }
      if (entry.keeper && !(await source.get(entry.keeper))) { conflict = true; reasons.push("la versione che resta in uso non esiste"); }
      break;
    }
    case "cte-archives":
      break;
  }
  const verdict: DeletionVerdict = conflict ? "CONFLITTO" : keep ? "MANTENERE" : revoke ? "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA" : "ELIMINABILE";
  return { ...base, verdict, expectedVersion: record.version, reasons: reasons.length ? reasons : ["nessun collegamento, motivo confermato"], cascade, history };
}

async function checkReplacement(source: ArchiveCleanupSource, entry: ReplacementEntry): Promise<ReplacementCheck> {
  if (entry.kind === "APPROVED_CORRECTION") {
    const approvals = await source.effectiveApprovals(entry.tenantId);
    const correct = await source.get({ collection: "regulatory-values", tenantId: entry.tenantId, recordId: entry.correct });
    const wrong = await source.get({ collection: "regulatory-values", tenantId: entry.tenantId, recordId: entry.wrong });
    const citedOld = wrong ? (await source.referencesTo({ collection: "regulatory-values", tenantId: entry.tenantId, recordId: entry.wrong })).filter((hit) => hit.collection === "proposals").length : 0;
    const reasons: string[] = [];
    if (!correct) reasons.push("il valore corretto non è in archivio");
    else if (num(correct.payload.normalizedValue) !== entry.expectedValue) reasons.push(`il valore corretto in archivio è ${String(correct.payload.normalizedValue)}, atteso ${entry.expectedValue}`);
    if (approvals.has(entry.wrong)) reasons.push("il valore errato è ancora quello approvato");
    if (reasons.length) return { entry, verdict: "BLOCCATA", reasons, citedOld };
    if (approvals.has(entry.correct)) return { entry, verdict: "GIA_ATTIVA", target: entry.correct, reasons: ["il valore corretto è già quello approvato e usato dai nuovi calcoli; il valore errato resta solo per le proposte che lo citano"], citedOld };
    return { entry, verdict: "PREDISPOSTA", target: entry.correct, reasons: ["approvazione da spostare sul valore corretto (sostituzione con audit)"], citedOld };
  }
  const current = await source.get({ collection: "market-archives", tenantId: entry.tenantId, recordId: entry.current.archiveId });
  const reasons: string[] = [];
  const citedOld = current ? (await source.referencesTo({ collection: "market-archives", tenantId: entry.tenantId, recordId: entry.current.archiveId })).filter((hit) => hit.collection === "proposals" || hit.collection === "comparisons").length : 0;
  if (!current) return { entry, verdict: "BLOCCATA", reasons: ["la versione in uso non esiste"], citedOld };
  const record = current.payload.record as Record<string, unknown> | undefined;
  const version = text(record?.version);
  if (text(current.payload.status) !== "APPROVED") reasons.push(`la versione in uso non è approvata (${text(current.payload.status) ?? "—"})`);
  if (version !== entry.current.version) reasons.push(`la versione in uso è cambiata (${version ?? "—"} invece di ${entry.current.version})`);
  const archived = num(record?.monthly);
  if (archived === null) reasons.push("mensile in archivio assente");
  else if (Math.abs(archived - entry.monthly) / entry.monthly > 0.03) reasons.push(`mensile in archivio ${archived} oltre il 3% dalla newsletter ${entry.monthly}`);
  if (!/^[a-f0-9]{12,64}$/i.test(entry.documentSha256)) reasons.push("SHA-256 della newsletter mancante");
  const next = Number.parseInt(version ?? "0", 10) + 1;
  const target = `gme-pun-${entry.month}-v${next}`;
  if (await source.get({ collection: "market-archives", tenantId: entry.tenantId, recordId: target })) reasons.push(`esiste già ${target}`);
  return reasons.length ? { entry, verdict: "BLOCCATA", reasons, citedOld } : { entry, verdict: "PREDISPOSTA", target, reasons: [`nuova versione ${target} da newsletter; ${entry.current.archiveId} resta approvata e leggibile per chi la cita`], citedOld };
}

async function checkIntegration(source: ArchiveCleanupSource, entry: IntegrationEntry): Promise<IntegrationCheck> {
  const reasons: string[] = [];
  if (!(entry.normalizedValue > 0)) reasons.push("valore non positivo");
  if (!/^[a-f0-9]{12,64}$/i.test(entry.sourceSha256Prefix)) reasons.push("SHA-256 del documento ufficiale mancante");
  if (!/^https:\/\/([a-z0-9-]+\.)*(terna\.it|arera\.it)\//i.test(entry.sourceReference)) reasons.push("fonte non ufficiale");
  if (reasons.length) return { entry, verdict: "BLOCCATA", reasons };
  const existing = (await source.regulatoryValues(entry.tenantId)).filter((value) => text(value.componentCode) === entry.componentCode && text(value.customerScope) === entry.customerScope && text(value.effectiveFrom) === entry.effectiveFrom && text(value.effectiveTo) === entry.effectiveTo);
  if (existing.some((value) => num(value.normalizedValue) === entry.normalizedValue)) return { entry, verdict: "GIA_PRESENTE", reasons: ["valore già in archivio"] };
  if (existing.length) return { entry, verdict: "BLOCCATA", reasons: [`in archivio c'è un valore diverso per lo stesso periodo (${existing.map((value) => String(value.normalizedValue)).join(", ")})`] };
  return { entry, verdict: "PREDISPOSTA", reasons: ["mancante: da pubblicare con la stessa lettura Terna del servizio, documento conservato con SHA-256"] };
}

/** The dry run: checks the manifest against the archive and says what would happen. It never writes. */
export async function planArchiveCleanup(source: ArchiveCleanupSource, manifest: ArchiveCleanupManifest, now: string): Promise<ArchiveCleanupPlan> {
  const protectedKeys = new Map(manifest.protected.map((entry) => [key(entry.ref), entry.reason]));
  const listed = new Set(manifest.deletions.map((entry) => key(entry.ref)));
  if (listed.size !== manifest.deletions.length) throw new Error("ARCHIVE_CLEANUP_MANIFEST_DUPLICATE_ENTRY");
  const deletions: DeletionCheck[] = [];
  for (const entry of manifest.deletions) deletions.push(await checkDeletion(source, entry, protectedKeys, listed, now));
  const replacements: ReplacementCheck[] = [];
  for (const entry of manifest.replacements) replacements.push(await checkReplacement(source, entry));
  const integrations: IntegrationCheck[] = [];
  for (const entry of manifest.integrations) integrations.push(await checkIntegration(source, entry));
  const count = <T>(list: readonly T[], pick: (item: T) => string, prefix: string) => list.reduce<Record<string, number>>((acc, item) => { const name = `${prefix}${pick(item)}`; acc[name] = (acc[name] ?? 0) + 1; return acc; }, {});
  const summary = { ...count(deletions, (item) => item.verdict, "eliminazioni:"), ...count(replacements, (item) => item.verdict, "sostituzioni:"), ...count(integrations, (item) => item.verdict, "integrazioni:") };
  const body = { policy: "ARCHIVE_CLEANUP_V1" as const, mode: "DRY_RUN" as const, checkedAt: now, manifestSha256: canonicalSha256(manifest), deletions, replacements, integrations, summary };
  return { ...body, planSha256: canonicalSha256(body) };
}
