import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { officialDataTenants } from "../../../app/lib/automation/official-data-tenants";
import type { Company } from "../../../app/lib/access/types";
import { createServiceStore, dryRunBackend, memoryBackend, type DivertedWrite, type RecordBackend, type ServiceStore } from "./store";
import { postgresBackend, serviceDatabaseConfig, type ServiceDatabaseBackend, type ServiceDatabaseEnvironment } from "./database";
import { createOfficialFetch } from "./official-fetch";
import { gmeSourcePages, runGmeJob } from "./gme/job";
import { runPunAudit } from "./gme/audit";
import { runRegulatoryJob, type RegulatoryScope } from "./regulatory/job";
import { GME_CHECK_DAYS, nextDailyRun, nextMonthlyRun, nextRunOnDays, recordRun, withJobLease, type ServiceMode } from "./status";
import { SERVICE_IDENTITY } from "./identity";
import { PLATFORM_TENANT } from "./documents";
import { TEST_AREA_TENANT_ID } from "../../../app/lib/access/test-area";

/**
 * Entry point of the independent official data service (Tony 21/11/2026, opzione A). Called only by its own scheduled jobs with
 * the CRON_SECRET of its Vercel project; no user login, no session, no access to the commercial application.
 * - job=gme: PUN F1/F2/F3 and 300/05 parameter (no monthly PUN Index: source not configured, 17/12/2026) (days 1, 3, 5 and 10 of each month, Tony 17/12/2026);
 * - job=regulatory: ARERA and Terna (daily);
 * - job=audit-pun: read-only audit of the approved PUN months (weekly, and on demand).
 * OFFICIAL_DATA_SERVICE_MODE=publish is required to write; anything else is a dry run that downloads, checks and reports only.
 * Fase 1 (Tony 29/11/2026): a dry run writes nothing to the database, not even the lease or the run report: every write goes to
 * memory (store.ts, dryRunBackend) and the complete report is returned in the response only.
 */
export const SCHEDULE = {
  gme: { path: "/api/run?job=gme", cron: "20 5 1,3,5,10 * *", hour: 5, minute: 20 },
  regulatory: { path: "/api/run?job=regulatory", cron: "40 3 8 * *", hour: 3, minute: 40 },
  "audit-pun": { path: "/api/run?job=audit-pun", cron: "0 6 * * 1", hour: 6, minute: 0 },
} as const;
export type JobName = keyof typeof SCHEDULE | typeof TEST_AREA_PUN_JOB | typeof TEST_AREA_PUN_PUBLISH_JOB;
/**
 * Tony (15/12/2026, «PUN Index mensile solo nell'Area di Prova»): a manual job, never scheduled (it is not in SCHEDULE nor in
 * schedule.json, so no cron can call it). It publishes the documented PUN (PUN Index AND F1/F2/F3; PUN Index source not configured since 17/12/2026) only to the
 * tenant fixed here, tenant_area-prova, after checking on the server that it exists as a company of kind PROVA. The request
 * names no tenant: any parameter other than `job` is refused. Tony 17/12/2026: two separate commands.
 * - gme-area-prova («Prova a vuoto PUN») is ALWAYS a dry run, even with the switch on.
 * - gme-area-prova-pubblica («Pubblica PUN nell'Area di Prova») writes only with OFFICIAL_DATA_TEST_AREA_PUN=publish, outside
 *   Preview; with the switch off it is refused before any read or write.
 * Every write outside the Area di Prova's PUN archive and the service's own records is refused by the store guard below.
 */
export const TEST_AREA_PUN_JOB = "gme-area-prova" as const;
export const TEST_AREA_PUN_PUBLISH_JOB = "gme-area-prova-pubblica" as const;
/** Writes the Area di Prova job may make: its PUN archive, and the service's own documents, run report and lease (platform). */
export const TEST_AREA_PUN_WRITES: Readonly<Record<string, string>> = {
  "market-archives": TEST_AREA_TENANT_ID,
  "official-service-documents": PLATFORM_TENANT,
  "official-service-runs": PLATFORM_TENANT,
  "official-service-locks": PLATFORM_TENANT,
};
/** The store guard of the Area di Prova job: a write to any other collection or tenant is refused before it reaches the backend. */
export function testAreaPunBackend(base: RecordBackend): RecordBackend {
  return {
    get: (collection, tenantId, recordId) => base.get(collection, tenantId, recordId),
    list: (collection, tenantId) => base.list(collection, tenantId),
    async write(collection, input, appendOnly) {
      if (TEST_AREA_PUN_WRITES[collection] !== input.tenantId) throw new Error(`TEST_AREA_WRITE_FORBIDDEN:${collection}:${input.tenantId}`);
      return base.write(collection, input, appendOnly);
    },
  };
}
export const AUDIT_MONTHS = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"] as const;

export interface ServiceEnvironment extends ServiceDatabaseEnvironment {
  readonly CRON_SECRET?: string;
  readonly OFFICIAL_DATA_SERVICE_MODE?: string;
  readonly OFFICIAL_DATA_TENANT_IDS?: string;
  /** Tony 24/11/2026: "enabled" lets the GME job replace computed monthly values with documented versions; only with publish. */
  readonly OFFICIAL_DATA_REPLACE_DERIVED_PUN?: string;
  /**
   * Tony 24/11/2026: authorises only the replacement of computed monthly values, without the general publication: "all" or a
   * comma-separated list of months (2026-05,2026-06). Anything else is refused and nothing is replaced.
   */
  readonly OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY?: string;
  /** Tony 15/12/2026: "publish" lets the manual job gme-area-prova write the PUN of the Area di Prova only; anything else = dry run. */
  readonly OFFICIAL_DATA_TEST_AREA_PUN?: string;
  /** Set by Vercel on every deployment: production, preview or development. */
  readonly VERCEL_ENV?: string;
}
/** `backend` replaces the database in the tests; in a dry run it is wrapped like the database, so its write is never called. */
export interface HandlerDependencies { readonly backend?: RecordBackend; readonly fetchImpl?: typeof fetch; readonly now?: () => string; readonly sleep?: (ms: number) => Promise<void> }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const safeEqual = (left: string, right: string) => { const a = createHash("sha256").update(left).digest(); const b = createHash("sha256").update(right).digest(); return timingSafeEqual(a, b); };

export function authorized(request: Request, secret: string | undefined): boolean {
  if (!secret || secret.trim().length < 16) return false;
  const header = request.headers.get("authorization") ?? "";
  return safeEqual(header, `Bearer ${secret.trim()}`);
}

export function replaceMonthsOf(env: ServiceEnvironment): { readonly months: "ALL" | readonly string[] | null; readonly label: string } {
  const raw = (env.OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY ?? "").trim();
  if (!raw) return { months: null, label: "NOT_ENABLED" };
  if (raw === "all") return { months: "ALL", label: "ENABLED_REPLACEMENT_ONLY" };
  const months = raw.split(",").map((value) => value.trim()).filter(Boolean);
  if (!months.length || months.some((value) => !/^\d{4}-(0[1-9]|1[0-2])$/.test(value))) return { months: null, label: "INVALID_CONFIGURATION" };
  return { months, label: `ENABLED_REPLACEMENT_ONLY:${months.join(",")}` };
}

export function configuredTenants(env: ServiceEnvironment): readonly string[] {
  const values = (env.OFFICIAL_DATA_TENANT_IDS ?? "").split(",").map((value) => value.trim()).filter(Boolean);
  if (values.some((value) => !/^tenant_[a-z0-9-]+$/.test(value))) throw new Error("OFFICIAL_DATA_TENANTS_INVALID");
  return values;
}

/** Names of variables that would give a deployment access to a database. */
const DATABASE_VARIABLE = /^(?:SERVIZIO_DATI_DB_|SUPABASE_|NEXT_PUBLIC_SUPABASE_|POSTGRES_|PG[A-Z]|DATABASE_URL)/;

/**
 * Preview of the service (Tony 29/11/2026, proposal): a Vercel Preview deployment has no database at all, runs only dry runs and
 * never replaces anything. A Preview that holds database credentials, publish mode or a replacement switch is refused before any
 * download, so a wrong configuration is visible instead of silently ignored.
 */
export function previewConfigurationError(env: ServiceEnvironment): string | null {
  if (env.VERCEL_ENV !== "preview") return null;
  if (Object.entries(env as Record<string, unknown>).some(([name, value]) => DATABASE_VARIABLE.test(name) && typeof value === "string" && value.trim() !== "")) return "PREVIEW_DATABASE_CREDENTIALS_PRESENT";
  if ((env.OFFICIAL_DATA_SERVICE_MODE ?? "").trim().toLowerCase() === "publish") return "PREVIEW_PUBLISH_FORBIDDEN";
  if ((env.OFFICIAL_DATA_REPLACE_DERIVED_PUN ?? "").trim() || (env.OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY ?? "").trim()) return "PREVIEW_REPLACEMENT_FORBIDDEN";
  if ((env.OFFICIAL_DATA_TEST_AREA_PUN ?? "").trim()) return "PREVIEW_TEST_AREA_PUBLISH_FORBIDDEN";
  return null;
}

export async function handle(request: Request, env: ServiceEnvironment, dependencies: HandlerDependencies = {}): Promise<Response> {
  if (request.method !== "GET") return json(405, { error: "METHOD_NOT_ALLOWED" });
  if (!authorized(request, env.CRON_SECRET)) return json(401, { error: "CRON_UNAUTHORIZED" });
  const job = new URL(request.url).searchParams.get("job") as JobName | null;
  if (!job || !(job in SCHEDULE || job === TEST_AREA_PUN_JOB || job === TEST_AREA_PUN_PUBLISH_JOB)) return json(400, { error: "JOB_UNKNOWN" });
  const testArea = job === TEST_AREA_PUN_JOB || job === TEST_AREA_PUN_PUBLISH_JOB;
  // The destination is fixed on the server: a request that names a tenant, a month or anything else is refused.
  if (testArea && [...new URL(request.url).searchParams.keys()].some((key) => key !== "job")) return json(400, { error: "TEST_AREA_REQUEST_INVALID" });
  // Manual commands of the Control Room (Tony 23/11/2026) may run only ARERA or only Terna; the cron runs both.
  const scopeParam = new URL(request.url).searchParams.get("scope");
  if (scopeParam !== null && !(job === "regulatory" && (scopeParam === "arera" || scopeParam === "terna"))) return json(400, { error: "SCOPE_UNKNOWN" });
  const scope = scopeParam as RegulatoryScope;
  const previewError = previewConfigurationError(env);
  if (previewError) return json(500, { error: previewError });
  const preview = env.VERCEL_ENV === "preview";
  // The publication of the Area di Prova needs its switch: without it nothing is read or written, not even a run report.
  if (job === TEST_AREA_PUN_PUBLISH_JOB && (preview || env.OFFICIAL_DATA_TEST_AREA_PUN !== "publish")) return json(409, { job, error: "TEST_AREA_PUBLISH_SWITCH_OFF" });
  const mode: ServiceMode = preview || job === TEST_AREA_PUN_JOB ? "DRY_RUN" : job === TEST_AREA_PUN_PUBLISH_JOB ? "PUBLISH" : env.OFFICIAL_DATA_SERVICE_MODE === "publish" ? "PUBLISH" : "DRY_RUN";
  const now = (dependencies.now ?? (() => new Date().toISOString()))();
  // Fase B (Tony 21/11/2026): only the database role svc_dati_ufficiali, never a Supabase key.
  let store: ServiceStore;
  let database: ServiceDatabaseBackend | null = null;
  let dryRun: { readonly diverted: readonly DivertedWrite[] } | null = null;
  try {
    let real: RecordBackend;
    // Preview: no database or archive comparison; ARERA sources are verified directly from official documents.
    if (preview) real = dependencies.backend ?? memoryBackend();
    else if (dependencies.backend) real = dependencies.backend;
    else { database = postgresBackend(serviceDatabaseConfig(env)); real = database; }
    // The replacement of computed monthly values authorised on its own (Tony 24/11/2026, OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY,
    // job gme only) is an authorised run that writes, and stays as it is; every other run that is not publish writes nothing.
    const replacementOnly = !preview && job === "gme" && replaceMonthsOf(env).months !== null;
    if (testArea) real = testAreaPunBackend(real);
    if (mode === "DRY_RUN" && !replacementOnly) {
      // Only the read functions of the real backend reach the dry run; its write function is not passed on.
      const overlay = dryRunBackend({ get: (collection, tenantId, recordId) => real.get(collection, tenantId, recordId), list: (collection, tenantId) => real.list(collection, tenantId) });
      dryRun = overlay; store = createServiceStore(overlay);
    } else store = createServiceStore(real);
  } catch (error) { return json(500, { error: error instanceof Error ? error.message : "SERVICE_CONFIGURATION_INVALID" }); }
  try {
    const response = await runJob(job, mode, env, store, dependencies, now, scope, dryRun);
    if (!preview) return response;
    const body = await response.json() as Record<string, unknown>;
    return json(response.status, { ...body, environment: "PREVIEW", database: "NONE" });
  }
  finally { await database?.close().catch(() => undefined); }
}

/** What a dry run reports about persistence: nothing persisted, and the writes it would have made, kept in memory. */
const dryRunBlock = (dryRun: { readonly diverted: readonly DivertedWrite[] } | null) => dryRun ? { dryRun: { persisted: false, divertedWrites: dryRun.diverted.map((write) => ({ ...write })) } } : {};

async function runJob(job: JobName, mode: ServiceMode, env: ServiceEnvironment, store: ServiceStore, dependencies: HandlerDependencies, now: string, scope: RegulatoryScope = null, dryRun: { readonly diverted: readonly DivertedWrite[] } | null = null): Promise<Response> {
  const runId = `svc_${job}_${randomUUID()}`;
  const testArea = job === TEST_AREA_PUN_JOB || job === TEST_AREA_PUN_PUBLISH_JOB;
  const timing = SCHEDULE[testArea ? "gme" : job];
  // Tony 17/12/2026: GME checks on days 1, 3, 5 and 10 of each month (Europe/Rome); the other jobs keep their own calendar.
  const nextCheckAt = job === "regulatory" ? nextMonthlyRun(now, 8, timing.hour, timing.minute) : job === "gme" || testArea ? nextRunOnDays(now, GME_CHECK_DAYS, timing.hour, timing.minute) : nextDailyRun(now, timing.hour, timing.minute);
  const official = createOfficialFetch({ fetchImpl: dependencies.fetchImpl, now: () => (dependencies.now ?? (() => new Date().toISOString()))(), sleep: dependencies.sleep });
  try {
    const companies = { list: (tenantId: string) => store.readOnly<Company>("companies").list(tenantId) } as never;
    const clientTenants = await officialDataTenants(() => configuredTenants(env), companies);
    // The Area di Prova job shares the lease of the GME job: the two never run together.
    const lease = await withJobLease(store, testArea ? "gme" : job, runId, now, async () => {
      if (testArea) {
        // The service's database role cannot read company records (servizio_dati.leggi refuses "companies" with
        // SERVIZIO_COLLEZIONE_NEGATA): it sees only the identifiers of the registered companies (aziende_clienti()). The Area di
        // Prova must be one of them; its kind PROVA is checked by the Control Room before the call (official-data/run).
        const registered = await store.readOnly<Company>("companies").list(PLATFORM_TENANT);
        if (!registered.some((company) => company.payload.tenantId === TEST_AREA_TENANT_ID)) throw new Error("TEST_AREA_NOT_READY");
        const months = await runGmeJob({ store, fetcher: official.fetch, recorded: official.recorded, tenants: [TEST_AREA_TENANT_ID], now, mode, nextCheckAt, testAreaOnly: true });
        return { tenant: TEST_AREA_TENANT_ID, months, errors: months.flatMap((month) => month.errors.filter((error) => !/NOT_PUBLISHED_YET|PUN_INDEX_SOURCE_NOT_CONFIGURED/.test(error)).map((error) => `${month.month}:${error}`)) };
      }
      if (job === "gme") {
        const months = await runGmeJob({ store, fetcher: official.fetch, recorded: official.recorded, tenants: [PLATFORM_TENANT, ...clientTenants], now, mode, nextCheckAt, auditedMonths: AUDIT_MONTHS, replaceDerived: env.OFFICIAL_DATA_REPLACE_DERIVED_PUN === "enabled", replaceMonths: replaceMonthsOf(env).months });
        const sources = await gmeSourcePages(official.fetch, official.recorded);
        return { months, sources, replacement: mode === "PUBLISH" && env.OFFICIAL_DATA_REPLACE_DERIVED_PUN === "enabled" ? "ENABLED" : replaceMonthsOf(env).label, errors: [...(replaceMonthsOf(env).label === "INVALID_CONFIGURATION" ? ["REPLACEMENT_CONFIGURATION_INVALID"] : []), ...months.flatMap((month) => [...month.errors, ...(month.punop?.errors ?? [])].filter((error) => !/NOT_PUBLISHED_YET|PUN_INDEX_SOURCE_NOT_CONFIGURED/.test(error)).map((error) => `${month.month}:${error}`)), ...sources.filter((page) => !page.reachable).map((page) => `GME_SOURCE_PAGE_UNREACHABLE:${page.id}`)] };
      }
      if (job === "regulatory") {
        const result = await runRegulatoryJob({ store, fetcher: official.fetch, recorded: official.recorded, tenants: clientTenants, now, mode, nextCheckAt, runId, only: scope, compareArchive: env.VERCEL_ENV !== "preview" });
        return { ...result, errors: result.errors };
      }
      const audits = await runPunAudit({ store, fetcher: official.fetch, recorded: official.recorded, tenants: [PLATFORM_TENANT, ...clientTenants], months: AUDIT_MONTHS, now, mode });
      return { audits, errors: audits.flatMap((audit) => audit.errors.map((error) => `${audit.month}:${error}`)) };
    });
    if (!lease.acquired) return json(200, { job, mode, outcome: "ALREADY_RUNNING", ...dryRunBlock(dryRun) });
    const value = lease.value!;
    const outcome = value.errors.length === 0 ? "OK" : "PARTIAL";
    const summary = { ...value, downloads: official.recorded.map((doc) => ({ url: doc.url, sha256: doc.sha256, size: doc.size })), downloadFailures: official.failures };
    const finishedAt = new Date().toISOString();
    await recordRun(store, { runId, job, mode, startedAt: now, finishedAt, identity: SERVICE_IDENTITY.principalId, outcome, nextCheckAt, summary: JSON.parse(JSON.stringify({ ...summary, downloads: summary.downloads.slice(0, 200) })), errors: value.errors.slice(0, 100) }).catch(() => undefined);
    return json(200, { job, mode, identity: SERVICE_IDENTITY.principalId, outcome, nextCheckAt, ...summary, ...(dryRun ? { runId, startedAt: now, finishedAt } : {}), ...dryRunBlock(dryRun) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "SERVICE_JOB_FAILED";
    const finishedAt = new Date().toISOString();
    await recordRun(store, { runId, job, mode, startedAt: now, finishedAt, identity: SERVICE_IDENTITY.principalId, outcome: "FAILED", nextCheckAt, summary: {}, errors: [message] }).catch(() => undefined);
    return json(500, { job, mode, outcome: "FAILED", error: message, ...(dryRun ? { runId, startedAt: now, finishedAt, downloads: official.recorded.map((doc) => ({ url: doc.url, sha256: doc.sha256, size: doc.size })), downloadFailures: official.failures } : {}), ...dryRunBlock(dryRun) });
  }
}
