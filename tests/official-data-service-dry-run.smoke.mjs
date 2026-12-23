import assert from "node:assert/strict";
import { createServiceStore, dryRunBackend, memoryBackend } from "../services/dati-ufficiali/src/store.ts";
import { handle } from "../services/dati-ufficiali/src/handler.ts";
import { runGmeJob } from "../services/dati-ufficiali/src/gme/job.ts";
import { createOfficialFetch } from "../services/dati-ufficiali/src/official-fetch.ts";

/**
 * Tony (29/11/2026, «AUTORIZZATA LA FASE 1 — DRY RUN SENZA SCRITTURE»): a dry run of the official data service writes nothing to
 * the operational database, not even the lease, the run report or a log, also when a download fails, the network drops, the job
 * throws or the run is interrupted; it still returns the complete report to the caller. Authentication and the lease of a real
 * run are still enforced; publish runs are unchanged. Synthetic archive and sites; no network, no Supabase.
 */
const NOW = "2026-11-29T05:20:00.000Z";
const SECRET = "test-cron-secret-0123456789";
const DRY = { CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: "tenant_energia-priva" };
const PUBLISH = { ...DRY, OFFICIAL_DATA_SERVICE_MODE: "publish" };
const JOBS = ["gme", "regulatory", "regulatory&scope=arera", "regulatory&scope=terna", "audit-pun"];
const request = (job, secret = SECRET) => new Request(`https://servizio.example/api/run?job=${job}`, { headers: secret ? { authorization: `Bearer ${secret}` } : {} });
const seed = () => [
  { collection: "companies", tenantId: "tenant_piattaforma", recordId: "company-energia-priva", payload: { tenantId: "tenant_energia-priva", name: "Energia Priva" } },
  { collection: "market-archives", tenantId: "tenant_energia-priva", recordId: "gme-pun-2026-10-v2", payload: { untouched: true } },
  { collection: "regulatory-values", tenantId: "tenant_energia-priva", recordId: "arera-tit-2026", payload: { untouched: true } },
];

/**
 * The operational database as the dry run sees it: reads work, and any write throws and is counted. `failOn` makes the reads of
 * one collection throw (a database error in the middle of the job).
 */
function realDatabase({ rows = seed(), failOn = null } = {}) {
  const memory = memoryBackend(rows);
  const attempts = [];
  const reads = [];
  return {
    memory, attempts, reads,
    async get(collection, tenantId, recordId) { reads.push(collection); if (collection === failOn) throw new Error("DB_READ_FAILED"); return memory.get(collection, tenantId, recordId); },
    async list(collection, tenantId) { reads.push(collection); if (collection === failOn) throw new Error("DB_READ_FAILED"); return memory.list(collection, tenantId); },
    async write(collection, input) { attempts.push({ collection, recordId: input.recordId }); throw new Error(`REAL_WRITE_IN_DRY_RUN:${collection}`); },
  };
}
const sites = {
  "download non riuscito (404)": async () => new Response("non trovato", { status: 404, headers: { "content-type": "text/html" } }),
  "fonte non disponibile (503)": async () => new Response("errore", { status: 503 }),
  "rete interrotta": async () => { throw new TypeError("fetch failed"); },
  "esecuzione interrotta (abort)": async () => { throw new DOMException("The operation was aborted.", "AbortError"); },
};
const call = async (job, env, backend, fetchImpl, now = NOW) => {
  const response = await handle(request(job), env, { backend, fetchImpl, now: () => now, sleep: async () => undefined });
  return { status: response.status, body: await response.json() };
};
const unchanged = (database, before) => assert.deepEqual([...database.memory.rows.entries()], before, "the archive is exactly as before");

// 1. Every job, every kind of failure: no write reaches the database; the report is returned with the writes kept in memory.
for (const job of JOBS) for (const [name, fetchImpl] of Object.entries(sites)) {
  const database = realDatabase();
  const before = structuredClone([...database.memory.rows.entries()]);
  const { status, body } = await call(job, DRY, database, fetchImpl);
  assert.equal(database.attempts.length, 0, `${job} / ${name}: ${JSON.stringify(database.attempts)}`);
  assert.equal(database.memory.writes.length, 0);
  unchanged(database, before);
  assert.equal(body.mode, "DRY_RUN");
  assert.equal(body.dryRun.persisted, false, `${job} / ${name}`);
  assert.ok([200, 500].includes(status));
  assert.ok(body.runId && body.startedAt && body.finishedAt, "the report carries the run");
  assert.ok(body.outcome === "FAILED" || Array.isArray(body.errors), "errors are reported");
  const diverted = new Set(body.dryRun.divertedWrites.map((write) => write.collection));
  assert.ok(diverted.has("official-service-locks") && diverted.has("official-service-runs"), `${job} / ${name}: lease and run report kept in memory`);
}
console.log("DRY_RUN_NO_WRITE_ALL_JOBS_AND_FAILURES=PASS");

// 2. The job throws (database error while reading, a failure inside the run): the failure report is in memory only.
for (const failOn of ["companies", "market-archives", "regulatory-values", "official-service-documents"]) for (const job of JOBS) {
  const database = realDatabase({ failOn });
  const { status, body } = await call(job, DRY, database, sites["download non riuscito (404)"]);
  assert.equal(database.attempts.length, 0, `${failOn} / ${job}`);
  if (status === 500) {
    assert.equal(body.outcome, "FAILED"); assert.ok(body.error);
    assert.ok(body.dryRun.divertedWrites.some((write) => write.collection === "official-service-runs"), "the failure report is kept in memory");
  }
}
// A read failure on the lease itself (the very first database access after the companies) is a failed run, still with no write.
{
  const database = realDatabase({ failOn: "official-service-locks" });
  const { status, body } = await call("gme", DRY, database, sites["rete interrotta"]);
  assert.equal(status, 500); assert.equal(body.outcome, "FAILED"); assert.equal(database.attempts.length, 0);
}
console.log("DRY_RUN_NO_WRITE_ON_JOB_ERROR=PASS");

// 3. Concurrency: a real run holding the lease blocks the dry run too; an expired lease is taken in memory only.
{
  const held = { collection: "official-service-locks", tenantId: "tenant_piattaforma", recordId: "svclock_gme", payload: { owner: "svc_gme_real", expiresAt: "2026-11-29T05:25:00.000Z" } };
  const database = realDatabase({ rows: [...seed(), held] });
  const before = structuredClone([...database.memory.rows.entries()]);
  let fetched = 0;
  const { status, body } = await call("gme", DRY, database, async () => { fetched += 1; return new Response("x", { status: 404 }); });
  assert.equal(status, 200); assert.equal(body.outcome, "ALREADY_RUNNING"); assert.equal(fetched, 0, "nothing downloaded while a real run holds the lease");
  assert.equal(database.attempts.length, 0); unchanged(database, before);
  assert.deepEqual(body.dryRun.divertedWrites, []);
  const expired = realDatabase({ rows: [...seed(), { ...held, payload: { ...held.payload, expiresAt: "2026-11-29T05:00:00.000Z" } }] });
  const after = await call("gme", DRY, expired, sites["download non riuscito (404)"]);
  assert.notEqual(after.body.outcome, "ALREADY_RUNNING");
  assert.equal(expired.attempts.length, 0);
  assert.equal(expired.memory.rows.get("official-service-locks|tenant_piattaforma|svclock_gme").payload.owner, "svc_gme_real", "the real lease is not touched");
  const lease = after.body.dryRun.divertedWrites.find((write) => write.collection === "official-service-locks");
  assert.equal(lease.version, 2, "the in-memory lease follows the version of the real one");
}
console.log("DRY_RUN_RESPECTS_REAL_LEASE=PASS");

// 4. Authentication and request checks come first: nothing is read or written without the secret.
{
  const database = realDatabase();
  for (const secret of [null, "wrong-secret-0123456789"]) assert.equal((await handle(request("gme", secret), DRY, { backend: database })).status, 401);
  assert.equal((await handle(request("gme"), { ...DRY, CRON_SECRET: "short" }, { backend: database })).status, 401);
  assert.equal((await handle(new Request("https://servizio.example/api/run?job=gme", { method: "POST", headers: { authorization: `Bearer ${SECRET}` } }), DRY, { backend: database })).status, 405);
  assert.equal((await handle(request("gme&scope=terna"), DRY, { backend: database })).status, 400);
  assert.deepEqual(database.reads, []); assert.equal(database.attempts.length, 0);
}
console.log("DRY_RUN_AUTH_UNCHANGED=PASS");

// 5. Only OFFICIAL_DATA_SERVICE_MODE=publish writes: any other value, or none, is a dry run without writes.
for (const value of [undefined, "", "dry-run", "PUBLISH", "publish ", "true"]) {
  const database = realDatabase();
  const { body } = await call("regulatory", { ...DRY, OFFICIAL_DATA_SERVICE_MODE: value }, database, sites["download non riuscito (404)"]);
  assert.equal(body.mode, "DRY_RUN", String(value)); assert.equal(database.attempts.length, 0, String(value));
}
console.log("DRY_RUN_ONLY_EXPLICIT_PUBLISH_WRITES=PASS");

// 6. Publish runs unchanged: lease and run report written as before, and the response has no dry run block.
for (const job of JOBS) {
  const backend = memoryBackend(seed());
  const { body } = await call(job, PUBLISH, backend, sites["download non riuscito (404)"]);
  assert.equal(body.mode, "PUBLISH"); assert.equal(body.dryRun, undefined); assert.equal(body.runId, undefined);
  const written = new Set(backend.writes.map((write) => write.collection));
  assert.ok(written.has("official-service-locks") && written.has("official-service-runs"), `${job}: ${[...written]}`);
  assert.equal(backend.rows.get("official-service-locks|tenant_piattaforma|svclock_" + job.split("&")[0]).payload.expiresAt, NOW, "lease released");
}
console.log("PUBLISH_UNCHANGED=PASS");

// 7. The overlay: reads see the real archive and the run's own writes; version and append-only rules as the real backend.
{
  const real = memoryBackend([{ collection: "official-checks", tenantId: "tenant_piattaforma", recordId: "c1", payload: { a: 1 } }, { collection: "official-service-locks", tenantId: "tenant_piattaforma", recordId: "l1", payload: { owner: "x" } }]);
  const overlay = dryRunBackend({ get: real.get, list: real.list });
  assert.equal(typeof overlay.diverted, "object");
  const store = createServiceStore(overlay);
  await assert.rejects(store.writable("official-checks").append({ tenantId: "tenant_piattaforma", recordId: "c1", payload: { a: 2 } }), /APPEND_ONLY_CONFLICT/, "append-only kept");
  await assert.rejects(store.writable("official-service-locks").put({ tenantId: "tenant_piattaforma", recordId: "l1", payload: {}, expectedVersion: 7 }), /VERSION_CONFLICT/, "version check kept");
  await store.writable("official-service-locks").put({ tenantId: "tenant_piattaforma", recordId: "l1", payload: { owner: "dry" }, expectedVersion: 1 });
  await store.writable("official-checks").append({ tenantId: "tenant_piattaforma", recordId: "c2", payload: { a: 3 } });
  assert.equal((await store.writable("official-service-locks").get("tenant_piattaforma", "l1")).payload.owner, "dry");
  assert.deepEqual((await store.writable("official-checks").list("tenant_piattaforma")).map((row) => row.recordId), ["c1", "c2"]);
  assert.equal(real.writes.length, 0); assert.equal(real.rows.get("official-service-locks|tenant_piattaforma|l1").payload.owner, "x");
  assert.deepEqual(overlay.diverted.map((write) => `${write.collection}:${write.recordId}:${write.version}`), ["official-service-locks:l1:2", "official-checks:c2:1"]);
}
console.log("DRY_RUN_OVERLAY_RULES=PASS");

// 8. Same readers, same results: the job run directly on a store gives the same months as the handler's dry run.
{
  const fetchImpl = sites["download non riuscito (404)"];
  const official = createOfficialFetch({ fetchImpl, now: () => NOW, sleep: async () => undefined });
  const direct = await runGmeJob({ store: createServiceStore(memoryBackend(seed())), fetcher: official.fetch, recorded: official.recorded, tenants: ["tenant_piattaforma", "tenant_energia-priva"], now: NOW, mode: "DRY_RUN", nextCheckAt: "2026-11-30T05:20:00.000Z", auditedMonths: ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10"], replaceDerived: false, replaceMonths: null });
  const { body } = await call("gme", DRY, realDatabase(), fetchImpl);
  assert.deepEqual(body.months, JSON.parse(JSON.stringify(direct)));
}
console.log("DRY_RUN_SAME_READER_RESULTS=PASS");
// 9. Preview of the service (Tony 29/11/2026, proposal): no database, dry run only, refused if misconfigured.
{
  const PREVIEW = { ...DRY, VERCEL_ENV: "preview" };
  const fetchImpl = sites["download non riuscito (404)"];
  // A correct Preview has no database variables: it runs every job on an empty archive in memory, without any connection.
  for (const job of JOBS) {
    const response = await handle(request(job), PREVIEW, { fetchImpl, now: () => NOW, sleep: async () => undefined });
    const body = await response.json();
    assert.notEqual(body.error, "SERVICE_DB_URL_INVALID", `${job}: no database configuration is even read`);
    assert.equal(body.environment, "PREVIEW"); assert.equal(body.database, "NONE"); assert.equal(body.mode, "DRY_RUN");
    assert.equal(body.dryRun.persisted, false);
  }
  // Wrong configurations are refused before any download or database access.
  let fetched = 0;
  const counting = async () => { fetched += 1; return new Response("x", { status: 404 }); };
  const refused = {
    PREVIEW_DATABASE_CREDENTIALS_PRESENT: [{ SERVIZIO_DATI_DB_URL: "postgresql://svc_dati_ufficiali@127.0.0.1:5432/postgres" }, { SERVIZIO_DATI_DB_PASSWORD: "x".repeat(32) }, { SUPABASE_SERVICE_ROLE_KEY: "k" }, { POSTGRES_URL: "postgres://x" }, { DATABASE_URL: "postgres://x" }, { PGPASSWORD: "x" }],
    PREVIEW_PUBLISH_FORBIDDEN: [{ OFFICIAL_DATA_SERVICE_MODE: "publish" }, { OFFICIAL_DATA_SERVICE_MODE: " PUBLISH " }],
    PREVIEW_REPLACEMENT_FORBIDDEN: [{ OFFICIAL_DATA_REPLACE_DERIVED_PUN: "enabled" }, { OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY: "all" }, { OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY: "2026-05" }],
  };
  for (const [code, variants] of Object.entries(refused)) for (const extra of variants) {
    const database = realDatabase();
    const response = await handle(request("gme"), { ...PREVIEW, ...extra }, { backend: database, fetchImpl: counting, now: () => NOW, sleep: async () => undefined });
    assert.equal(response.status, 500); assert.equal((await response.json()).error, code, JSON.stringify(extra));
    assert.deepEqual(database.reads, []); assert.equal(database.attempts.length, 0);
  }
  assert.equal(fetched, 0, "nothing downloaded by a misconfigured Preview");
  // Authentication first, also in Preview.
  assert.equal((await handle(request("gme", null), { ...PREVIEW, SERVIZIO_DATI_DB_URL: "x" })).status, 401);
  // Production is unchanged: without database variables it still refuses to start.
  const production = await handle(request("gme"), { ...DRY, VERCEL_ENV: "production" }, { fetchImpl, now: () => NOW });
  assert.equal(production.status, 500); assert.equal((await production.json()).error, "SERVICE_DB_URL_INVALID");
}
console.log("PREVIEW_WITHOUT_DATABASE=PASS");

// 10. A Preview build declares no scheduled jobs; any other build keeps the three crons.
{
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const { build } = await import("../services/dati-ufficiali/build.mjs");
  const previous = process.env.VERCEL_ENV;
  try {
    for (const [value, expected] of [["preview", 0], ["production", 3], [undefined, 3]]) {
      if (value === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = value;
      const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "svc-build-"));
      build({ outDir });
      assert.equal(JSON.parse(fs.readFileSync(path.join(outDir, "config.json"), "utf8")).crons.length, expected, String(value));
      fs.rmSync(outDir, { recursive: true, force: true });
    }
  } finally { if (previous === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = previous; }
}
console.log("PREVIEW_BUILD_WITHOUT_CRONS=PASS");
console.log("official-data-service dry run: OK");
