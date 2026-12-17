import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handle, SCHEDULE, TEST_AREA_PUN_JOB, TEST_AREA_PUN_PUBLISH_JOB, TEST_AREA_PUN_WRITES, testAreaPunBackend } from "../services/dati-ufficiali/src/handler.ts";
import { createServiceStore, memoryBackend } from "../services/dati-ufficiali/src/store.ts";
import { createOfficialFetch } from "../services/dati-ufficiali/src/official-fetch.ts";
import { runGmeJob } from "../services/dati-ufficiali/src/gme/job.ts";
import { syntheticGmeBandsPdf } from "./fixtures/official-monitor/synthetic-gme-bands-pdf.mjs";
import { syntheticGmeNewsletterPdf } from "./fixtures/official-data-service/synthetic-gme-newsletter-pdf.mjs";
import { PUN_INDEX_SOURCE_NOT_CONFIGURED } from "../app/lib/market/pun-index-source.ts";
import { syntheticGmePunopPdf } from "./fixtures/official-data-service/synthetic-gme-punop-pdf.mjs";
import { GME_PUNOP_300_PAGE } from "../services/dati-ufficiali/src/gme/punop.ts";

/**
 * Tony (15/12/2026, «PUN Index mensile solo nell'Area di Prova»): the official data service acquires the PUN Index GME monthly value
 * from the Newsletter (Tabella 1) and the F1/F2/F3 from "Prezzo medio per fasce", and publishes them ONLY to tenant_area-prova,
 * fixed and verified on the server. Energia Priva, the platform and any other company are never written, not even by a direct
 * call; nothing is scheduled; the 300/05 parameter stays a separate series. Synthetic GME documents; no network, no Supabase.
 * Tony (17/12/2026, regola definitiva): no source is authorised for the monthly PUN Index GME (Newsletter removed, no exception).
 * A month is published in the Area di Prova only with the PUN Index AND F1/F2/F3 (16/12/2026): today nothing is ever written,
 * the month is INCOMPLETE with PUN_INDEX_SOURCE_NOT_CONFIGURED; the bands and 300/05 documents are conserved on publication.
 * The synthetic site still serves a newsletter, to prove that it is never asked for.
 */
const SECRET = "segreto-di-prova-0123456789";
const NOW = "2026-12-15T10:00:00.000Z";
const TEST_AREA = "tenant_area-prova";
const CLIENT = "tenant_energia-priva";
const PLATFORM = "tenant_piattaforma";
const PAGE = "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce";
const BANDS = "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/20261201PrezzomedioperfasceNovembre2026.pdf";
const NEWSLETTER = "https://www.mercatoelettrico.org/Portals/0/Documents/Newsletter/20261215Newsletter.pdf";
const link = `<a href="/Portals/0/Documents/it-IT/20261201PrezzomedioperfasceNovembre2026.pdf">Prezzo medio per fasce - Novembre 2026</a>`;
const bandsPdf = syntheticGmeBandsPdf({ month: "Novembre 2026", f1: "120,10", f2: "130,20", f3: "110,30", hours: [231, 198, 291] });
const newsletterPdf = syntheticGmeNewsletterPdf({ number: "209", issueMonth: "DICEMBRE 2026", reportMonth: "Novembre 2026", baseload: "119,57", prose: "119,57" });

// Parameter art. 5.2 delib. ARERA 300/05, November 2026 (published by GME from 01/12/2026): its own page and PDF. Synthetic value.
const PUNOP_PDF = "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/20261201Indice%205.2%20delibera%20ARERA%20300.05%20-%20Novembre%202026.pdf";
const punopPage = `<html><h1>Prezzo medio delibera 300/05</h1><a href="${PUNOP_PDF.replace("https://gme.mercatoelettrico.org", "")}">Prezzo medio delibera ARERA 300/05 - Novembre 2026</a></html>`;
const punopPdf = syntheticGmePunopPdf({ month: "Novembre 2026", label: "PUNopNov2026", value: "118,44" });
const newsletterAsked = [];
const fetchImpl = async (url, init = {}) => {
  if (/Newsletter/i.test(url)) newsletterAsked.push(url);
  if (url === GME_PUNOP_300_PAGE) return new Response(punopPage, { headers: { "content-type": "text/html" } });
  if (url === PUNOP_PDF) return (init.method ?? "GET") === "HEAD" ? new Response(null, { headers: { "content-type": "application/pdf" } }) : new Response(punopPdf, { headers: { "content-type": "application/pdf" } });
  if (url === PAGE) return new Response(`<html><body>${link}</body></html>`, { headers: { "content-type": "text/html" } });
  const file = url === BANDS ? bandsPdf : url === NEWSLETTER ? newsletterPdf : null;
  if (!file) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
  if ((init.method ?? "GET") === "HEAD") return new Response(null, { headers: { "content-type": "application/pdf" } });
  return new Response(file, { headers: { "content-type": "application/pdf" } });
};
const clientPun = { archiveId: "gme-pun-2026-11", tenantId: CLIENT, marker: "non toccare" };
const seed = (kind = "PROVA") => [
  { collection: "companies", tenantId: PLATFORM, recordId: TEST_AREA, payload: { tenantId: TEST_AREA, name: "Area di Prova", kind } },
  { collection: "companies", tenantId: PLATFORM, recordId: "company-energia-priva", payload: { tenantId: CLIENT, name: "Energia Priva" } },
  { collection: "official-alerts", tenantId: PLATFORM, recordId: "alert-esistente", payload: clientPun },
];
const ENV = { CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: CLIENT, OFFICIAL_DATA_TEST_AREA_PUN: "publish" };
const request = (query) => new Request(`https://servizio.example/api/run?${query}`, { headers: { authorization: `Bearer ${SECRET}` } });
async function call(query, env = ENV, backend = memoryBackend(seed())) {
  const response = await handle(request(query), env, { backend, fetchImpl, now: () => NOW, sleep: async () => undefined });
  return { response, body: await response.json(), backend };
}
const pun = (backend, tenantId) => [...backend.rows.values()].filter((row) => row.collection === "market-archives" && row.tenantId === tenantId).map((row) => row.payload);

// 1. Publication (Tony 17/12/2026 14:47Z): November 2026 is published in the Area di Prova with the official F1/F2/F3 bands alone;
// the PUN Index stays «Fonte non configurata» (no monthly value, no substitute); the documents of the authorised series (bands,
// 300/05) are conserved as documents of the service; the 300/05 never enters the PUN archive; the newsletter is never downloaded.
{
  const { response, body, backend } = await call(`job=${TEST_AREA_PUN_PUBLISH_JOB}`);
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.mode, "PUBLISH"); assert.equal(body.tenant, TEST_AREA);
  const november = body.months.find((m) => m.month === "2026-11");
  assert.equal(november.state, "PUBLISHED", JSON.stringify(november)); assert.equal(november.monthly, null);
  assert.ok(november.errors.includes(PUN_INDEX_SOURCE_NOT_CONFIGURED));
  assert.deepEqual([november.bands.f1, november.bands.f2, november.bands.f3], [120.1, 130.2, 110.3], "F1/F2/F3 letti dal PDF fasce");
  const published = pun(backend, TEST_AREA);
  assert.equal(published.length, 1, "un solo archivio PUN di novembre nell'Area di Prova");
  const archive = published[0];
  assert.equal(archive.month, "2026-11"); assert.equal(archive.status, "APPROVED");
  assert.equal(archive.record.monthly, undefined, "PUN Index non pubblicato: nessun valore mensile né sostituto");
  assert.deepEqual([archive.record.f1.value, archive.record.f2.value, archive.record.f3.value], [120.1, 130.2, 110.3]);
  assert.equal(archive.record.source.sourceId, "GME_PREZZO_MEDIO_FASCE"); assert.deepEqual(Object.keys(archive.record.officialComponents), ["bands"], "solo la componente fasce");
  assert.match(archive.record.officialComponents.bands.sha256, /^[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(archive).includes("300_05"), "il 300/05 non entra nell'archivio PUN");
  assert.deepEqual(pun(backend, CLIENT), []); assert.deepEqual(pun(backend, PLATFORM), []);
  for (const write of backend.writes) assert.equal(TEST_AREA_PUN_WRITES[write.collection], write.tenantId, `scrittura ammessa: ${write.collection}/${write.tenantId}`);
  assert.ok(!backend.writes.some((write) => write.collection === "official-alerts" || write.collection === "official-checks"), "monitor della piattaforma non scritto");
  const documents = [...backend.rows.values()].filter((row) => row.collection === "official-service-documents").map((row) => row.payload.kind).sort();
  assert.deepEqual(documents, ["GME_ARERA_300_05_PDF", "GME_PUN_BANDS_PDF"], "solo le due fonti autorizzate: fasce e 300/05");
  const punop = november.punop;
  assert.equal(punop.seriesId, "ARERA_300_05_ART_5_2"); assert.equal(punop.value, 118.44); assert.equal(punop.unit, "EUR_PER_MWH"); assert.equal(punop.label, "PUNopNov2026");
  assert.equal(punop.url, PUNOP_PDF); assert.match(punop.sha256, /^[a-f0-9]{64}$/); assert.ok(punop.conserved, "PDF 300/05 conservato");
  assert.deepEqual(newsletterAsked, [], "la Newsletter non viene mai scaricata");
  // A second publication with the same documents writes nothing new: no duplicate, approved version unchanged.
  const before = JSON.stringify(pun(backend, TEST_AREA));
  const again = await handle(request(`job=${TEST_AREA_PUN_PUBLISH_JOB}`), ENV, { backend, fetchImpl, now: () => NOW, sleep: async () => undefined });
  const againBody = await again.json();
  assert.equal(againBody.months.find((m) => m.month === "2026-11").state, "UNCHANGED", JSON.stringify(againBody.months));
  assert.equal(JSON.stringify(pun(backend, TEST_AREA)), before, "nessun duplicato");
}
console.log("TEST_AREA_PUN_PUBLISHED_ONLY_TO_THE_TEST_AREA=PASS");

// 2. Tony 17/12/2026: «Prova a vuoto PUN» is ALWAYS a dry run, even with the switch on, and writes only the service's own lease
// and run report (the history of the Control Room), never data or documents. The publication is a separate command that is
// refused, before any read or write, while the switch is off.
const onlyServiceRecords = (backend) => backend.writes.every((write) => write.tenantId === PLATFORM && (write.collection === "official-service-runs" || write.collection === "official-service-locks"));
{
  const { body, backend } = await call(`job=${TEST_AREA_PUN_JOB}`, { CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: CLIENT, OFFICIAL_DATA_SERVICE_MODE: "publish" });
  assert.equal(body.mode, "DRY_RUN", "la modalità publish generale non basta"); assert.ok(onlyServiceRecords(backend), JSON.stringify(backend.writes));
  assert.ok(body.months.some((month) => month.month === "2026-11" && month.state === "READY_DRY_RUN" && month.monthly === null && month.bands?.f1 === 120.1), "la prova a vuoto mostra le fasce pubblicabili e il PUN Index «Fonte non configurata»");
  const dryPunop = body.months.find((month) => month.month === "2026-11").punop;
  assert.equal(dryPunop.value, 118.44, "300/05 visibile nella prova a vuoto"); assert.equal(dryPunop.conserved, null, "prova a vuoto: nulla conservato");
}
for (const env of [ENV, { ...ENV, OFFICIAL_DATA_SERVICE_MODE: "publish" }]) {
  const { response, body, backend } = await call(`job=${TEST_AREA_PUN_JOB}`, env);
  assert.equal(response.status, 200, JSON.stringify(body)); assert.equal(body.mode, "DRY_RUN", "la prova a vuoto non pubblica mai, nemmeno con l'interruttore acceso");
  assert.ok(onlyServiceRecords(backend), JSON.stringify(backend.writes)); assert.deepEqual(pun(backend, TEST_AREA), []);
  assert.ok(body.months.some((month) => month.month === "2026-11" && month.state === "READY_DRY_RUN"));
}
for (const env of [{ CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: CLIENT }, { CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: CLIENT, OFFICIAL_DATA_SERVICE_MODE: "publish" }, { ...ENV, OFFICIAL_DATA_TEST_AREA_PUN: "PUBLISH" }, { ...ENV, OFFICIAL_DATA_TEST_AREA_PUN: "1" }]) {
  const calls = [];
  const backend = memoryBackend(seed());
  const response = await handle(request(`job=${TEST_AREA_PUN_PUBLISH_JOB}`), env, { backend, fetchImpl: async (url, init) => { calls.push(url); return fetchImpl(url, init); }, now: () => NOW, sleep: async () => undefined });
  const body = await response.json();
  assert.equal(response.status, 409, JSON.stringify(body)); assert.equal(body.error, "TEST_AREA_PUBLISH_SWITCH_OFF");
  assert.deepEqual(backend.writes, [], "interruttore spento: nessuna scrittura"); assert.deepEqual(calls, [], "interruttore spento: nessun download");
}
console.log("TEST_AREA_PUN_DRY_RUN_ALWAYS_AND_PUBLISH_NEEDS_SWITCH=PASS");

// 2b. Tony 17/12/2026: without the F1/F2/F3 bands nothing is written, in the dry run and with the switch; no other series takes
// their place.
for (const missing of [BANDS]) {
  const partialFetch = async (url, init = {}) => url === missing ? new Response("not found", { status: 404, headers: { "content-type": "text/html" } }) : fetchImpl(url, init);
  for (const env of [ENV, { CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: CLIENT }]) {
    const backend = memoryBackend(seed());
    const response = await handle(request(`job=${env.OFFICIAL_DATA_TEST_AREA_PUN ? TEST_AREA_PUN_PUBLISH_JOB : TEST_AREA_PUN_JOB}`), env, { backend, fetchImpl: partialFetch, now: () => NOW, sleep: async () => undefined });
    const body = await response.json();
    assert.equal(response.status, 200, JSON.stringify(body));
    const november = body.months.find((month) => month.month === "2026-11");
    // A bands PDF linked but not downloadable is an anomaly (FAILED); no other series takes its place. Nothing written.
    assert.equal(november.state, "FAILED", `${missing} ${env.OFFICIAL_DATA_TEST_AREA_PUN ?? "dry"}: ${JSON.stringify(november.errors)}`);
    assert.deepEqual(pun(backend, TEST_AREA), [], "nessun mese parziale scritto");
    assert.ok(!backend.writes.some((write) => write.collection === "market-archives"));
  }
}
console.log("TEST_AREA_PUN_ONLY_FULLY_DOCUMENTED_MONTHS=PASS");

// 2c. Approved data are never changed: a version already approved in the Area di Prova (with an archived monthly value) stays as it
// is, no duplicate, no bands-only version over it.
{
  const approvedNovember = { collection: "market-archives", tenantId: TEST_AREA, recordId: "gme-pun-2026-11", payload: { archiveId: "gme-pun-2026-11", tenantId: TEST_AREA, vector: "EE", index: "PUN", month: "2026-11", status: "APPROVED", approvals: [], history: [], record: { schemaVersion: 1, recordId: "gme-pun-2026-11", version: "1", parentVersionId: null, tenantId: TEST_AREA, recordType: "MONTHLY_MARKET_DATA", vector: "EE", index: "PUN", month: "2026-11", monthly: { value: 119.57, currency: "EUR", unit: "EUR_PER_MWH" }, f1: { value: 120.1, currency: "EUR", unit: "EUR_PER_MWH" }, f2: { value: 130.2, currency: "EUR", unit: "EUR_PER_MWH" }, f3: { value: 110.3, currency: "EUR", unit: "EUR_PER_MWH" }, source: { sourceId: "GME_NEWSLETTER_PUN_INDEX" }, approval: { status: "APPROVED" }, effectiveFrom: "2026-11-01", effectiveTo: "2026-12-01" } } };
  const backend = memoryBackend([...seed(), approvedNovember]);
  const before = JSON.stringify(pun(backend, TEST_AREA));
  const rerun = await handle(request(`job=${TEST_AREA_PUN_PUBLISH_JOB}`), ENV, { backend, fetchImpl, now: () => "2026-12-15T12:00:00.000Z", sleep: async () => undefined });
  assert.equal(rerun.status, 200);
  assert.equal(JSON.stringify(pun(backend, TEST_AREA)), before, "versione approvata invariata, nessun duplicato");
  assert.ok(!backend.writes.some((write) => write.collection === "market-archives"));
}
console.log("TEST_AREA_PUN_APPROVED_UNCHANGED_AND_NOVEMBER_DOCUMENTS_CONSERVED=PASS");

// 3. Direct calls cannot choose a tenant, a month or another destination.
for (const query of [TEST_AREA_PUN_JOB, TEST_AREA_PUN_PUBLISH_JOB].flatMap((job) => [`job=${job}&tenant=${CLIENT}`, `job=${job}&tenantId=${CLIENT}`, `job=${job}&month=2026-11`, `job=${job}&scope=arera`])) {
  const { response, body, backend } = await call(query);
  assert.equal(response.status, 400, query); assert.equal(body.error, "TEST_AREA_REQUEST_INVALID", query); assert.deepEqual(backend.writes, [], query);
}
// The Area di Prova must exist as a company of kind PROVA on the server.
for (const backend of [memoryBackend(seed().filter((item) => item.recordId !== TEST_AREA))]) {
  const { body } = await call(`job=${TEST_AREA_PUN_PUBLISH_JOB}`, ENV, backend);
  assert.equal(body.outcome, "FAILED"); assert.equal(body.error, "TEST_AREA_NOT_READY");
  assert.ok(!backend.writes.some((write) => write.collection === "market-archives"), "nulla pubblicato senza Area di Prova");
}
// The store guard refuses any write outside the Area di Prova, whatever the code asks.
{
  const backend = memoryBackend(seed());
  const store = createServiceStore(testAreaPunBackend(backend));
  for (const tenantId of [CLIENT, PLATFORM, "tenant_altra-azienda"]) {
    await assert.rejects(store.writable("market-archives").append({ tenantId, recordId: "gme-pun-2026-11", payload: {} }), /TEST_AREA_WRITE_FORBIDDEN/, tenantId);
  }
  for (const collection of ["official-alerts", "official-checks", "regulatory-values", "audit-events"]) {
    await assert.rejects(store.writable(collection).append({ tenantId: TEST_AREA, recordId: "x", payload: {} }), /TEST_AREA_WRITE_FORBIDDEN/, collection);
  }
  assert.deepEqual(backend.writes, []);
  // The job itself refuses any tenant list other than the Area di Prova alone.
  const official = createOfficialFetch({ fetchImpl, now: () => NOW, sleep: async () => undefined });
  for (const tenants of [[CLIENT], [TEST_AREA, CLIENT], [PLATFORM, TEST_AREA], []]) {
    await assert.rejects(runGmeJob({ store, fetcher: official.fetch, recorded: official.recorded, tenants, now: NOW, mode: "PUBLISH", nextCheckAt: NOW, testAreaOnly: true }), /TEST_AREA_RUN_SCOPE_INVALID/, JSON.stringify(tenants));
  }
}
// Like the real database (servizio_dati): company records are not readable by the service (SERVIZIO_COLLEZIONE_NEGATA), only the
// identifiers of the registered companies. The job must work with those alone (Prova a vuoto PUN, 15/12/2026 15:26Z).
{
  const base = memoryBackend(seed());
  const forbidden = [];
  const database = {
    get: async (collection, tenantId, recordId) => { if (collection === "companies") { forbidden.push(recordId); throw new Error("SERVIZIO_COLLEZIONE_NEGATA"); } return base.get(collection, tenantId, recordId); },
    list: async (collection, tenantId) => collection === "companies" ? (tenantId === PLATFORM ? [TEST_AREA, CLIENT].map((t) => ({ schemaVersion: 1, recordId: `azienda-${t}`, tenantId, version: 1, createdAt: NOW, updatedAt: NOW, payload: { tenantId: t } })) : []) : base.list(collection, tenantId),
    write: (collection, input, appendOnly) => base.write(collection, input, appendOnly),
  };
  const { response, body } = await call(`job=${TEST_AREA_PUN_PUBLISH_JOB}`, ENV, database);
  assert.equal(response.status, 200, JSON.stringify(body)); assert.equal(body.tenant, TEST_AREA);
  assert.deepEqual(pun(base, TEST_AREA).map((item) => [item.month, item.record.monthly]), [["2026-11", undefined]], "solo le fasce di novembre, nessun PUN Index");
  assert.deepEqual(pun(base, CLIENT), []);
  // The dry run (no switch) with the same database: it runs, reads no forbidden collection and writes no PUN.
  const dryBase = memoryBackend(seed());
  const dry = { ...database, get: async (collection, tenantId, recordId) => { if (collection === "companies") { forbidden.push(recordId); throw new Error("SERVIZIO_COLLEZIONE_NEGATA"); } return dryBase.get(collection, tenantId, recordId); }, write: (collection, input, appendOnly) => dryBase.write(collection, input, appendOnly) };
  const dryRun = await call(`job=${TEST_AREA_PUN_JOB}`, { CRON_SECRET: SECRET, OFFICIAL_DATA_TENANT_IDS: CLIENT }, dry);
  assert.equal(dryRun.response.status, 200, JSON.stringify(dryRun.body)); assert.equal(dryRun.body.mode, "DRY_RUN"); assert.notEqual(dryRun.body.outcome, "FAILED", JSON.stringify(dryRun.body.errors));
  assert.ok(dryRun.body.months.some((month) => month.month === "2026-11" && month.state === "READY_DRY_RUN" && month.bands?.f1 === 120.1), "la prova a vuoto legge i documenti GME autorizzati");
  assert.ok(!dryBase.writes.some((write) => write.collection === "market-archives"), "nessuna scrittura PUN nella prova a vuoto");
  assert.deepEqual(forbidden, [], "nessuna lettura vietata di companies");
  // A company list without the Area di Prova (only commercial companies): refused before any GME download.
  const onlyClients = { ...database, list: async (collection, tenantId) => collection === "companies" ? [{ schemaVersion: 1, recordId: `azienda-${CLIENT}`, tenantId, version: 1, createdAt: NOW, updatedAt: NOW, payload: { tenantId: CLIENT } }] : base.list(collection, tenantId) };
  const refused = await call(`job=${TEST_AREA_PUN_PUBLISH_JOB}`, ENV, onlyClients);
  assert.equal(refused.body.error, "TEST_AREA_NOT_READY"); assert.equal(refused.body.downloads, undefined);
}
console.log("TEST_AREA_PUN_NO_OTHER_TENANT_EVEN_BY_DIRECT_CALL=PASS");

// 4. Never scheduled; the switch of the Area di Prova does not reach the ordinary jobs.
{
  assert.ok(!(TEST_AREA_PUN_JOB in SCHEDULE) && !(TEST_AREA_PUN_PUBLISH_JOB in SCHEDULE), "non pianificati");
  for (const file of ["services/dati-ufficiali/schedule.json", "services/dati-ufficiali/vercel.json"]) assert.ok(!(await readFile(file, "utf8")).includes(TEST_AREA_PUN_JOB), `assenti dai cron: ${file}`);
  // The ordinary GME job keeps its own mode: the switch of the Area di Prova does not make it publish.
  const ordinary = await call("job=gme");
  assert.equal(ordinary.body.mode, "DRY_RUN"); assert.ok(!ordinary.backend.writes.some((write) => write.collection === "market-archives"), "il lavoro ordinario non pubblica");
  // A ready-made store would bypass the guard: refused.
  const unguarded = await handle(request(`job=${TEST_AREA_PUN_PUBLISH_JOB}`), ENV, { store: createServiceStore(memoryBackend(seed())), fetchImpl, now: () => NOW, sleep: async () => undefined });
  assert.equal(unguarded.status, 500); assert.equal((await unguarded.json()).error, "TEST_AREA_STORE_UNGUARDED");
}
console.log("TEST_AREA_PUN_NOT_SCHEDULED=PASS");
assert.deepEqual(newsletterAsked, [], "la Newsletter non viene mai scaricata");
console.log("official data service, Area di Prova PUN: PASS");
