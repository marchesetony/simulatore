import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createServiceStore, memoryBackend, WRITABLE_COLLECTIONS } from "../services/dati-ufficiali/src/store.ts";
import { handle, SCHEDULE, AUDIT_MONTHS } from "../services/dati-ufficiali/src/handler.ts";
import { GME_SOURCE_PAGES } from "../services/dati-ufficiali/src/gme/job.ts";
import { PUN_INDEX_SOURCE_NOT_CONFIGURED } from "../app/lib/market/pun-index-source.ts";
import { nextMonthlyRun } from "../services/dati-ufficiali/src/status.ts";
import { assertOfficialUrl, createOfficialFetch } from "../services/dati-ufficiali/src/official-fetch.ts";
import { conservedBytes } from "../services/dati-ufficiali/src/documents.ts";
import { RegulatoryApprovalDomainService, OFFICIAL_DATA_SERVICE_PRINCIPAL } from "../app/lib/regulatory-approval-domain.ts";
import { syntheticGmeBandsPdf } from "./fixtures/official-monitor/synthetic-gme-bands-pdf.mjs";
import { syntheticGmeNewsletterPdf } from "./fixtures/official-data-service/synthetic-gme-newsletter-pdf.mjs";

/**
 * Tony (21/11/2026, "Automazione GME/ARERA/Terna — servizio Vercel indipendente", opzione A): the official data service
 * downloads, checks, conserves, versions and publishes official data by itself, with a dedicated technical identity and only
 * on the official data collections. GME monthly value (newsletter, Tabella 1) and F1/F2/F3 ("Prezzo medio per fasce" PDF) are
 * distinct series from distinct conserved documents; nothing is derived; nothing is published unless every check passes;
 * May 2026 becomes a new version and the rejected one stays as it is; June–October are only audited. Synthetic documents and
 * archive; no network, no Supabase.
 * Tony (17/12/2026, regola definitiva, nessuna eccezione nemmeno agosto 2026): the only authorised GME sources are «Prezzo medio
 * per fasce» (F1/F2/F3) and «Prezzo medio delibera 300/05» (PUNop). The Newsletter (Tabella 1, Grafico 1) is never downloaded nor
 * reused; the monthly PUN Index GME is «Fonte non configurata» (PUN_INDEX_SOURCE_NOT_CONFIGURED) and no series takes its place.
 * The synthetic site still serves the newsletters, to prove that the service never asks for them.
 */
const NOW = "2026-11-21T05:20:00.000Z";
assert.equal(SCHEDULE.regulatory.cron, "40 3 8 * *");
assert.equal(nextMonthlyRun("2026-12-01T14:00:00.000Z", 8, 3, 40), "2026-12-08T03:40:00.000Z");
assert.equal(nextMonthlyRun("2026-12-08T03:40:00.000Z", 8, 3, 40), "2027-01-08T03:40:00.000Z");
const SECRET = "test-cron-secret-0123456789";
const ENV = { CRON_SECRET: SECRET, OFFICIAL_DATA_SERVICE_MODE: "publish", OFFICIAL_DATA_TENANT_IDS: "tenant_energia-priva" };
const ZIP_SHA = "55a8e0fc7efe71ab4830a42991802415e0b03bc11fa434e444a59a9385a686a0";
const PAGE = "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce";
const BANDS_URL = (file) => `https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/${file}`;
const NL = (date) => `https://www.mercatoelettrico.org/Portals/0/Documents/Newsletter/${date}Newsletter.pdf`;
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const rate = (value) => ({ value, currency: "EUR", unit: "EUR_PER_MWH" });
const MONTHS_IT = { "2026-05": "Maggio 2026", "2026-06": "Giugno 2026", "2026-07": "Luglio 2026", "2026-08": "Agosto 2026", "2026-09": "Settembre 2026", "2026-10": "Ottobre 2026" };
const BAND_FILES = { "2026-05": "20260601PrezzomedioperfasceMaggio2026.pdf", "2026-06": "20260703PrezzomedioperfasceGiugno2026.pdf", "2026-07": "20260803PrezzomedioperfasceLuglio2026.pdf", "2026-08": "20260902PrezzomedioperfasceAgosto2026.pdf", "2026-09": "20260930PrezzomedioperfasceSettembre2026.pdf", "2026-10": "20261103PrezzomedioperfasceOttobre2026.pdf" };
const HOURS = { "2026-05": [220, 180, 344], "2026-06": [220, 196, 304], "2026-07": [253, 207, 284], "2026-08": [220, 192, 332], "2026-09": [242, 198, 280], "2026-10": [242, 198, 305] };
const BANDS = { "2026-05": ["107,17", "131,44", "120,81"], "2026-06": ["125,76", "151,70", "127,24"], "2026-07": ["150,10", "170,22", "155,31"], "2026-08": ["175,40", "190,11", "178,25"], "2026-09": ["201,15", "222,40", "203,10"], "2026-10": ["226,30", "241,05", "228,80"] };
const MONTHLY = { "2026-05": "119,35", "2026-06": "132,50", "2026-07": "157,04", "2026-08": "180,00", "2026-09": "207,54", "2026-10": "230,82" };
const NEWSLETTER_DATES = { "2026-05": "20260615", "2026-06": "20260714", "2026-07": "20260810", "2026-08": "20260915", "2026-09": "20261014", "2026-10": "20261116" };
const num = (text) => Number(text.replace(",", "."));

/** The GME site as seen by the service: bands page with links, bands PDFs, newsletters; everything else 404. */
function gmeSite(overrides = {}) {
  const calls = [];
  const files = new Map();
  const pageLinks = Object.entries(BAND_FILES).map(([month, file]) => `<a href="/Portals/0/Documents/it-IT/${file}">Prezzo medio per fasce - ${MONTHS_IT[month]}</a>`).join("");
  files.set(PAGE, { body: new TextEncoder().encode(`<html><body>${overrides.pageLinks ?? pageLinks}</body></html>`), type: "text/html" });
  for (const [month, file] of Object.entries(BAND_FILES)) {
    const [f1, f2, f3] = BANDS[month];
    files.set(BANDS_URL(file), { body: syntheticGmeBandsPdf({ month: MONTHS_IT[month], f1, f2, f3, hours: HOURS[month] }), type: "application/pdf" });
  }
  // As GME published them: n. 204 May … n. 206 July, no issue on August, n. 207 September (with August in Grafico 1), n. 208 October.
  for (const [month, date] of Object.entries(NEWSLETTER_DATES)) {
    if (month === "2026-08") continue;
    const number = { "2026-05": "204", "2026-06": "205", "2026-07": "206", "2026-09": "207", "2026-10": "208" }[month];
    const september = month === "2026-09" ? { prose: MONTHLY[month], chartLines: ["(+27,54 EUR/MWh su agosto)", "set ott nov dic gen feb mar apr mag giu lug ago set", `${MONTHLY["2026-07"]} 180,00 ${MONTHLY[month]}`] } : { prose: MONTHLY[month] };
    files.set(NL(date), { body: syntheticGmeNewsletterPdf({ number, reportMonth: MONTHS_IT[month], baseload: MONTHLY[month], ...september }), type: "application/pdf" });
  }
  for (const [url, value] of Object.entries(overrides.files ?? {})) { if (value === null) files.delete(url); else files.set(url, value); }
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET" });
    if (overrides.status?.[url]) return new Response("errore", { status: overrides.status[url] });
    const file = files.get(url);
    if (!file) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    if ((init.method ?? "GET") === "HEAD") return new Response(null, { status: 200, headers: { "content-type": file.type } });
    return new Response(file.body, { status: 200, headers: { "content-type": file.type } });
  };
  return { fetchImpl, calls, files };
}

const archive = (tenantId, archiveId, month, version, status, values, source, by = "market-regulatory-auto-refresh") => ({
  collection: "market-archives", tenantId, recordId: archiveId, payload: {
    archiveId, tenantId, vector: "EE", index: "PUN", month, status, createdAt: "2026-10-22T16:09:02.017Z", updatedAt: "2026-11-02T08:19:48.037Z", approvals: [],
    history: [{ eventId: `e-${archiveId}`, type: "CREATED", tenantId, recordId: archiveId, at: "2026-10-22T16:09:02.017Z", actor: by, reason: null }],
    record: { schemaVersion: 1, recordId: archiveId, version: String(version), parentVersionId: null, tenantId, recordType: "MONTHLY_MARKET_DATA", vector: "EE", index: "PUN", month, ...values, source, approval: status === "APPROVED" ? { status, reviewer: by, reviewedAt: "2026-11-06T16:38:00.000Z", decisionId: `d-${archiveId}` } : { status, reason: "PUN_RETENTION_5_MONTHS" }, publicationDate: null, effectiveFrom: `${month}-01`, effectiveTo: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 1)).toISOString().slice(0, 10) },
  },
});
const zipSource = { sourceId: "GME_MGP_ANNUAL_ARCHIVE", name: "GME MGP PUN Index GME PT15", url: "https://gme.mercatoelettrico.org/Home/Esiti/Elettricita/MGP/Statistiche/DatiStorici/moduleId/10874/controller/GmeDatiStoriciItem/action/DownloadFile?fileName=Anno2026.zip", authority: "GME", sourceType: "OFFICIAL", sourceSha256: ZIP_SHA };
/** The archive as on 21/11/2026: May v1 rejected (ZIP); June–October approved by the earlier automation, monthly derived. */
function seed({ augustMonthly = 180.0012 } = {}) {
  const legacy = (month, monthly) => archive("tenant_energia-priva", `gme-pun-${month}-v2`, month, 2, "APPROVED", { monthly: rate(monthly), f1: rate(num(BANDS[month][0])), f2: rate(num(BANDS[month][1])), f3: rate(num(BANDS[month][2])) }, { sourceId: "GME_PREZZO_MEDIO_FASCE", name: "GME Prezzo medio per fasce (mensile)", url: BANDS_URL(BAND_FILES[month]), authority: "GME", sourceType: "OFFICIAL", sourceSha256: "a".repeat(64) });
  return [
    archive("tenant_energia-priva", "gme-pun-2026-05", "2026-05", 1, "REJECTED", { monthly: rate(119.35125845766144), f1: rate(107.1740328522727), f2: rate(131.43756644444454), f3: rate(120.8147880959298) }, zipSource),
    legacy("2026-06", 132.50647222222221), legacy("2026-07", 157.0391), legacy("2026-08", augustMonthly), legacy("2026-09", 207.54125), legacy("2026-10", 230.8199),
    { collection: "companies", tenantId: "tenant_piattaforma", recordId: "company-energia-priva", payload: { tenantId: "tenant_energia-priva", name: "Energia Priva" } },
    { collection: "bills", tenantId: "tenant_energia-priva", recordId: "bill-1", payload: { untouched: true } },
    { collection: "cte-records", tenantId: "tenant_energia-priva", recordId: "cte-1", payload: { untouched: true } },
  ];
}
const request = (job, secret = SECRET, method = "GET") => new Request(`https://servizio.example/api/run?job=${job}`, { method, headers: secret ? { authorization: `Bearer ${secret}` } : {} });
const run = async (job, backend, site, env = ENV, now = NOW) => {
  const response = await handle(request(job), env, { backend, fetchImpl: site.fetchImpl, now: () => now, sleep: async () => undefined });
  return { status: response.status, body: await response.json() };
};
const pun = (backend, tenantId, month) => [...backend.rows.values()].filter((row) => row.collection === "market-archives" && row.tenantId === tenantId && row.payload.month === month).map((row) => row.payload).sort((a, b) => Number(a.record.version) - Number(b.record.version));
const rows = (backend, collection) => [...backend.rows.values()].filter((row) => row.collection === collection);

const newsletterCalls = (site) => site.calls.filter((call) => /Newsletter/i.test(call.url));

// 1. Guard: only the official data collections, no delete, append-only documents and runs.
{
  const store = createServiceStore(memoryBackend());
  for (const forbidden of ["bills", "cte-records", "proposals", "calculations", "comparisons", "foundation-memberships", "customers", "offers", "companies"]) assert.throws(() => store.writable(forbidden), /SERVICE_COLLECTION_NOT_WRITABLE/, forbidden);
  assert.throws(() => store.readOnly("bills"), /SERVICE_COLLECTION_FORBIDDEN/);
  const documents = store.writable("official-service-documents");
  assert.equal(typeof documents.delete, "undefined");
  await documents.append({ tenantId: "tenant_piattaforma", recordId: "d1", payload: {} });
  await assert.rejects(documents.put({ tenantId: "tenant_piattaforma", recordId: "d1", payload: {}, expectedVersion: 1 }), /APPEND_ONLY/);
  assert.ok(!WRITABLE_COLLECTIONS.some((name) => /bill|cte|proposal|customer|offer|calculation|comparison|membership|compan/.test(name)));
}

// 2. Only its own scheduled calls: secret, method, job.
{
  const backend = memoryBackend();
  assert.equal((await handle(request("gme", null), ENV, { backend })).status, 401);
  assert.equal((await handle(request("gme", "wrong-secret-0123456789"), ENV, { backend })).status, 401);
  assert.equal((await handle(request("gme"), { ...ENV, CRON_SECRET: "short" }, { backend })).status, 401, "a weak secret is refused");
  assert.equal((await handle(request("gme", SECRET, "POST"), ENV, { backend })).status, 405);
  assert.equal((await handle(request("delete-bills"), ENV, { backend })).status, 400);
  assert.equal(backend.writes.length, 0);
}

// 3. Only official hosts; redirects to another host refused.
{
  assert.throws(() => assertOfficialUrl("https://example.com/x.pdf"), /OFFICIAL_HOST_NOT_ALLOWED/);
  assert.throws(() => assertOfficialUrl("http://gme.mercatoelettrico.org/x.pdf"), /OFFICIAL_HOST_NOT_ALLOWED/);
  const official = createOfficialFetch({ fetchImpl: async () => new Response(null, { status: 302, headers: { location: "https://evil.example/x.pdf" } }), now: () => NOW, sleep: async () => undefined });
  await assert.rejects(official.fetch("https://gme.mercatoelettrico.org/a.pdf"), /OFFICIAL_HOST_NOT_ALLOWED/);
  let attempts = 0;
  const flaky = createOfficialFetch({ fetchImpl: async () => { attempts += 1; return new Response("x", { status: 503 }); }, now: () => NOW, sleep: async () => undefined });
  await assert.rejects(flaky.fetch("https://gme.mercatoelettrico.org/a.pdf"), /OFFICIAL_HTTP_503/);
  assert.equal(attempts, 3, "a 503 is retried a bounded number of times");
  attempts = 0;
  const missing = createOfficialFetch({ fetchImpl: async () => { attempts += 1; return new Response("x", { status: 404 }); }, now: () => NOW, sleep: async () => undefined });
  assert.equal((await missing.fetch("https://gme.mercatoelettrico.org/a.pdf")).status, 404);
  assert.equal(attempts, 1, "a 404 is not retried");
}

// 4. Authorised GME sources only: bands and 300/05. The newsletter reader no longer exists; no page is checked for the PUN Index.
{
  assert.equal(fs.existsSync(new URL("../services/dati-ufficiali/src/gme/newsletter.ts", import.meta.url)), false, "newsletter reader removed");
  assert.deepEqual(GME_SOURCE_PAGES.map((page) => page.url), ["https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce", "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioDel300"]);
  for (const file of fs.readdirSync(new URL("../services/dati-ufficiali/src/", import.meta.url), { recursive: true }).filter((name) => /\.ts$/.test(name))) {
    const text = fs.readFileSync(new URL(`../services/dati-ufficiali/src/${file}`, import.meta.url), "utf8");
    assert.ok(!/from\s+"[^"]*newsletter"/.test(text) && !/Documents\/Newsletter/.test(text), `${file}: no newsletter acquisition path`);
  }
}

// 5. Dry run (default mode): downloads and checks the bands, writes nothing; the monthly value is «Fonte non configurata».
{
  const backend = memoryBackend(seed()); const site = gmeSite();
  const before = structuredClone([...backend.rows.entries()]);
  const { status, body } = await run("gme", backend, site, { ...ENV, OFFICIAL_DATA_SERVICE_MODE: undefined });
  assert.equal(status, 200); assert.equal(body.mode, "DRY_RUN");
  const may = body.months.find((month) => month.month === "2026-05");
  assert.equal(may.state, "READY_DRY_RUN"); assert.deepEqual([may.bands.f1, may.bands.f2, may.bands.f3], [107.17, 131.44, 120.81]);
  assert.equal(may.monthly, null); assert.ok(may.errors.includes(PUN_INDEX_SOURCE_NOT_CONFIGURED));
  // June–October hold a monthly value computed by the earlier automation: no replacement is possible without an authorised source.
  for (const month of AUDIT_MONTHS) assert.equal(body.months.find((item) => item.month === month).state, "LEGACY_AUDIT", month);
  assert.deepEqual(newsletterCalls(site), [], "the newsletter is never downloaded");
  assert.deepEqual(backend.writes, [], "dry run: nothing written");
  for (const [key, row] of before) assert.deepEqual(backend.rows.get(key), row);
}

// 6. Publication: May 2026 = new version with F1/F2/F3 from the bands PDF only; no monthly value, no newsletter document.
const backend = memoryBackend(seed()); const site = gmeSite();
const rejectedBefore = structuredClone(pun(backend, "tenant_energia-priva", "2026-05")[0]);
const legacyBefore = Object.fromEntries(AUDIT_MONTHS.map((month) => [month, structuredClone(pun(backend, "tenant_energia-priva", month))]));
{
  const { status, body } = await run("gme", backend, site);
  assert.equal(status, 200); assert.equal(body.mode, "PUBLISH"); assert.equal(body.identity, OFFICIAL_DATA_SERVICE_PRINCIPAL);
  const may = pun(backend, "tenant_energia-priva", "2026-05");
  assert.equal(may.length, 2);
  assert.deepEqual(may[0], rejectedBefore, "the rejected version and its history stay exactly as they were");
  const v2 = may[1];
  assert.equal(v2.archiveId, "gme-pun-2026-05-v2"); assert.equal(v2.status, "APPROVED"); assert.equal(v2.record.parentVersionId, "gme-pun-2026-05");
  assert.deepEqual([v2.record.f1.value, v2.record.f2.value, v2.record.f3.value], [107.17, 131.44, 120.81]);
  assert.equal(v2.record.monthly, undefined, "no monthly PUN Index: source not configured, never derived from the bands");
  assert.equal(v2.record.officialComponents.monthly, undefined);
  assert.equal(v2.record.officialComponents.bands.sha256, sha(site.files.get(BANDS_URL(BAND_FILES["2026-05"])).body));
  assert.ok(!Object.keys(v2.record).some((key) => /300|punop/i.test(key)), "300/05 never in the PUN archive");
  for (const month of AUDIT_MONTHS) assert.deepEqual(pun(backend, "tenant_energia-priva", month), legacyBefore[month], `${month} untouched`);
  const documents = rows(backend, "official-service-documents").map((row) => row.payload);
  assert.ok(documents.some((doc) => doc.kind === "GME_PUN_BANDS_PDF" && doc.period === "2026-05"));
  assert.ok(!documents.some((doc) => /NEWSLETTER/.test(doc.kind)), "no newsletter conserved");
  for (const doc of documents) assert.equal(sha(conservedBytes(doc)), doc.sha256);
  const checks = rows(backend, "official-checks").map((row) => row.payload).filter((check) => check.period === "2026-05");
  assert.equal(checks.length, 1); assert.equal(checks[0].outcome, "ACQUIRED"); assert.match(checks[0].detail, /F1 107\.17 · F2 131\.44 · F3 120\.81/); assert.match(checks[0].detail, /PUN Index mensile: Fonte non configurata/);
  assert.ok(!rows(backend, "official-alerts").some((row) => row.payload.period === "2026-05" && row.payload.status === "OPEN"), "a source not configured is not an anomaly of the month");
  assert.deepEqual(newsletterCalls(site), []);
  assert.ok(!backend.writes.some((write) => /bill|cte|compan/.test(write.collection)));
}

// 7. Idempotent: the next day the same documents give no new version.
{
  const writesBefore = backend.writes.filter((write) => write.collection === "market-archives").length;
  const { body } = await run("gme", backend, site, ENV, "2026-11-22T05:20:00.000Z");
  assert.equal(body.months.find((month) => month.month === "2026-05").state, "UNCHANGED");
  assert.equal(backend.writes.filter((write) => write.collection === "market-archives").length, writesBefore);
  assert.equal(pun(backend, "tenant_energia-priva", "2026-05").length, 2);
}

// 8. A version approved earlier with a monthly value read from the newsletter keeps it as history: not changed, not superseded by a
// bands-only version, its conserved newsletter never reused.
{
  const earlier = memoryBackend(seed()); await run("gme", earlier, gmeSite());
  for (const [key, row] of earlier.rows) if (row.collection === "market-archives" && row.payload.archiveId === "gme-pun-2026-05-v2") {
    row.payload.record.monthly = rate(119.35);
    row.payload.record.officialComponents.monthly = { sourceId: "GME_NEWSLETTER", documentId: "svcdoc_old", url: NL("20260615"), sha256: "b".repeat(64), retrievedAt: NOW, newsletter: "204" };
    earlier.rows.set(key, row);
  }
  const before = structuredClone(pun(earlier, "tenant_energia-priva", "2026-05"));
  const later = gmeSite();
  const { body } = await run("gme", earlier, later, ENV, "2026-11-22T05:20:00.000Z");
  const may = body.months.find((month) => month.month === "2026-05");
  assert.equal(may.state, "UNCHANGED"); assert.equal(may.monthly, null);
  assert.deepEqual(pun(earlier, "tenant_energia-priva", "2026-05"), before, "approved data never changed");
  assert.deepEqual(newsletterCalls(later), []);
}

// 9. Checks that fail block publication and open an alert; nothing presumed.
{
  const down = memoryBackend(seed()); const siteDown = gmeSite({ status: { [BANDS_URL(BAND_FILES["2026-05"])]: 503 } });
  const { body } = await run("gme", down, siteDown);
  assert.equal(body.months.find((month) => month.month === "2026-05").state, "FAILED");
  assert.equal(siteDown.calls.filter((call) => call.url === BANDS_URL(BAND_FILES["2026-05"])).length, 3, "bounded retries");
  assert.equal(pun(down, "tenant_energia-priva", "2026-05").length, 1, "no data presumed");
  assert.ok(rows(down, "official-alerts").some((row) => row.payload.period === "2026-05" && row.payload.status === "OPEN" && /503/.test(row.payload.reason)));
  assert.ok(rows(down, "official-checks").some((row) => row.payload.period === "2026-05" && row.payload.outcome === "FAILED"));
  assert.deepEqual(newsletterCalls(siteDown), [], "no fallback to the newsletter when the bands are missing");

  const wrongMonth = memoryBackend(seed());
  await run("gme", wrongMonth, gmeSite({ files: { [BANDS_URL(BAND_FILES["2026-05"])]: { body: syntheticGmeBandsPdf({ month: "Giugno 2026" }), type: "application/pdf" } }, pageLinks: `<a href="/Portals/0/Documents/it-IT/${BAND_FILES["2026-05"]}">Prezzo medio per fasce - Maggio 2026</a>` }));
  assert.equal(pun(wrongMonth, "tenant_energia-priva", "2026-05").length, 1, "bands of another month: nothing published");
  assert.ok(rows(wrongMonth, "official-alerts").some((row) => row.payload.period === "2026-05" && /GME_BANDS_CHECKS/.test(row.payload.reason)));

  const foreign = memoryBackend(seed()); const foreignSite = gmeSite({ pageLinks: `<a href="https://evil.example/20260601PrezzomedioperfasceMaggio2026.pdf">Prezzo medio per fasce - Maggio 2026</a>` });
  await run("gme", foreign, foreignSite);
  assert.ok(!foreignSite.calls.some((call) => /evil/.test(call.url)), "a link to another host is never followed");
}

// 10. Window: from 1 December May is no longer acquired nor published.
{
  const december = memoryBackend(seed());
  const { body } = await run("gme", december, gmeSite(), ENV, "2026-12-01T05:20:00.000Z");
  assert.ok(!body.months.some((month) => month.month === "2026-05"));
  assert.equal(pun(december, "tenant_energia-priva", "2026-05").length, 1);
}

// 11. Audit June–October: compares F1/F2/F3 only; the archived monthly value is neither compared nor corrected; no newsletter.
{
  const audited = memoryBackend(seed({ augustMonthly: 179.5 })); const site2 = gmeSite();
  const before = Object.fromEntries(AUDIT_MONTHS.map((month) => [month, structuredClone(pun(audited, "tenant_energia-priva", month))]));
  const { status, body } = await run("audit-pun", audited, site2);
  assert.equal(status, 200);
  for (const audit of body.audits) {
    assert.equal(audit.outcome, "MATCH", audit.month);
    assert.ok(audit.findings.every((finding) => /^f[123]$/.test(finding.field)), `${audit.month}: bands only`);
    assert.equal(audit.official.monthly, null); assert.equal(audit.official.monthlySource, PUN_INDEX_SOURCE_NOT_CONFIGURED);
  }
  for (const month of AUDIT_MONTHS) assert.deepEqual(pun(audited, "tenant_energia-priva", month), before[month], `${month} not corrected silently`);
  assert.ok(!audited.writes.some((write) => write.collection === "market-archives"));
  assert.equal(rows(audited, "official-service-audits").length, 5);
  assert.deepEqual(newsletterCalls(site2), []);
}

// 12. Technical identity: accepted only for its own principal and role, written as such in the approval audit.
{
  const memory = () => { const map = new Map(); return { async get(t, id) { return map.get(`${t}|${id}`) ?? null; }, async list(t) { return [...map.values()].filter((r) => r.tenantId === t); }, async put(input) { const r = { ...input, version: 1, schemaVersion: 1, createdAt: NOW, updatedAt: NOW }; map.set(`${input.tenantId}|${input.recordId}`, r); return r; }, async append(input) { return this.put(input); } }; };
  const approval = new RegulatoryApprovalDomainService({ regulatoryValues: memory(), approvalDomains: memory(), auditEvents: memory() });
  const base = { tenantId: "tenant_energia-priva", targetRecordId: "rv-1", correlationId: "c1", idempotencyKey: "k1", evidenceReference: "https://www.arera.it/x" };
  await assert.rejects(approval.approveRegulatoryValue({ ...base, principalId: OFFICIAL_DATA_SERVICE_PRINCIPAL, role: "ADMIN" }), /REGULATORY_APPROVAL_ADMIN_REQUIRED/, "the service is never a fictitious ADMIN");
  await assert.rejects(approval.approveRegulatoryValue({ ...base, principalId: "user_tony", role: "OFFICIAL_DATA_SERVICE" }), /REGULATORY_APPROVAL_ADMIN_REQUIRED/, "the service role belongs to the service only");
  await assert.rejects(approval.approveRegulatoryValue({ ...base, principalId: OFFICIAL_DATA_SERVICE_PRINCIPAL, role: "OFFICIAL_DATA_SERVICE" }), /REGULATORY_RECORD_NOT_FOUND/, "the request itself is accepted");
  await assert.rejects(approval.approveRegulatoryValue({ ...base, principalId: "user_admin", role: "ADMIN" }), /REGULATORY_RECORD_NOT_FOUND/, "human ADMIN approvals unchanged");
}

// 13. ARERA/Terna in dry run: sources read through the official fetch, nothing written to the real archive.
{
  const regulatory = memoryBackend(seed());
  const { status, body } = await run("regulatory", regulatory, gmeSite(), { ...ENV, OFFICIAL_DATA_SERVICE_MODE: undefined });
  assert.equal(status, 200); assert.equal(body.mode, "DRY_RUN");
  assert.ok(body.errors.length > 0, "unreachable sources are reported");
  assert.deepEqual(regulatory.writes, [], "dry run: no write at all");
}

// 13b. Manual commands of the Control Room (Tony 23/11/2026): only Terna or only ARERA, still a dry run; scope only for regulatory.
{
  const terna = memoryBackend(seed());
  const { status, body } = await run("regulatory&scope=terna", terna, gmeSite(), { ...ENV, OFFICIAL_DATA_SERVICE_MODE: undefined });
  assert.equal(status, 200); assert.equal(body.mode, "DRY_RUN"); assert.equal(body.scope, "terna");
  assert.ok(body.tenants.length > 0 && body.tenants.every((tenant) => tenant.arera === "SKIPPED" && tenant.capacity === "SKIPPED" && tenant.terna !== "SKIPPED"));
  assert.ok(body.errors.every((error) => /TERNA_/.test(error)), "only Terna errors");
  assert.ok(Array.isArray(body.acquired));
  assert.deepEqual(terna.writes, [], "dry run: no write at all");
  const arera = await run("regulatory&scope=arera", memoryBackend(seed()), gmeSite(), { ...ENV, OFFICIAL_DATA_SERVICE_MODE: undefined });
  assert.ok(arera.body.tenants.every((tenant) => tenant.terna === "SKIPPED" && tenant.tide === "SKIPPED" && tenant.arera !== "SKIPPED"));
  assert.equal((await run("gme&scope=terna", memoryBackend(seed()), gmeSite())).status, 400);
  assert.equal((await run("regulatory&scope=tutto", memoryBackend(seed()), gmeSite())).status, 400);
}

// 14. Build: one function, only the official data modules, the three scheduled jobs.
{
  const { build, FORBIDDEN } = await import("../services/dati-ufficiali/build.mjs");
  const out = fs.mkdtempSync("/tmp/servizio-dati-ufficiali-");
  const { files } = build({ outDir: out });
  assert.ok(files.length < 60, `modules: ${files.length}`);
  assert.deepEqual(files.filter((file) => FORBIDDEN.some((rule) => rule.test(file))), []);
  for (const forbidden of [/cte\//, /reading\//, /quote\//, /proposal\//, /hierarchy\//, /eligibility\//, /calculation\/engine/, /persistence\/adapter/, /foundation\/real-bill/, /components\//]) assert.ok(!files.some((file) => forbidden.test(file)), String(forbidden));
  const config = JSON.parse(fs.readFileSync(`${out}/config.json`, "utf8"));
  assert.deepEqual(config.crons, Object.values(SCHEDULE).map((job) => ({ path: job.path, schedule: job.cron })));
  assert.ok(fs.existsSync(`${out}/functions/api/run.func/.vc-config.json`));
  fs.rmSync(out, { recursive: true, force: true });
}


// 20. Tony (17/12/2026): no replacement of a derived monthly value is possible without an authorised source. The replacement
// switches (general or month by month) write nothing for legacy months, August 2026 included; no newsletter, no chart, no PDF.
{
  const derivedMay = archive("tenant_piattaforma", "gme-pun-2026-05", "2026-05", 1, "APPROVED", { monthly: rate((107.17 * 220 + 131.44 * 180 + 120.81 * 344) / 744), f1: rate(107.17), f2: rate(131.44), f3: rate(120.81) }, { sourceId: "GME_PREZZO_MEDIO_FASCE", name: "GME Prezzo medio per fasce (mensile)", url: BANDS_URL(BAND_FILES["2026-05"]), authority: "GME", sourceType: "OFFICIAL", sourceSha256: "8".repeat(64) });
  for (const env of [{ ...ENV, OFFICIAL_DATA_REPLACE_DERIVED_PUN: "enabled" }, { ...ENV, OFFICIAL_DATA_SERVICE_MODE: undefined, OFFICIAL_DATA_REPLACE_DERIVED_PUN_ONLY: "2026-05,2026-08" }]) {
    const backend = memoryBackend([...seed(), derivedMay]); const site = gmeSite();
    const before = structuredClone([...backend.rows.entries()].filter(([key]) => key.startsWith("market-archives")));
    const { status, body } = await run("gme", backend, site, env);
    assert.equal(status, 200);
    for (const month of ["2026-05", ...AUDIT_MONTHS]) assert.equal(body.months.find((m) => m.month === month).state, "LEGACY_AUDIT", month);
    for (const [key, row] of before) assert.deepEqual(backend.rows.get(key), row, `${key} untouched`);
    assert.ok(!backend.writes.some((write) => write.collection === "market-archives"), "nothing replaced");
    assert.deepEqual(newsletterCalls(site), []);
  }
  console.log("NO_REPLACEMENT_WITHOUT_AUTHORISED_SOURCE=PASS");
}

console.log("official-data-service smoke: OK");
