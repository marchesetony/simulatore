import { createTernaCapacitySourceReader, createTernaTideSourceReader, runTernaCapacityRefresh, runTernaDispatchingRefresh, type TernaCapacityRefreshSummary } from "../../../../app/lib/regulatory-refresh/terna";
import type { TernaFetcher } from "../../../../app/lib/foundation/terna-electricity-regulatory";
import type { TenantRecord } from "../../../../app/lib/persistence/types";
import { createServiceStore, memoryBackend, type RecordBackend, type ServiceStore } from "../store";
import type { FetchedDocument, OfficialFetch } from "../official-fetch";
import { conserveDocument, PLATFORM_TENANT } from "../documents";
import type { ServiceMode } from "../status";
import { TEST_AREA_SERVICE_IDENTITY } from "../identity";
import { TEST_AREA_TENANT_ID } from "../test-area";

/**
 * Tony (21/12/2026, «aggiornamenti Terna esclusivamente nel tenant_area-prova»): the existing Terna readers and refresh (TIDE and
 * capacity, kept separate), run by the existing service with a dedicated technical identity and a destination fixed here.
 * - terna-area-prova (prova a vuoto, obbligatoria): reads Terna and the archive of the Area di Prova, computes in a throw-away
 *   copy what a publication would add, and writes only the service's own lease and run report;
 * - terna-area-prova-pubblica: DISABLED by default (no authorization → refused before any read or write); with the
 *   authorization OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH it is still refused unless a dry run with outcome OK finished in the last TEST_AREA_TERNA_DRY_RUN_MAX_AGE_MS
 *   (counted from its start) and the plan computed now is identical to that dry run's plan; then publishes only new periods into tenant_area-prova.
 * The global switch OFFICIAL_DATA_SERVICE_MODE plays no part. Already approved values are never replaced: a plan that would
 * create a correction, bound an open-ended value or replace an approval is BLOCKED, and the store guard refuses at the write.
 */
export const TEST_AREA_TERNA_JOB = "terna-area-prova" as const;
export const TEST_AREA_TERNA_PUBLISH_JOB = "terna-area-prova-pubblica" as const;
export const TEST_AREA_TERNA_DRY_RUN_MAX_AGE_MS = 6 * 60 * 60_000;

/**
 * Tony (21/12/2026): the publication needs an explicit authorization, separate from the code release and from the global switch,
 * and the Terna values are not definitively verified until the original document (validity, applicability) has been checked.
 * The authorization therefore names, for each quarter, the SHA-256 of the original Terna documents that were verified: a value
 * read from any other document, or for any other quarter, cannot be published.
 */
export type TernaPublishAuthorization = readonly { readonly quarter: string; readonly sha256Prefix: string }[];
export function parseTernaPublishAuthorization(raw: string | undefined): TernaPublishAuthorization | "INVALID" | null {
  const text = (raw ?? "").trim();
  if (!text) return null;
  const entries = text.split(",").map((item) => item.trim()).filter(Boolean).map((item) => /^(\d{4}Q[1-4]):([0-9a-f]{12,64})$/.exec(item));
  if (!entries.length || entries.some((match) => match === null)) return "INVALID";
  return entries.map((match) => ({ quarter: match![1], sha256Prefix: match![2] }));
}
const quarterOf = (identifier: string) => /_(\d{4}Q[1-4])(?::|$)/.exec(identifier)?.[1] ?? null;
/** True when the value comes from a quarter and an original document named in the authorization. */
export const authorizedValue = (value: TernaTestAreaPlannedValue, authorization: TernaPublishAuthorization) =>
  authorization.some((entry) => entry.quarter === quarterOf(value.identifier) && value.sha256.startsWith(entry.sha256Prefix));

/** Collections of the Area di Prova that the publication may write (only tenant_area-prova). */
const AREA_COLLECTIONS = new Set(["regulatory-values", "regulatory-approval-domains", "audit-events"]);
/** The service's own records (only tenant_piattaforma). */
const SERVICE_COLLECTIONS = new Set(["official-service-documents", "official-service-runs", "official-service-locks"]);
const DRY_RUN_SERVICE_WRITES = new Set(["official-service-runs", "official-service-locks"]);

interface ApprovalState { readonly effectiveApprovals?: readonly { readonly targetRecordId: string; readonly targetRecordChecksum: string; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly decisionEventId: string }[] }
const entryKey = (entry: NonNullable<ApprovalState["effectiveApprovals"]>[number]) => `${entry.targetRecordId}|${entry.targetRecordChecksum}|${entry.effectiveFrom}|${entry.effectiveTo}|${entry.decisionEventId}`;

/**
 * The store guard of the Terna jobs of the Area di Prova. Reads: the Area di Prova's regulatory archive, the list of companies and
 * the service's own records. Writes (publication only): a NEW regulatory value of the Area di Prova (an existing record is never
 * rewritten), an approval domain of the Area di Prova that keeps every approval it already had, unchanged (approvals can only be
 * added), its audit events, and the service's own documents. Anything else is refused before it reaches the database.
 */
export function testAreaTernaBackend(base: RecordBackend, mode: ServiceMode): RecordBackend {
  const readable = (collection: string, tenantId: string) =>
    (AREA_COLLECTIONS.has(collection) && tenantId === TEST_AREA_TENANT_ID) || ((SERVICE_COLLECTIONS.has(collection) || collection === "companies") && tenantId === PLATFORM_TENANT);
  const refuseRead = (collection: string, tenantId: string) => { if (!readable(collection, tenantId)) throw new Error(`TEST_AREA_READ_FORBIDDEN:${collection}:${tenantId}`); };
  return {
    async get(collection, tenantId, recordId) { refuseRead(collection, tenantId); return base.get(collection, tenantId, recordId); },
    async list(collection, tenantId) { refuseRead(collection, tenantId); return base.list(collection, tenantId); },
    async write(collection, input, appendOnly) {
      const forbidden = () => new Error(`TEST_AREA_WRITE_FORBIDDEN:${collection}:${input.tenantId}`);
      if (SERVICE_COLLECTIONS.has(collection)) {
        if (input.tenantId !== PLATFORM_TENANT || (mode === "DRY_RUN" && !DRY_RUN_SERVICE_WRITES.has(collection))) throw forbidden();
        return base.write(collection, input, appendOnly);
      }
      if (mode !== "PUBLISH" || !AREA_COLLECTIONS.has(collection) || input.tenantId !== TEST_AREA_TENANT_ID) throw forbidden();
      const existing = await base.get(collection, input.tenantId, input.recordId);
      if (collection === "regulatory-values" && existing) throw new Error(`TEST_AREA_APPROVED_DATA_IMMUTABLE:${input.recordId}`);
      if (collection === "regulatory-approval-domains" && existing) {
        const after = new Set(((input.payload as ApprovalState).effectiveApprovals ?? []).map(entryKey));
        if (((existing.payload as ApprovalState).effectiveApprovals ?? []).some((entry) => !after.has(entryKey(entry)))) throw new Error(`TEST_AREA_APPROVED_DATA_IMMUTABLE:${input.recordId}`);
      }
      return base.write(collection, input, appendOnly);
    },
  };
}

/** Reads through to `base`, writes into memory only: the throw-away copy of the dry run, seeded with the real archive. */
export function overlayBackend(base: RecordBackend): RecordBackend & { readonly writes: readonly { collection: string; recordId: string; tenantId: string }[] } {
  const memory = memoryBackend();
  const key = (collection: string, tenantId: string, recordId: string) => `${collection}|${tenantId}|${recordId}`;
  const copied = new Set<string>();
  // The first write to a real record starts from its real version, so the version rules behave as on the database.
  const copy = async (collection: string, tenantId: string, recordId: string) => {
    const id = key(collection, tenantId, recordId);
    if (copied.has(id)) return;
    copied.add(id);
    if (memory.rows.has(id)) return;
    const real = await base.get(collection, tenantId, recordId);
    if (real) memory.rows.set(id, { ...structuredClone(real), collection });
  };
  return {
    writes: memory.writes,
    async get(collection, tenantId, recordId) { return memory.rows.has(key(collection, tenantId, recordId)) ? memory.get(collection, tenantId, recordId) : base.get(collection, tenantId, recordId); },
    async list(collection, tenantId) {
      const merged = new Map<string, TenantRecord<unknown>>();
      for (const record of await base.list(collection, tenantId)) merged.set(record.recordId, record);
      for (const record of await memory.list(collection, tenantId)) merged.set(record.recordId, record);
      return [...merged.values()].sort((a, b) => a.recordId.localeCompare(b.recordId));
    },
    async write(collection, input, appendOnly) { await copy(collection, input.tenantId, input.recordId); return memory.write(collection, input, appendOnly); },
  };
}

/** One value a publication would add (or added): what is compared between the dry run and the publication. */
export interface TernaTestAreaPlannedValue {
  readonly identifier: string; readonly component: string; readonly customerScope: string; readonly variant: string | null;
  readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly value: number; readonly unit: string;
  readonly publicationDate: string; readonly source: string; readonly sha256: string;
}
export interface TernaTestAreaPlan {
  readonly tenant: string;
  readonly values: readonly TernaTestAreaPlannedValue[];
  readonly unchanged: number;
  /** Reasons the plan cannot be published (would touch approved data, or a source error on a quarter that must be read). */
  readonly blocked: readonly string[];
  readonly capacity: TernaCapacityRefreshSummary["quarters"];
  readonly tide: TernaCapacityRefreshSummary["quarters"];
}
export interface TernaTestAreaResult {
  readonly tenant: string;
  readonly plan: TernaTestAreaPlan;
  readonly published: readonly TernaTestAreaPlannedValue[];
  readonly dryRunId: string | null;
  readonly conserved: number;
  readonly result: "DRY_RUN_READY" | "NOTHING_TO_PUBLISH" | "PUBLISHED" | "BLOCKED";
  readonly errors: readonly string[];
}

const text = (value: unknown) => typeof value === "string" ? value : "";
const planned = (payload: Record<string, unknown>): TernaTestAreaPlannedValue => ({
  identifier: text(payload.officialIdentifier), component: text(payload.componentCode), customerScope: text(payload.customerScope), variant: text(payload.regulatoryVariant) || null,
  effectiveFrom: text(payload.effectiveFrom), effectiveTo: text(payload.effectiveTo) || null, value: Number(payload.originalValue), unit: text(payload.originalUnit),
  publicationDate: text(payload.publicationDate), source: text(payload.sourceReference), sha256: text(payload.sourceSha256),
});
const sortKey = (value: TernaTestAreaPlannedValue) => `${value.component}|${value.customerScope}|${value.variant}|${value.effectiveFrom}`;
/** The canonical form of a plan: what must be identical between the mandatory dry run and the publication. */
// Field by field in a fixed order: a plan read back from the database (jsonb reorders keys) compares equal to the same plan.
export const canonicalPlan = (values: readonly TernaTestAreaPlannedValue[]) => JSON.stringify([...values].sort((a, b) => sortKey(a).localeCompare(sortKey(b)))
  .map((value) => [value.identifier, value.component, value.customerScope, value.variant, value.effectiveFrom, value.effectiveTo, value.value, value.unit, value.publicationDate, value.source, value.sha256]));

async function refresh(store: ServiceStore, fetcher: TernaFetcher, now: string, runId: string) {
  const repositories = {
    regulatoryValues: store.writable("regulatory-values"), approvalDomains: store.writable("regulatory-approval-domains"), auditEvents: store.writable("audit-events"),
    // Not used by the Terna refresh: any use is refused by the guard (regulatory-refresh-* are not collections of this job).
    regulatoryRefreshState: store.writable("regulatory-refresh-state"), regulatoryRefreshRuns: store.writable("regulatory-refresh-runs"),
  };
  const principal = { principalId: TEST_AREA_SERVICE_IDENTITY.principalId, role: TEST_AREA_SERVICE_IDENTITY.role };
  const deps = { tenantId: TEST_AREA_TENANT_ID, repositories: repositories as never, now, trigger: "MANUAL" as const, principal };
  // TIDE and capacity stay two separate refreshes, domains and records (Tony 21/12/2026, punto 10).
  const capacity = await runTernaCapacityRefresh({ ...deps, runId: `${runId}-cm`, sourceReader: createTernaCapacitySourceReader({ fetcher }) as never });
  const tide = await runTernaDispatchingRefresh({ ...deps, runId: `${runId}-tide`, tideSourceReader: createTernaTideSourceReader({ fetcher }) });
  return { capacity, tide };
}

/** The plan: the refresh run against a throw-away copy seeded with the real archive of the Area di Prova. Nothing real is written. */
export async function planTestAreaTerna(input: { readonly backend: RecordBackend; readonly fetcher: TernaFetcher; readonly now: string; readonly runId: string }): Promise<TernaTestAreaPlan> {
  const overlay = overlayBackend(input.backend);
  const { capacity, tide } = await refresh(createServiceStore(overlay), input.fetcher, input.now, `${input.runId}-plan`);
  const blocked: string[] = [];
  const values: TernaTestAreaPlannedValue[] = [];
  for (const write of overlay.writes) {
    if (write.tenantId !== TEST_AREA_TENANT_ID) { blocked.push(`TEST_AREA_FOREIGN_TENANT:${write.collection}:${write.tenantId}`); continue; }
    if (write.collection !== "regulatory-values") continue;
    const record = await overlay.get("regulatory-values", write.tenantId, write.recordId);
    const payload = (record?.payload ?? {}) as Record<string, unknown>;
    if (await input.backend.get("regulatory-values", write.tenantId, write.recordId)) blocked.push(`TEST_AREA_WOULD_REWRITE:${write.recordId}`);
    if (/:(correction|carry-forward)-/.test(text(payload.officialIdentifier))) blocked.push(`TEST_AREA_WOULD_REPLACE_APPROVED:${text(payload.officialIdentifier)}`);
    values.push(planned(payload));
  }
  for (const [name, summary] of [["CAPACITY", capacity], ["TIDE", tide]] as const) {
    if (summary.replacedCount > 0) blocked.push(`TEST_AREA_WOULD_REPLACE_APPROVED:${name}:${summary.replacedCount}`);
    blocked.push(...summary.errors.map((error) => `TERNA_${name}:${error}`));
  }
  return { tenant: TEST_AREA_TENANT_ID, values, unchanged: capacity.unchangedCount + tide.unchangedCount, blocked, capacity: capacity.quarters, tide: tide.quarters };
}

interface StoredRun { readonly job?: string; readonly mode?: string; readonly outcome?: string; readonly runId?: string; readonly startedAt?: string; readonly summary?: { readonly plan?: { readonly values?: readonly TernaTestAreaPlannedValue[]; readonly blocked?: readonly string[] } } }

/** The latest dry run of the Area di Prova's Terna job, if it is recent, OK and not blocked. */
export async function latestUsableDryRun(store: ServiceStore, now: string): Promise<StoredRun | null> {
  const runs = (await store.writable<StoredRun>("official-service-runs").list(PLATFORM_TENANT)).map((record) => record.payload)
    .filter((run) => run.job === TEST_AREA_TERNA_JOB && run.mode === "DRY_RUN" && typeof run.startedAt === "string")
    .sort((a, b) => Date.parse(b.startedAt!) - Date.parse(a.startedAt!));
  const latest = runs[0];
  if (!latest) return null;
  const age = Date.parse(now) - Date.parse(latest.startedAt!);
  if (latest.outcome !== "OK" || !(age >= 0 && age <= TEST_AREA_TERNA_DRY_RUN_MAX_AGE_MS) || (latest.summary?.plan?.blocked ?? []).length > 0 || !Array.isArray(latest.summary?.plan?.values)) return null;
  return latest;
}

export async function runTestAreaTerna(input: { readonly store: ServiceStore; readonly backend: RecordBackend; readonly fetcher: OfficialFetch; readonly recorded: readonly FetchedDocument[]; readonly now: string; readonly mode: ServiceMode; readonly runId: string; readonly authorization?: TernaPublishAuthorization | null }): Promise<TernaTestAreaResult> {
  const fetcher = input.fetcher as unknown as TernaFetcher;
  // The Area di Prova must be a registered company (its kind PROVA is checked by the Control Room, as for the PUN job).
  const registered = await input.store.readOnly<{ readonly tenantId?: string }>("companies").list(PLATFORM_TENANT);
  if (!registered.some((company) => company.payload.tenantId === TEST_AREA_TENANT_ID)) throw new Error("TEST_AREA_NOT_READY");
  const base = { tenant: TEST_AREA_TENANT_ID, published: [] as TernaTestAreaPlannedValue[], conserved: 0 };
  if (input.mode === "DRY_RUN") {
    const plan = await planTestAreaTerna({ backend: input.backend, fetcher, now: input.now, runId: input.runId });
    return { ...base, plan, dryRunId: input.runId, result: plan.blocked.length ? "BLOCKED" : plan.values.length ? "DRY_RUN_READY" : "NOTHING_TO_PUBLISH", errors: plan.blocked };
  }
  // Publication: only with its own authorization (the handler refuses earlier; checked again here), then the mandatory dry run
  // first, then the same plan computed again now.
  if (!input.authorization || !input.authorization.length) throw new Error("TEST_AREA_TERNA_PUBLISH_NOT_AUTHORIZED");
  const dryRun = await latestUsableDryRun(input.store, input.now);
  const plan = await planTestAreaTerna({ backend: input.backend, fetcher, now: input.now, runId: input.runId });
  if (plan.blocked.length) return { ...base, plan, dryRunId: dryRun?.runId ?? null, result: "BLOCKED", errors: plan.blocked };
  if (!plan.values.length) return { ...base, plan, dryRunId: dryRun?.runId ?? null, result: "NOTHING_TO_PUBLISH", errors: [] };
  if (!dryRun) return { ...base, plan, dryRunId: null, result: "BLOCKED", errors: ["TEST_AREA_DRY_RUN_REQUIRED"] };
  if (canonicalPlan(dryRun.summary!.plan!.values!) !== canonicalPlan(plan.values)) return { ...base, plan, dryRunId: dryRun.runId ?? null, result: "BLOCKED", errors: ["TEST_AREA_PLAN_CHANGED_SINCE_DRY_RUN"] };
  const unauthorized = plan.values.filter((value) => !authorizedValue(value, input.authorization!));
  if (unauthorized.length) return { ...base, plan, dryRunId: dryRun.runId ?? null, result: "BLOCKED", errors: unauthorized.map((value) => `TEST_AREA_TERNA_NOT_AUTHORIZED:${value.identifier}:${value.customerScope}:${value.sha256.slice(0, 12)}`) };
  const summaries = await refresh(input.store, fetcher, input.now, input.runId);
  const errors = [...summaries.capacity.errors.map((error) => `TERNA_CAPACITY:${error}`), ...summaries.tide.errors.map((error) => `TERNA_TIDE:${error}`)];
  // Check after writing: every planned value is now in the archive of the Area di Prova, approved, with the same value and SHA.
  const stored = (await input.store.writable<Record<string, unknown>>("regulatory-values").list(TEST_AREA_TENANT_ID)).map((record) => planned(record.payload));
  const published = plan.values.filter((value) => stored.some((candidate) => canonicalPlan([candidate]) === canonicalPlan([value])));
  if (published.length !== plan.values.length) errors.push(`TEST_AREA_PUBLISHED_MISMATCH:${published.length}/${plan.values.length}`);
  // The Terna documents read, conserved with their SHA-256 in the service's own documents (as the regulatory job does).
  let conserved = 0;
  const seen = new Set<string>();
  for (const document of input.recorded) {
    if (seen.has(document.sha256) || /text\/html/i.test(document.contentType) || !/(^|\.)terna\.it$/i.test(new URL(document.url).hostname)) continue;
    seen.add(document.sha256);
    if (!plan.values.some((value) => value.sha256 === document.sha256)) continue;
    const { reused } = await conserveDocument(input.store, { document, kind: "TERNA_SOURCE", source: "TERNA", period: input.now.slice(0, 10), checks: [{ code: "OFFICIAL_HOST", ok: true, detail: `scaricato da ${new URL(document.url).hostname}` }, { code: "TEST_AREA_ONLY", ok: true, detail: TEST_AREA_TENANT_ID }] });
    if (!reused) conserved += 1;
  }
  return { ...base, plan, published, dryRunId: dryRun.runId ?? null, conserved, result: errors.length ? "BLOCKED" : "PUBLISHED", errors };
}
