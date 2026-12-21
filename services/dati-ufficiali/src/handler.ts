import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { officialDataTenants } from "../../../app/lib/automation/official-data-tenants";
import type { Company } from "../../../app/lib/access/types";
import { createServiceStore, type ServiceStore } from "./store";
import { postgresBackend, serviceDatabaseConfig, testAreaDatabaseConfig, type ServiceDatabaseBackend, type ServiceDatabaseEnvironment } from "./database";
import { createOfficialFetch } from "./official-fetch";
import { gmeSourcePages, runGmeJob } from "./gme/job";
import { runPunAudit } from "./gme/audit";
import { runRegulatoryJob, type RegulatoryScope } from "./regulatory/job";
import { GME_CHECK_DAYS, nextDailyRun, nextRunOnDays, recordRun, withJobLease, type ServiceMode } from "./status";
import { SERVICE_IDENTITY, TEST_AREA_SERVICE_IDENTITY } from "./identity";
import { PLATFORM_TENANT } from "./documents";
import { TEST_AREA_TENANT_ID } from "./test-area";
import type { RecordBackend } from "./store";
import { parseTernaPublishAuthorization, runTestAreaTerna, testAreaTernaBackend, TEST_AREA_TERNA_JOB, TEST_AREA_TERNA_PUBLISH_JOB, type TernaPublishAuthorization } from "./regulatory/test-area-terna";
export { TEST_AREA_TERNA_JOB, TEST_AREA_TERNA_PUBLISH_JOB } from "./regulatory/test-area-terna";

/**
 * Entry point of the independent official data service (Tony 21/11/2026, opzione A). Called only by its own scheduled jobs with
 * the CRON_SECRET of its Vercel project; no user login, no session, no access to the commercial application.
 * - job=gme: PUN F1/F2/F3 and 300/05 parameter (no monthly PUN Index: source not configured, 17/12/2026) (days 1, 3, 5 and 10 of each month, Tony 17/12/2026);
 * - job=regulatory: ARERA and Terna (daily);
 * - job=audit-pun: read-only audit of the approved PUN months (weekly, and on demand).
 * OFFICIAL_DATA_SERVICE_MODE=publish is required to write; anything else is a dry run that downloads, checks and reports only.
 */
export const SCHEDULE = {
  gme: { path: "/api/run?job=gme", cron: "20 5 1,3,5,10 * *", hour: 5, minute: 20 },
  regulatory: { path: "/api/run?job=regulatory", cron: "40 3 * * *", hour: 3, minute: 40 },
  "audit-pun": { path: "/api/run?job=audit-pun", cron: "0 6 * * 1", hour: 6, minute: 0 },
  // Tony 21/12/2026: Terna TIDE and capacity only into tenant_area-prova, with no personal session and no global switch. The dry
  // run comes first every day. The publication is DISABLED by default: its call refuses before any read or write until the separate
  // authorization OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH names the quarter and the verified Terna documents; even then it needs a
  // recent OK dry run with an identical plan (regulatory/test-area-terna.ts).
  [TEST_AREA_TERNA_JOB]: { path: `/api/run?job=${TEST_AREA_TERNA_JOB}`, cron: "10 4 * * *", hour: 4, minute: 10 },
  [TEST_AREA_TERNA_PUBLISH_JOB]: { path: `/api/run?job=${TEST_AREA_TERNA_PUBLISH_JOB}`, cron: "30 4 * * *", hour: 4, minute: 30 },
} as const;
export type JobName = keyof typeof SCHEDULE | typeof TEST_AREA_PUN_JOB | typeof TEST_AREA_PUN_PUBLISH_JOB;
/**
 * Tony (15/12/2026, «PUN Index mensile solo nell'Area di Prova»): a manual job, never scheduled (it is not in SCHEDULE nor in
 * vercel.json crons, so no cron can call it). It publishes the documented PUN (PUN Index AND F1/F2/F3; PUN Index source not configured since 17/12/2026) only to the
 * tenant fixed here, tenant_area-prova, after checking on the server that it exists as a company of kind PROVA. The request
 * names no tenant: any parameter other than `job` is refused. Tony 17/12/2026: two separate commands.
 * - gme-area-prova («Prova a vuoto PUN») is ALWAYS a dry run, even with the switch on: it may write only the service's own
 *   lease and run report, never a PUN archive or a document.
 * - gme-area-prova-pubblica («Pubblica PUN nell'Area di Prova») writes only with OFFICIAL_DATA_TEST_AREA_PUN=publish; with the
 *   switch off it is refused before any read or write. Every write outside the Area di Prova's PUN archive and the service's
 *   own records is refused by the store guard below, whatever the code asks. OFFICIAL_DATA_SERVICE_MODE plays no part.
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
/** Writes the dry run of the Area di Prova may make: only the service's lease and run report (platform). */
export const TEST_AREA_PUN_DRY_RUN_WRITES: Readonly<Record<string, string>> = {
  "official-service-runs": PLATFORM_TENANT,
  "official-service-locks": PLATFORM_TENANT,
};
/** The store guard of the Area di Prova jobs: a write to any other collection or tenant is refused before it reaches the backend. */
export function testAreaPunBackend(base: RecordBackend, allowed: Readonly<Record<string, string>> = TEST_AREA_PUN_WRITES): RecordBackend {
  return {
    get: (collection, tenantId, recordId) => base.get(collection, tenantId, recordId),
    list: (collection, tenantId) => base.list(collection, tenantId),
    async write(collection, input, appendOnly) {
      if (allowed[collection] !== input.tenantId) throw new Error(`TEST_AREA_WRITE_FORBIDDEN:${collection}:${input.tenantId}`);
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
  /**
   * Tony 21/12/2026: the explicit authorization to publish Terna into the Area di Prova, separate from the code release and from
   * the global switch. Absent (default) = the publication job refuses before any read or write. Otherwise a comma-separated list
   * of quarter and SHA-256 (at least 12 hex) of the original Terna document that was verified, e.g. "2027Q1:360f7786e1d9,2027Q1:074be3135bcb":
   * only values of those quarters read from those documents can be published.
   */
  readonly OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH?: string;
}
export interface HandlerDependencies { readonly store?: ServiceStore; readonly backend?: RecordBackend; readonly fetchImpl?: typeof fetch; readonly now?: () => string; readonly sleep?: (ms: number) => Promise<void> }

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

export async function handle(request: Request, env: ServiceEnvironment, dependencies: HandlerDependencies = {}): Promise<Response> {
  if (request.method !== "GET") return json(405, { error: "METHOD_NOT_ALLOWED" });
  if (!authorized(request, env.CRON_SECRET)) return json(401, { error: "CRON_UNAUTHORIZED" });
  const job = new URL(request.url).searchParams.get("job") as JobName | null;
  if (!job || !(job in SCHEDULE || job === TEST_AREA_PUN_JOB || job === TEST_AREA_PUN_PUBLISH_JOB)) return json(400, { error: "JOB_UNKNOWN" });
  const testArea = job === TEST_AREA_PUN_JOB || job === TEST_AREA_PUN_PUBLISH_JOB;
  const testAreaTerna = job === TEST_AREA_TERNA_JOB || job === TEST_AREA_TERNA_PUBLISH_JOB;
  // The destination is fixed on the server: a request that names a tenant, a month or anything else is refused.
  if ((testArea || testAreaTerna) && [...new URL(request.url).searchParams.keys()].some((key) => key !== "job")) return json(400, { error: "TEST_AREA_REQUEST_INVALID" });
  // Manual commands of the Control Room (Tony 23/11/2026) may run only ARERA or only Terna; the cron runs both.
  const scopeParam = new URL(request.url).searchParams.get("scope");
  if (scopeParam !== null && !(job === "regulatory" && (scopeParam === "arera" || scopeParam === "terna"))) return json(400, { error: "SCOPE_UNKNOWN" });
  const scope = scopeParam as RegulatoryScope;
  // The publication of the Area di Prova needs its switch: without it nothing is read or written, not even a run report.
  if (job === TEST_AREA_PUN_PUBLISH_JOB && env.OFFICIAL_DATA_TEST_AREA_PUN !== "publish") return json(409, { job, error: "TEST_AREA_PUBLISH_SWITCH_OFF" });
  // The Terna publication of the Area di Prova is disabled by default: without its own authorization nothing is read or written.
  let ternaAuthorization: TernaPublishAuthorization | null = null;
  if (job === TEST_AREA_TERNA_PUBLISH_JOB) {
    const parsed = parseTernaPublishAuthorization(env.OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH);
    if (parsed === "INVALID") return json(409, { job, error: "TEST_AREA_TERNA_AUTHORIZATION_INVALID" });
    ternaAuthorization = parsed;
    if (ternaAuthorization === null) return json(409, { job, error: "TEST_AREA_TERNA_PUBLISH_NOT_AUTHORIZED" });
  }
  // The Terna jobs of the Area di Prova never read the global switch: the dry run is always a dry run, the publication is guarded.
  const mode: ServiceMode = job === TEST_AREA_PUN_PUBLISH_JOB || job === TEST_AREA_TERNA_PUBLISH_JOB ? "PUBLISH" : job === TEST_AREA_PUN_JOB || job === TEST_AREA_TERNA_JOB ? "DRY_RUN" : env.OFFICIAL_DATA_SERVICE_MODE === "publish" ? "PUBLISH" : "DRY_RUN";
  const now = (dependencies.now ?? (() => new Date().toISOString()))();
  // Fase B (Tony 21/11/2026): only the database role svc_dati_ufficiali, never a Supabase key.
  let store: ServiceStore;
  let database: ServiceDatabaseBackend | null = null;
  let guarded: RecordBackend | null = null;
  try {
    // The Area di Prova job always goes through the guarded backend: a ready-made store would bypass the guard.
    if ((testArea || testAreaTerna) && dependencies.store) throw new Error("TEST_AREA_STORE_UNGUARDED");
    if (dependencies.store) store = dependencies.store;
    else {
      let backend: RecordBackend;
      if (dependencies.backend) backend = dependencies.backend;
      // The Terna jobs of the Area di Prova use only their dedicated database role (servizio_area_prova), never svc_dati_ufficiali.
      else { database = postgresBackend(testAreaTerna ? testAreaDatabaseConfig(env) : serviceDatabaseConfig(env)); backend = database; }
      if (testAreaTerna) guarded = testAreaTernaBackend(backend, mode);
      store = createServiceStore(guarded ?? (testArea ? testAreaPunBackend(backend, job === TEST_AREA_PUN_JOB ? TEST_AREA_PUN_DRY_RUN_WRITES : TEST_AREA_PUN_WRITES) : backend));
    }
  } catch (error) { return json(500, { error: error instanceof Error ? error.message : "SERVICE_CONFIGURATION_INVALID" }); }
  try { return await runJob(job, mode, env, store, dependencies, now, scope, guarded, ternaAuthorization); }
  finally { await database?.close().catch(() => undefined); }
}

/** The Terna jobs of the Area di Prova act with their own dedicated identity (Tony 21/12/2026, punto 3). */
const identityOf = (job: JobName): string => job === TEST_AREA_TERNA_JOB || job === TEST_AREA_TERNA_PUBLISH_JOB ? TEST_AREA_SERVICE_IDENTITY.principalId : SERVICE_IDENTITY.principalId;

async function runJob(job: JobName, mode: ServiceMode, env: ServiceEnvironment, store: ServiceStore, dependencies: HandlerDependencies, now: string, scope: RegulatoryScope = null, guarded: RecordBackend | null = null, ternaAuthorization: TernaPublishAuthorization | null = null): Promise<Response> {
  const runId = `svc_${job}_${randomUUID()}`;
  const testArea = job === TEST_AREA_PUN_JOB || job === TEST_AREA_PUN_PUBLISH_JOB;
  const timing = SCHEDULE[testArea ? "gme" : job];
  // Tony 17/12/2026: GME checks on days 1, 3, 5 and 10 of each month (Europe/Rome); the other jobs keep their own calendar.
  const nextCheckAt = job === "gme" || testArea ? nextRunOnDays(now, GME_CHECK_DAYS, timing.hour, timing.minute) : nextDailyRun(now, timing.hour, timing.minute);
  const official = createOfficialFetch({ fetchImpl: dependencies.fetchImpl, now: () => (dependencies.now ?? (() => new Date().toISOString()))(), sleep: dependencies.sleep });
  try {
    const companies = { list: (tenantId: string) => store.readOnly<Company>("companies").list(tenantId) } as never;
    const clientTenants = await officialDataTenants(() => configuredTenants(env), companies);
    // The Area di Prova job shares the lease of the GME job: the two never run together. The Terna jobs of the Area di Prova
    // share the lease of the regulatory job.
    const testAreaTerna = job === TEST_AREA_TERNA_JOB || job === TEST_AREA_TERNA_PUBLISH_JOB;
    const lease = await withJobLease(store, testArea ? "gme" : testAreaTerna ? "regulatory" : job, runId, now, async () => {
      if (testAreaTerna) {
        if (!guarded) throw new Error("TEST_AREA_STORE_UNGUARDED");
        return await runTestAreaTerna({ store, backend: guarded, fetcher: official.fetch, recorded: official.recorded, now, mode, runId, authorization: ternaAuthorization });
      }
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
        const result = await runRegulatoryJob({ store, fetcher: official.fetch, recorded: official.recorded, tenants: clientTenants, now, mode, nextCheckAt, runId, only: scope });
        return { ...result, errors: result.errors };
      }
      const audits = await runPunAudit({ store, fetcher: official.fetch, recorded: official.recorded, tenants: [PLATFORM_TENANT, ...clientTenants], months: AUDIT_MONTHS, now, mode });
      return { audits, errors: audits.flatMap((audit) => audit.errors.map((error) => `${audit.month}:${error}`)) };
    });
    if (!lease.acquired) return json(200, { job, mode, outcome: "ALREADY_RUNNING" });
    const value = lease.value!;
    const outcome = value.errors.length === 0 ? "OK" : "PARTIAL";
    const summary = { ...value, downloads: official.recorded.map((doc) => ({ url: doc.url, sha256: doc.sha256, size: doc.size })), downloadFailures: official.failures };
    await recordRun(store, { runId, job, mode, startedAt: now, finishedAt: new Date().toISOString(), identity: identityOf(job), outcome, nextCheckAt, summary: JSON.parse(JSON.stringify({ ...summary, downloads: summary.downloads.slice(0, 200) })), errors: value.errors.slice(0, 100) }).catch(() => undefined);
    return json(200, { job, mode, identity: identityOf(job), outcome, nextCheckAt, ...summary });
  } catch (error) {
    const message = error instanceof Error ? error.message : "SERVICE_JOB_FAILED";
    await recordRun(store, { runId, job, mode, startedAt: now, finishedAt: new Date().toISOString(), identity: identityOf(job), outcome: "FAILED", nextCheckAt, summary: {}, errors: [message] }).catch(() => undefined);
    return json(500, { job, mode, outcome: "FAILED", error: message });
  }
}
