import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import postgres from "../services/dati-ufficiali/node_modules/postgres/src/index.js";
import { handle, TEST_AREA_TERNA_JOB, TEST_AREA_TERNA_PUBLISH_JOB } from "../services/dati-ufficiali/src/handler.ts";
import { postgresBackend, testAreaDatabaseConfig } from "../services/dati-ufficiali/src/database.ts";
import { capacityPdf, tidePdf, ternaSite } from "./fixtures/official-data-service/synthetic-terna-site.mjs";

/**
 * Tony (21/12/2026, «Sicurezza database»): the dedicated role svc_dati_area_prova, created by
 * services/dati-ufficiali/sql/20261221130000_servizio_area_prova.sql on top of the servizio_dati migration, cannot write (nor read)
 * any tenant other than tenant_area-prova, cannot rewrite an approved value, cannot remove an approval, cannot use the functions
 * of svc_dati_ufficiali nor the table directly; svc_dati_ufficiali keeps its permissions. Then the two Terna jobs run end to end
 * as that role. Needs a disposable LOCAL PostgreSQL with both migrations: SERVIZIO_DATI_TEST_ADMIN_URL (seed and inspect only).
 * The password set here exists only in that local server. Never point it at Supabase.
 */
const ADMIN_URL = process.env.SERVIZIO_DATI_TEST_ADMIN_URL ?? "";
const local = /^postgres(ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost)[:/]/;
if (!local.test(ADMIN_URL)) throw new Error("SERVIZIO_DATI_TEST_ADMIN_URL deve puntare a un server locale");
const admin = postgres(ADMIN_URL, { onnotice: () => undefined, max: 1 });
const port = new URL(ADMIN_URL).port || "5432";
const PASSWORD = `locale-${createHash("sha256").update(String(Date.now())).digest("hex").slice(0, 24)}`;
const AREA = "tenant_area-prova"; const CLIENT = "tenant_energia-priva"; const PLATFORM = "tenant_piattaforma";
const SECRET = "test-cron-secret-0123456789";
const ENV = { SERVIZIO_AREA_PROVA_DB_URL: `postgresql://svc_dati_area_prova@127.0.0.1:${port}/postgres`, SERVIZIO_AREA_PROVA_DB_PASSWORD: PASSWORD };

await admin`delete from public.runtime_records`;
await admin.unsafe(`alter role svc_dati_area_prova login password '${PASSWORD}'`);
const seed = async (collection, tenant, id, payload) => admin`insert into public.runtime_records (collection, tenant_id, record_id, schema_version, version, created_at, updated_at, payload) values (${collection}, ${tenant}, ${id}, 1, 1, now(), now(), ${admin.json(payload)})`;
await seed("companies", PLATFORM, AREA, { tenantId: AREA, kind: "PROVA" });
await seed("companies", PLATFORM, "company-energia-priva", { tenantId: CLIENT });
for (const tenant of [AREA, CLIENT, PLATFORM]) await seed("regulatory-values", tenant, "valore-esistente", { marker: tenant });
await seed("regulatory-approval-domains", AREA, "dominio", { effectiveApprovals: [{ targetRecordId: "valore-esistente", targetRecordChecksum: "c1", effectiveFrom: "2026-10-01", effectiveTo: "2027-01-01", decisionEventId: "e1" }] });
const fingerprint = async (filter) => (await admin.unsafe(`select md5(coalesce(string_agg(collection||tenant_id||record_id||version||payload::text, ',' order by collection, tenant_id, record_id), '')) h, count(*)::int n from public.runtime_records where ${filter}`))[0];
const othersBefore = await fingerprint(`tenant_id <> '${AREA}' and collection not like 'official-service-%'`);

const db = postgresBackend(testAreaDatabaseConfig(ENV));
const refused = async (promise, code) => assert.rejects(promise, (error) => { assert.equal(error.message, code); return true; });
const put = (collection, tenantId, recordId, payload, extra = {}) => db.write(collection, { tenantId, recordId, payload, ...extra }, false);

// 1. Every tenant other than tenant_area-prova is refused by the database, in writing and in reading.
for (const tenant of [CLIENT, PLATFORM, "tenant_altra"]) {
  await refused(put("regulatory-values", tenant, "nuovo", { x: 1 }), "SERVIZIO_AREA_PROVA_DESTINAZIONE_NEGATA");
  await refused(put("regulatory-approval-domains", tenant, "dominio", { effectiveApprovals: [] }), "SERVIZIO_AREA_PROVA_DESTINAZIONE_NEGATA");
  await refused(db.list("regulatory-values", tenant), "SERVIZIO_AREA_PROVA_DESTINAZIONE_NEGATA");
  await refused(db.get("regulatory-values", tenant, "valore-esistente"), "SERVIZIO_AREA_PROVA_DESTINAZIONE_NEGATA");
}
for (const [collection, tenant] of [["market-archives", AREA], ["official-alerts", PLATFORM], ["official-checks", PLATFORM], ["regulatory-refresh-state", AREA], ["companies", PLATFORM], ["official-service-runs", AREA]]) {
  await refused(put(collection, tenant, "x", { x: 1 }), "SERVIZIO_AREA_PROVA_DESTINAZIONE_NEGATA");
}
assert.deepEqual((await db.list("companies", PLATFORM)).map((record) => record.payload.tenantId), [AREA], "only the Area di Prova is visible");
console.log("DB_TENANT_REFUSED=PASS");

// 2. Approved data: a value is never rewritten, an approval never removed or changed; adding is allowed.
await refused(put("regulatory-values", AREA, "valore-esistente", { marker: "riscritto" }, { expectedVersion: 1 }), "SERVIZIO_AREA_PROVA_DATO_APPROVATO_IMMUTABILE");
await put("regulatory-values", AREA, "valore-nuovo", { marker: "nuovo" });
await refused(put("regulatory-approval-domains", AREA, "dominio", { effectiveApprovals: [] }, { expectedVersion: 1 }), "SERVIZIO_AREA_PROVA_DATO_APPROVATO_IMMUTABILE");
await refused(put("regulatory-approval-domains", AREA, "dominio", { effectiveApprovals: [{ targetRecordId: "valore-esistente", targetRecordChecksum: "c2", effectiveFrom: "2026-10-01", effectiveTo: "2027-01-01", decisionEventId: "e1" }] }, { expectedVersion: 1 }), "SERVIZIO_AREA_PROVA_DATO_APPROVATO_IMMUTABILE");
const existing = (await db.get("regulatory-approval-domains", AREA, "dominio")).payload.effectiveApprovals;
await put("regulatory-approval-domains", AREA, "dominio", { effectiveApprovals: [...existing, { targetRecordId: "valore-nuovo", targetRecordChecksum: "c3", effectiveFrom: "2027-01-01", effectiveTo: "2027-04-01", decisionEventId: "e2" }] }, { expectedVersion: 1 });
// Audit: only events of the dedicated identity (and of the service role, as before).
await refused(db.write("audit-events", { tenantId: AREA, recordId: "ev1", payload: { eventId: "ev1", role: "OFFICIAL_DATA_SERVICE", principalId: "user_svc-dati-ufficiali" } }, true), "SERVIZIO_AREA_PROVA_AUDIT_NON_DEL_SERVIZIO");
await db.write("audit-events", { tenantId: AREA, recordId: "ev2", payload: { eventId: "ev2", role: "OFFICIAL_DATA_SERVICE", principalId: "user_svc-dati-ufficiali-area-prova" } }, true);
console.log("DB_APPROVED_IMMUTABLE=PASS");

// 3. No way around the functions: not the general functions, not the table, not the other schema.
const direct = postgres({ host: "127.0.0.1", port: Number(port), database: "postgres", username: "svc_dati_area_prova", password: PASSWORD, max: 1, onnotice: () => undefined });
for (const statement of [
  `select * from servizio_dati.scrivi('regulatory-values', '${CLIENT}', 'aggirato', '{}'::jsonb)`,
  `select * from servizio_dati.leggi('regulatory-values', '${CLIENT}', 'valore-esistente')`,
  `select * from public.runtime_records`,
  `insert into public.runtime_records (collection, tenant_id, record_id, schema_version, version, payload) values ('regulatory-values', '${CLIENT}', 'aggirato', 1, 1, '{}')`,
  `select * from servizio_area_prova._ammesso('regulatory-values', '${CLIENT}')`,
  `create table servizio_area_prova.t (x int)`,
  `set role postgres`,
]) await assert.rejects(direct.unsafe(statement), /permission denied|must be|not allowed|does not exist/i, statement);
await direct.end();
const roles = (await admin`select has_function_privilege('svc_dati_ufficiali', 'servizio_dati.scrivi(text, text, text, jsonb, integer, text, timestamptz, boolean)', 'EXECUTE') general_keeps,
  has_function_privilege('svc_dati_ufficiali', 'servizio_area_prova.scrivi(text, text, text, jsonb, integer, text, timestamptz, boolean)', 'EXECUTE') general_area,
  (select rolsuper or rolbypassrls from pg_roles where rolname = 'svc_dati_area_prova') area_super`)[0];
assert.deepEqual(roles, { general_keeps: true, general_area: false, area_super: false });
const registry = await admin`select distinct utente_db from servizio_dati.registro where tenant_id = ${AREA}`;
assert.deepEqual(registry.map((row) => row.utente_db), ["svc_dati_area_prova"], "the database register names the dedicated role");
console.log("DB_NO_BYPASS=PASS");

// The role has a connection limit of 2 (one job at a time): the direct connection of the checks is closed first.
await db.close();

// 4. End to end as svc_dati_area_prova: dry run (no data change), publication refused without authorization, then authorized.
await admin`delete from public.runtime_records where tenant_id = ${AREA} and collection <> 'companies'`;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const docs = [["2026Q2", capacityPdf("3,619")], ["2026Q3", capacityPdf("3,197")], ["2026Q4", capacityPdf("3,423")], ["2027Q1", capacityPdf("2,462")], ["2026Q2", tidePdf("1,0500000")], ["2026Q3", tidePdf("1,0501000")], ["2026Q4", tidePdf("0,9888000")], ["2027Q1", tidePdf("0,5301000")]];
const AUTH = docs.map(([quarter, bytes]) => `${quarter}:${sha(bytes).slice(0, 16)}`).join(",");
const request = (job) => new Request(`https://servizio.example/api/run?job=${job}`, { headers: { authorization: `Bearer ${SECRET}` } });
const run = async (job, now, extra = {}) => { const response = await handle(request(job), { CRON_SECRET: SECRET, ...ENV, ...extra }, { fetchImpl: ternaSite(), now: () => now, sleep: async () => undefined }); return { status: response.status, body: await response.json() }; };
const areaData = () => fingerprint(`tenant_id = '${AREA}' and collection <> 'companies'`);
const empty = await areaData();
const dry = await run(TEST_AREA_TERNA_JOB, "2026-12-21T04:10:00.000Z");
assert.equal(dry.status, 200, JSON.stringify(dry.body));
assert.equal(dry.body.result, "DRY_RUN_READY", JSON.stringify(dry.body.errors));
assert.equal(dry.body.plan.values.length, 12);
assert.deepEqual(await areaData(), empty, "prova a vuoto: nessun dato");
const refusedPublication = await run(TEST_AREA_TERNA_PUBLISH_JOB, "2026-12-21T04:30:00.000Z");
assert.equal(refusedPublication.status, 409);
assert.deepEqual(await areaData(), empty);
const published = await run(TEST_AREA_TERNA_PUBLISH_JOB, "2026-12-21T04:30:00.000Z", { OFFICIAL_DATA_TEST_AREA_TERNA_PUBLISH: AUTH });
assert.equal(published.body.result, "PUBLISHED", JSON.stringify(published.body.errors));
assert.equal(published.body.published.length, 12);
assert.equal((await admin`select count(*)::int n from public.runtime_records where tenant_id = ${AREA} and collection = 'regulatory-values'`)[0].n, 12);
const again = await run(TEST_AREA_TERNA_JOB, "2026-12-22T04:10:00.000Z");
assert.equal(again.body.result, "NOTHING_TO_PUBLISH");
assert.deepEqual(await fingerprint(`tenant_id <> '${AREA}' and collection not like 'official-service-%'`), othersBefore, "Piattaforma ed Energia Priva identiche");
assert.equal((await readFile("services/dati-ufficiali/sql/20261221130000_servizio_area_prova.sql", "utf8")).includes("password '<"), true, "no real password in the migration");
console.log("DB_END_TO_END=PASS");

await admin.unsafe("alter role svc_dati_area_prova nologin");
await admin.end();
console.log("official-data-service-test-area-terna.postgres: OK");
