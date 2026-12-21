import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { handle, SCHEDULE, TEST_AREA_TERNA_JOB, TEST_AREA_TERNA_PUBLISH_JOB } from "../services/dati-ufficiali/src/handler.ts";
import { memoryBackend } from "../services/dati-ufficiali/src/store.ts";
import { testAreaTernaBackend, TEST_AREA_TERNA_DRY_RUN_MAX_AGE_MS } from "../services/dati-ufficiali/src/regulatory/test-area-terna.ts";
import { TEST_AREA_SERVICE_IDENTITY, SERVICE_IDENTITY } from "../services/dati-ufficiali/src/identity.ts";
import { runTernaCapacityRefresh, runTernaDispatchingRefresh, createTernaCapacitySourceReader, createTernaTideSourceReader } from "../app/lib/regulatory-refresh/terna.ts";
import { RegulatoryApprovalDomainService } from "../app/lib/regulatory-approval-domain.ts";

/**
 * Tony (21/12/2026): the official data service updates Terna TIDE and capacity ONLY in tenant_area-prova, with a dedicated
 * technical identity, no personal session, no global switch, a mandatory dry run before publication, no change to approved
 * values, no duplicates, and every write to the platform, Energia Priva or any other tenant refused. Synthetic Terna site and
 * documents (the Q1 2027 figures are those Tony asked to verify; the 2026 figures are placeholders). No network, no Supabase.
 */
const SECRET = "segreto-di-prova-0123456789";
const DRY_AT = "2026-12-21T04:10:00.000Z";
const PUBLISH_AT = "2026-12-21T04:30:00.000Z";
const AREA = "tenant_area-prova";
const CLIENT = "tenant_energia-priva";
const PLATFORM = "tenant_piattaforma";
import { capacityPdf, tidePdf, ternaSite } from "./fixtures/official-data-service/synthetic-terna-site.mjs";

// The archive before the change: Q2–Q4 2026 already approved in the Area di Prova, in Energia Priva and in the platform.
async function seededBackend() {
  const backend = memoryBackend([
    { collection: "companies", tenantId: PLATFORM, recordId: AREA, payload: { tenantId: AREA, name: "Area di Prova", kind: "PROVA" } },
    { collection: "companies", tenantId: PLATFORM, recordId: "company-energia-priva", payload: { tenantId: CLIENT, name: "Energia Priva" } },
  ]);
  const { createServiceStore } = await import("../services/dati-ufficiali/src/store.ts");
  const store = createServiceStore(backend);
  const fetcher = ternaSite({ no2027: true });
  for (const tenantId of [AREA, CLIENT, PLATFORM]) {
    const deps = { tenantId, repositories: { regulatoryValues: store.writable("regulatory-values"), approvalDomains: store.writable("regulatory-approval-domains"), auditEvents: store.writable("audit-events"), regulatoryRefreshState: store.writable("regulatory-refresh-state"), regulatoryRefreshRuns: store.writable("regulatory-refresh-runs") }, now: "2026-12-01T03:40:00.000Z", trigger: "CRON", principal: { principalId: SERVICE_IDENTITY.principalId, role: SERVICE_IDENTITY.role } };
    assert.equal((await runTernaCapacityRefresh({ ...deps, runId: `seed-cm-${tenantId}`, sourceReader: createTernaCapacitySourceReader({ fetcher }) })).status, "SUCCESS");
    assert.equal((await runTernaDispatchingRefresh({ ...deps, runId: `seed-tide-${tenantId}`, tideSourceReader: createTernaTideSourceReader({ fetcher }) })).status, "SUCCESS");
  }
  backend.writes.length = 0;
  return backend;
}
const snapshot = (backend, filter) => JSON.stringify([...backend.rows.entries()].filter(([, row]) => filter(row)).map(([key, row]) => [key, row.version, row.payload]));
const notArea = (row) => row.tenantId !== AREA && !String(row.collection).startsWith("official-service-") && row.collection !== "companies";
const request = (query) => new Request(`https://servizio.example/api/run?${query}`, { headers: { authorization: `Bearer ${SECRET}` } });
// The environment right after a deployment: no Terna publication authorization.
const DEPLOY_ENV = { CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: CLIENT };
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const Q1_DOCS = [sha(capacityPdf("2,462")), sha(tidePdf("0,5301000"))];
// The explicit authorization, separate from the release: quarter + SHA-256 of the verified original Terna documents.
const ENV = { ...DEPLOY_ENV, OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH: Q1_DOCS.map((hash) => `2027Q1:${hash.slice(0, 16)}`).join(",") };
/** Counts every call that reaches the backend. */
const counting = (backend) => { const calls = []; return { calls, backend: { get: (...a) => { calls.push(["get", ...a.slice(0, 2)]); return backend.get(...a); }, list: (...a) => { calls.push(["list", ...a]); return backend.list(...a); }, write: (c, i, ao) => { calls.push(["write", c, i.tenantId]); return backend.write(c, i, ao); } } }; };
async function call(query, backend, now, fetchImpl = ternaSite(), env = ENV) {
  const response = await handle(request(query), env, { backend, fetchImpl, now: () => now, sleep: async () => undefined });
  return { status: response.status, body: await response.json() };
}

// 1. Destination fixed on the server: no parameter other than job; a ready-made store (no guard) is refused.
{
  const backend = await seededBackend();
  for (const query of [`job=${TEST_AREA_TERNA_JOB}&tenant=${CLIENT}`, `job=${TEST_AREA_TERNA_PUBLISH_JOB}&tenant=${PLATFORM}`, `job=${TEST_AREA_TERNA_PUBLISH_JOB}&scope=terna`]) {
    assert.equal((await call(query, backend, DRY_AT)).status, 400, query);
  }
  const unguarded = await handle(request(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`), ENV, { store: {}, fetchImpl: ternaSite(), now: () => DRY_AT });
  assert.equal(unguarded.status, 500);
  assert.equal((await unguarded.json()).error, "TEST_AREA_STORE_UNGUARDED");
  assert.equal(backend.writes.length, 0);
  console.log("TEST_AREA_TERNA_DESTINATION_FIXED=PASS");
}

// 2. Publication without a dry run: refused, nothing written in any tenant.
{
  const backend = await seededBackend();
  const before = snapshot(backend, (row) => !String(row.collection).startsWith("official-service-"));
  const { body } = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, PUBLISH_AT);
  assert.equal(body.result, "BLOCKED");
  assert.deepEqual(body.errors, ["TEST_AREA_DRY_RUN_REQUIRED"]);
  assert.ok(backend.writes.every((write) => write.tenantId === PLATFORM && ["official-service-runs", "official-service-locks"].includes(write.collection)), JSON.stringify(backend.writes));
  assert.equal(snapshot(backend, (row) => !String(row.collection).startsWith("official-service-")), before);
  console.log("TEST_AREA_TERNA_DRY_RUN_REQUIRED=PASS");
}

// 3. Dry run, then publication: only the three Q1 2027 values, only in the Area di Prova, TIDE and capacity separate.
const published = await (async () => {
  const backend = await seededBackend();
  const othersBefore = snapshot(backend, notArea);
  const areaBefore = new Map([...backend.rows.entries()].filter(([, row]) => row.tenantId === AREA).map(([key, row]) => [key, JSON.stringify([row.version, row.payload])]));
  // The global switch set to publish changes nothing for the dry run.
  const dry = await call(`job=${TEST_AREA_TERNA_JOB}`, backend, DRY_AT, ternaSite(), { ...ENV, OFFICIAL_DATA_SERVICE_MODE: "publish" });
  assert.equal(dry.status, 200);
  assert.equal(dry.body.mode, "DRY_RUN");
  assert.equal(dry.body.outcome, "OK", JSON.stringify(dry.body.errors));
  assert.equal(dry.body.result, "DRY_RUN_READY");
  assert.ok(backend.writes.every((write) => write.tenantId === PLATFORM && ["official-service-runs", "official-service-locks"].includes(write.collection)), "dry run: only the service's lease and run report");
  const plan = dry.body.plan.values;
  assert.equal(plan.length, 3, JSON.stringify(plan));
  const capacity = plan.filter((value) => value.component === "CAPACITY_MARKET_OFF_PEAK");
  assert.deepEqual(capacity.map((value) => value.customerScope).sort(), ["DOMESTIC_RESIDENT_BT", "NON_DOMESTIC_BT_BTA6"]);
  assert.ok(capacity.every((value) => value.value === 2.462 && value.unit === "EUR/MWH" && value.effectiveFrom === "2027-01-01" && value.effectiveTo === "2027-04-01" && value.identifier === "TERNA_CAPACITY_MARKET_2027Q1" && /^[0-9a-f]{64}$/.test(value.sha256) && value.publicationDate === "2026-12-15"));
  const tide = plan.filter((value) => value.component === "DISPATCHING_TOTAL");
  assert.equal(tide.length, 1);
  assert.deepEqual({ ...tide[0], sha256: "", source: "" }, { identifier: "TERNA_TIDE_2027Q1", component: "DISPATCHING_TOTAL", customerScope: "NON_DOMESTIC_BT", variant: "TIDE", effectiveFrom: "2027-01-01", effectiveTo: "2027-04-01", value: 0.5301, unit: "CENT_EUR/KWH", publicationDate: "2026-12-15", source: "", sha256: "" });
  assert.equal(dry.body.plan.unchanged, 9, "Q2–Q4 2026 already approved: unchanged, no duplicate");

  backend.writes.length = 0;
  const pub = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, PUBLISH_AT);
  assert.equal(pub.body.mode, "PUBLISH");
  assert.equal(pub.body.outcome, "OK", JSON.stringify(pub.body.errors));
  assert.equal(pub.body.result, "PUBLISHED");
  assert.equal(pub.body.published.length, 3);
  assert.equal(pub.body.identity, TEST_AREA_SERVICE_IDENTITY.principalId);
  for (const write of backend.writes) {
    const area = write.tenantId === AREA && ["regulatory-values", "regulatory-approval-domains", "audit-events"].includes(write.collection);
    const service = write.tenantId === PLATFORM && ["official-service-runs", "official-service-locks", "official-service-documents"].includes(write.collection);
    assert.ok(area || service, `scrittura non ammessa ${JSON.stringify(write)}`);
  }
  assert.equal(backend.writes.filter((write) => write.collection === "regulatory-values").length, 3, "three new records, no duplicate");
  assert.equal(snapshot(backend, notArea), othersBefore, "platform, Energia Priva untouched");
  for (const [key, value] of areaBefore) {
    const row = backend.rows.get(key);
    if (key.startsWith("regulatory-approval-domains|")) {
      const before = JSON.parse(value)[1].effectiveApprovals;
      for (const entry of before) assert.ok(row.payload.effectiveApprovals.some((after) => JSON.stringify(after) === JSON.stringify(entry)), "approvals already given unchanged");
    } else assert.equal(JSON.stringify([row.version, row.payload]), value, `record of the Area di Prova unchanged: ${key}`);
  }
  const audit = [...backend.rows.values()].filter((row) => row.collection === "audit-events" && row.tenantId === AREA && !areaBefore.has(`audit-events|${AREA}|${row.recordId}`));
  assert.equal(audit.length, 3);
  assert.ok(audit.every((row) => JSON.stringify(row.payload).includes(TEST_AREA_SERVICE_IDENTITY.principalId)), "audit carries the dedicated identity");
  const documents = [...backend.rows.values()].filter((row) => row.collection === "official-service-documents");
  assert.equal(documents.length, 2, "the two Q1 2027 Terna documents conserved with their SHA-256");
  console.log("TEST_AREA_TERNA_PUBLISH_ONLY_AREA=PASS");
  return backend;
})();

// 4. Run again: nothing to publish, nothing written in the Area di Prova (no duplicate, no new approval).
{
  const before = snapshot(published, (row) => row.tenantId === AREA);
  published.writes.length = 0;
  const dry = await call(`job=${TEST_AREA_TERNA_JOB}`, published, "2026-12-22T04:10:00.000Z");
  assert.equal(dry.body.result, "NOTHING_TO_PUBLISH");
  const pub = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, published, "2026-12-22T04:30:00.000Z");
  assert.equal(pub.body.result, "NOTHING_TO_PUBLISH");
  assert.equal(snapshot(published, (row) => row.tenantId === AREA), before);
  assert.ok(published.writes.every((write) => write.tenantId === PLATFORM));
  console.log("TEST_AREA_TERNA_IDEMPOTENT=PASS");
}

// 5. Terna changes a document between the dry run and the publication: refused.
{
  const backend = await seededBackend();
  await call(`job=${TEST_AREA_TERNA_JOB}`, backend, DRY_AT);
  const before = snapshot(backend, (row) => !String(row.collection).startsWith("official-service-"));
  const pub = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, PUBLISH_AT, ternaSite({ docs: { "/docs/cm-iqtr27.pdf": capacityPdf("2,500") } }));
  assert.equal(pub.body.result, "BLOCKED");
  assert.deepEqual(pub.body.errors, ["TEST_AREA_PLAN_CHANGED_SINCE_DRY_RUN"]);
  assert.equal(snapshot(backend, (row) => !String(row.collection).startsWith("official-service-")), before);
  console.log("TEST_AREA_TERNA_PLAN_CHANGED=PASS");
}

// 6. A dry run older than the limit is not enough.
{
  const backend = await seededBackend();
  await call(`job=${TEST_AREA_TERNA_JOB}`, backend, DRY_AT);
  const late = new Date(Date.parse(DRY_AT) + TEST_AREA_TERNA_DRY_RUN_MAX_AGE_MS + 60_000).toISOString();
  const pub = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, late);
  assert.deepEqual(pub.body.errors, ["TEST_AREA_DRY_RUN_REQUIRED"]);
  console.log("TEST_AREA_TERNA_DRY_RUN_EXPIRED=PASS");
}

// 7. Terna republishes an approved quarter with another document: the plan is BLOCKED (no correction of approved data).
{
  const backend = await seededBackend();
  const before = snapshot(backend, (row) => !String(row.collection).startsWith("official-service-"));
  const changed = ternaSite({ docs: { "/docs/tide-4q2026.pdf": tidePdf("0,9999000") } });
  const dry = await call(`job=${TEST_AREA_TERNA_JOB}`, backend, DRY_AT, changed);
  assert.equal(dry.body.result, "BLOCKED");
  assert.ok(dry.body.errors.some((error) => /TEST_AREA_WOULD_REPLACE_APPROVED/.test(error)), JSON.stringify(dry.body.errors));
  const pub = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, PUBLISH_AT, changed);
  assert.equal(pub.body.result, "BLOCKED");
  assert.equal(snapshot(backend, (row) => !String(row.collection).startsWith("official-service-")), before);
  console.log("TEST_AREA_TERNA_APPROVED_IMMUTABLE=PASS");
}

// 8. The store guard, whatever the code asks.
{
  const backend = await seededBackend();
  const guard = testAreaTernaBackend(backend, "PUBLISH");
  const dryGuard = testAreaTernaBackend(backend, "DRY_RUN");
  const value = [...backend.rows.values()].find((row) => row.collection === "regulatory-values" && row.tenantId === AREA);
  const domain = [...backend.rows.values()].find((row) => row.collection === "regulatory-approval-domains" && row.tenantId === AREA);
  for (const tenantId of [CLIENT, PLATFORM, "tenant_altra"]) {
    await assert.rejects(guard.write("regulatory-values", { tenantId, recordId: "x", payload: {} }, false), /TEST_AREA_WRITE_FORBIDDEN/);
    await assert.rejects(guard.list("regulatory-values", tenantId), /TEST_AREA_READ_FORBIDDEN/);
  }
  await assert.rejects(guard.write("market-archives", { tenantId: AREA, recordId: "x", payload: {} }, false), /TEST_AREA_WRITE_FORBIDDEN/);
  await assert.rejects(guard.write("official-alerts", { tenantId: PLATFORM, recordId: "x", payload: {} }, false), /TEST_AREA_WRITE_FORBIDDEN/);
  await assert.rejects(guard.write("regulatory-values", { tenantId: AREA, recordId: value.recordId, payload: value.payload }, false), /TEST_AREA_APPROVED_DATA_IMMUTABLE/);
  await assert.rejects(guard.write("regulatory-approval-domains", { tenantId: AREA, recordId: domain.recordId, payload: { ...domain.payload, effectiveApprovals: domain.payload.effectiveApprovals.slice(1) } }, false), /TEST_AREA_APPROVED_DATA_IMMUTABLE/);
  await assert.rejects(dryGuard.write("regulatory-values", { tenantId: AREA, recordId: "nuovo", payload: {} }, false), /TEST_AREA_WRITE_FORBIDDEN/);
  await assert.rejects(dryGuard.write("official-service-documents", { tenantId: PLATFORM, recordId: "d", payload: {} }, true), /TEST_AREA_WRITE_FORBIDDEN/);
  assert.equal(backend.writes.length, 0);
  console.log("TEST_AREA_TERNA_STORE_GUARD=PASS");
}

// 9. The dedicated identity is refused by the approval domain on any tenant other than the Area di Prova.
{
  const backend = await seededBackend();
  const { createServiceStore } = await import("../services/dati-ufficiali/src/store.ts");
  const store = createServiceStore(backend);
  const service = new RegulatoryApprovalDomainService({ regulatoryValues: store.writable("regulatory-values"), approvalDomains: store.writable("regulatory-approval-domains"), auditEvents: store.writable("audit-events") });
  const target = [...backend.rows.values()].find((row) => row.collection === "regulatory-values" && row.tenantId === CLIENT);
  await assert.rejects(service.approveRegulatoryValue({ tenantId: CLIENT, targetRecordId: target.recordId, principalId: TEST_AREA_SERVICE_IDENTITY.principalId, role: TEST_AREA_SERVICE_IDENTITY.role, correlationId: "c1", idempotencyKey: "k1", evidenceReference: "https://dati.terna.it/x" }), /REGULATORY_APPROVAL_TENANT_FORBIDDEN/);
  await assert.rejects(service.revokeRegulatoryValue({ tenantId: PLATFORM, targetRecordId: target.recordId, principalId: TEST_AREA_SERVICE_IDENTITY.principalId, role: TEST_AREA_SERVICE_IDENTITY.role, correlationId: "c1", idempotencyKey: "k2", evidenceReference: "https://dati.terna.it/x" }), /REGULATORY_APPROVAL_TENANT_FORBIDDEN/);
  assert.equal(backend.writes.length, 0);
  console.log("TEST_AREA_TERNA_IDENTITY_SCOPED=PASS");
}

// 10. Scheduled: dry run before publication, both in the service's own crons; the global regulatory job unchanged.
{
  assert.ok(SCHEDULE[TEST_AREA_TERNA_JOB].minute + SCHEDULE[TEST_AREA_TERNA_JOB].hour * 60 < SCHEDULE[TEST_AREA_TERNA_PUBLISH_JOB].minute + SCHEDULE[TEST_AREA_TERNA_PUBLISH_JOB].hour * 60);
  const schedule = JSON.parse(await readFile("services/dati-ufficiali/schedule.json", "utf8"));
  for (const [name, job] of Object.entries(SCHEDULE)) assert.deepEqual(schedule[name], { path: job.path, cron: job.cron }, name);
  assert.equal(SCHEDULE.regulatory.cron, "40 3 * * *");
  console.log("TEST_AREA_TERNA_SCHEDULE=PASS");
}
// 11. Deployment without automatic publication: with the environment of a fresh deployment (no authorization, even with the global
// switch on) the scheduled publication call is refused before any read or write; the dry run still works and changes no data.
{
  const seeded = await seededBackend();
  for (const env of [DEPLOY_ENV, { ...DEPLOY_ENV, OFFICIAL_DATA_SERVICE_MODE: "publish" }, { ...DEPLOY_ENV, OFFICIAL_DATA_TEST_AREA_PUN: "publish" }]) {
    const { calls, backend } = counting(seeded);
    const { status, body } = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, PUBLISH_AT, ternaSite(), env);
    assert.equal(status, 409);
    assert.equal(body.error, "TEST_AREA_TERNA_PUBLISH_NOT_AUTHORIZED");
    assert.equal(calls.length, 0, "nessuna lettura né scrittura");
  }
  for (const raw of ["si", "2027Q1", "2027Q1:abc", "2027Q5:360f7786e1d9", "2027Q1:360F7786E1D9"]) {
    const { calls, backend } = counting(seeded);
    const { status, body } = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, PUBLISH_AT, ternaSite(), { ...DEPLOY_ENV, OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH: raw });
    assert.equal(status, 409, raw);
    assert.equal(body.error, "TEST_AREA_TERNA_AUTHORIZATION_INVALID", raw);
    assert.equal(calls.length, 0);
  }
  // Dry run with the deployment environment: only the service's lease and run report.
  const before = snapshot(seeded, (row) => !String(row.collection).startsWith("official-service-"));
  seeded.writes.length = 0;
  const dry = await call(`job=${TEST_AREA_TERNA_JOB}`, seeded, DRY_AT, ternaSite(), DEPLOY_ENV);
  assert.equal(dry.body.result, "DRY_RUN_READY");
  assert.equal(snapshot(seeded, (row) => !String(row.collection).startsWith("official-service-")), before, "prova a vuoto: nessun dato modificato");
  assert.ok(seeded.writes.every((write) => write.tenantId === PLATFORM && ["official-service-runs", "official-service-locks"].includes(write.collection)));
  // Even after that dry run, without authorization the publication stays refused.
  const pub = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, seeded, PUBLISH_AT, ternaSite(), DEPLOY_ENV);
  assert.equal(pub.body.error, "TEST_AREA_TERNA_PUBLISH_NOT_AUTHORIZED");
  assert.equal(snapshot(seeded, (row) => !String(row.collection).startsWith("official-service-")), before);
  console.log("TEST_AREA_TERNA_DEPLOY_NO_AUTOMATIC_PUBLICATION=PASS");
}

// 12. An authorization for another quarter or for other documents does not publish anything.
{
  for (const raw of ["2027Q2:" + Q1_DOCS[0].slice(0, 16) + ",2027Q2:" + Q1_DOCS[1].slice(0, 16), "2027Q1:" + Q1_DOCS[0].slice(0, 16), "2027Q1:0123456789ab,2027Q1:ba9876543210"]) {
    const backend = await seededBackend();
    await call(`job=${TEST_AREA_TERNA_JOB}`, backend, DRY_AT);
    const before = snapshot(backend, (row) => !String(row.collection).startsWith("official-service-"));
    const pub = await call(`job=${TEST_AREA_TERNA_PUBLISH_JOB}`, backend, PUBLISH_AT, ternaSite(), { ...DEPLOY_ENV, OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH: raw });
    assert.equal(pub.body.result, "BLOCKED", raw);
    assert.ok(pub.body.errors.every((error) => error.startsWith("TEST_AREA_TERNA_NOT_AUTHORIZED:")), JSON.stringify(pub.body.errors));
    assert.equal(snapshot(backend, (row) => !String(row.collection).startsWith("official-service-")), before);
  }
  console.log("TEST_AREA_TERNA_AUTHORIZATION_SCOPED=PASS");
}

// 13. Never the general database role: without the dedicated credential the Terna jobs stop, even with svc_dati_ufficiali configured.
{
  const general = { SERVIZIO_DATI_DB_URL: "postgresql://svc_dati_ufficiali@127.0.0.1:5432/postgres", SERVIZIO_DATI_DB_PASSWORD: "x".repeat(32) };
  for (const query of [`job=${TEST_AREA_TERNA_JOB}`, `job=${TEST_AREA_TERNA_PUBLISH_JOB}`]) {
    const response = await handle(request(query), { ...ENV, ...general }, { fetchImpl: ternaSite(), now: () => DRY_AT });
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error, "TEST_AREA_DATABASE_IDENTITY_MISSING", query);
  }
  // The general credential cannot be passed off as the dedicated one.
  const disguised = await handle(request(`job=${TEST_AREA_TERNA_JOB}`), { ...ENV, SERVIZIO_AREA_PROVA_DB_URL: general.SERVIZIO_DATI_DB_URL, SERVIZIO_AREA_PROVA_DB_PASSWORD: general.SERVIZIO_DATI_DB_PASSWORD }, { fetchImpl: ternaSite(), now: () => DRY_AT });
  assert.equal((await disguised.json()).error, "SERVICE_DB_USER_NOT_SERVICE_ROLE");
  console.log("TEST_AREA_TERNA_DEDICATED_DATABASE_ROLE=PASS");
}
console.log("official-data-service-test-area-terna: OK");
