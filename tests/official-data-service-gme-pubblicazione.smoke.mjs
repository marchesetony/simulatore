import assert from "node:assert/strict";
import { createServiceStore, memoryBackend } from "../services/dati-ufficiali/src/store.ts";
import { createOfficialFetch } from "../services/dati-ufficiali/src/official-fetch.ts";
import { runGmeJob, gmePublicationOf, GME_BEFORE_SEARCH_DAY } from "../services/dati-ufficiali/src/gme/job.ts";
import { syntheticGmeBandsPdf } from "./fixtures/official-monitor/synthetic-gme-bands-pdf.mjs";
import { syntheticGmeNewsletterPdf } from "./fixtures/official-data-service/synthetic-gme-newsletter-pdf.mjs";

/**
 * Tony (3/12/2026, decisione definitiva GME): from the 10th of each month the documents of the previous month are searched; while
 * they are not published the daily run searches again, and each run says whether the documents are available, still awaited, or
 * not reachable because of a technical error. Synthetic GME documents (November 2026); no network, no Supabase.
 */
const PAGE = "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce";
const BANDS = "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/20261202PrezzomedioperfasceNovembre2026.pdf";
const NEWSLETTER = "https://www.mercatoelettrico.org/Portals/0/Documents/Newsletter/20261215Newsletter.pdf";
const MONTH = "2026-11";
const link = `<a href="/Portals/0/Documents/it-IT/20261202PrezzomedioperfasceNovembre2026.pdf">Prezzo medio per fasce - Novembre 2026</a>`;
const bandsPdf = syntheticGmeBandsPdf({ month: "Novembre 2026", f1: "120,10", f2: "130,20", f3: "110,30", hours: [231, 198, 291] });
const newsletterPdf = syntheticGmeNewsletterPdf({ number: "209", issueMonth: "DICEMBRE 2026", reportMonth: "Novembre 2026", baseload: "119,57", prose: "119,57" });

/** The GME site: `page` true = bands page with the November link, false = page without it; `down` = network failure on every call. */
function site({ page = true, bands = true, newsletter = true, down = false, pageStatus = 200, corrupt = false } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method ?? "GET"} ${url}`);
    if (down) throw new TypeError("fetch failed");
    if (url === PAGE) return pageStatus !== 200 ? new Response("errore", { status: pageStatus }) : new Response(`<html><body>${page ? link : ""}</body></html>`, { headers: { "content-type": "text/html" } });
    const file = url === BANDS && bands ? (corrupt ? new TextEncoder().encode("%PDF-1.4 vuoto") : bandsPdf) : url === NEWSLETTER && newsletter ? newsletterPdf : null;
    if (!file) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    if ((init.method ?? "GET") === "HEAD") return new Response(null, { headers: { "content-type": "application/pdf" } });
    return new Response(file, { headers: { "content-type": "application/pdf" } });
  };
  return { fetchImpl, calls };
}
async function run(now, gme, mode = "DRY_RUN") {
  const official = createOfficialFetch({ fetchImpl: gme.fetchImpl, now: () => now, sleep: async () => undefined });
  const backend = memoryBackend([]);
  const [result] = await runGmeJob({ store: createServiceStore(backend), fetcher: official.fetch, recorded: official.recorded, tenants: ["tenant_piattaforma"], now, mode, nextCheckAt: "2026-12-11T05:20:00.000Z", months: [MONTH], replaceDerived: false, replaceMonths: null });
  return { result, backend, official };
}
const gmeDocumentCalls = (calls) => calls.filter((call) => call.includes(PAGE) || call.includes("Prezzomedioperfasce") || call.includes("Newsletter"));

// 1. Before the 10th: the documents of the previous month are not searched; the month is awaiting publication.
for (const now of ["2026-12-01T05:20:00.000Z", "2026-12-05T05:20:00.000Z", "2026-12-09T22:59:00.000Z"]) {
  const gme = site();
  const { result } = await run(now, gme);
  assert.equal(result.state, "INCOMPLETE", now); assert.deepEqual(result.errors, [GME_BEFORE_SEARCH_DAY]);
  assert.deepEqual(result.publication, { status: "ATTESA_PUBBLICAZIONE", bands: "ATTESA_PUBBLICAZIONE", monthly: "ATTESA_PUBBLICAZIONE" });
  assert.deepEqual(gmeDocumentCalls(gme.calls), [], `${now}: no GME document downloaded before the 10th`);
}
// 9/12 at 23:30 UTC is already the 10th in Italy: the search starts.
{ const gme = site(); const { result } = await run("2026-12-09T23:30:00.000Z", gme); assert.notDeepEqual(result.errors, [GME_BEFORE_SEARCH_DAY]); assert.ok(gmeDocumentCalls(gme.calls).length > 0); }
console.log("GME_SEARCH_FROM_THE_10TH=PASS");

// 2. From the 10th, documents not yet published: awaiting publication (not an error), searched again by the next daily run.
{
  const { result } = await run("2026-12-10T05:20:00.000Z", site({ page: false, newsletter: false }));
  assert.equal(result.state, "INCOMPLETE");
  assert.deepEqual(result.publication, { status: "ATTESA_PUBBLICAZIONE", bands: "ATTESA_PUBBLICAZIONE", monthly: "ATTESA_PUBBLICAZIONE" });
  assert.equal(result.bands, null); assert.equal(result.monthly, null);
  // Bands published, newsletter not yet: bands available, monthly still awaited; nothing invented for the monthly value.
  const half = (await run("2026-12-10T05:20:00.000Z", site({ newsletter: false }))).result;
  assert.deepEqual(half.publication, { status: "ATTESA_PUBBLICAZIONE", bands: "DOCUMENTO_DISPONIBILE", monthly: "ATTESA_PUBBLICAZIONE" });
  assert.equal(half.monthly, null);
}
console.log("GME_AWAITING_PUBLICATION=PASS");

// 3. Technical errors (site unreachable, server errors) are not "not published": ERRORE_TECNICO, the month is not published.
{
  const down = (await run("2026-12-12T05:20:00.000Z", site({ down: true }))).result;
  assert.equal(down.state, "FAILED"); assert.equal(down.publication.status, "ERRORE_TECNICO");
  assert.deepEqual([down.publication.bands, down.publication.monthly], ["ERRORE_TECNICO", "ERRORE_TECNICO"], JSON.stringify(down.errors));
  assert.ok(down.errors.some((error) => error.startsWith("GME_BANDS_PAGE_UNREACHABLE")) && down.errors.some((error) => error.startsWith("GME_NEWSLETTER_DOWNLOAD")), JSON.stringify(down.errors));
  const server = (await run("2026-12-12T05:20:00.000Z", site({ pageStatus: 503, newsletter: false }))).result;
  assert.equal(server.publication.bands, "ERRORE_TECNICO"); assert.equal(server.publication.monthly, "ATTESA_PUBBLICAZIONE");
}
console.log("GME_TECHNICAL_ERROR_DISTINCT=PASS");

// 4. A document downloaded but not passing its checks: DOCUMENTO_NON_CONFORME, never published.
{
  const { result } = await run("2026-12-12T05:20:00.000Z", site({ corrupt: true }));
  assert.equal(result.state, "FAILED"); assert.equal(result.bands, null); assert.equal(result.publication.bands, "DOCUMENTO_NON_CONFORME");
}
console.log("GME_DOCUMENT_NOT_COMPLIANT=PASS");

// 5. The daily retry: awaited on the 10th, available on the 15th, with source and SHA-256; the dry run writes nothing.
{
  const first = (await run("2026-12-10T05:20:00.000Z", site({ page: false, newsletter: false }))).result;
  const { result, backend } = await run("2026-12-15T05:20:00.000Z", site());
  assert.equal(first.publication.status, "ATTESA_PUBBLICAZIONE");
  assert.equal(result.state, "READY_DRY_RUN"); assert.equal(result.publication.status, "DOCUMENTO_DISPONIBILE");
  assert.deepEqual([result.bands.f1, result.bands.f2, result.bands.f3, result.bands.url], [120.1, 130.2, 110.3, BANDS]);
  assert.equal(result.monthly.value, 119.57); assert.equal(result.monthly.url, NEWSLETTER);
  assert.match(result.bands.sha256, /^[0-9a-f]{64}$/); assert.match(result.monthly.sha256, /^[0-9a-f]{64}$/);
  assert.equal(backend.writes.length, 0, "a dry run writes nothing");
}
console.log("GME_RETRY_UNTIL_AVAILABLE=PASS");

// 6. The classification itself.
{
  const ok = { f1: 1, f2: 1, f3: 1, hours: [1, 1, 1], sha256: "a", url: "u" };
  assert.deepEqual(gmePublicationOf({ bands: ok, monthly: { value: 1, sha256: "b", url: "v", newsletter: "1" }, errors: [] }), { status: "DOCUMENTO_DISPONIBILE", bands: "DOCUMENTO_DISPONIBILE", monthly: "DOCUMENTO_DISPONIBILE" });
  assert.equal(gmePublicationOf({ bands: null, monthly: null, errors: ["GME_BANDS_DOWNLOAD:OFFICIAL_HTTP_503", "GME_NEWSLETTER_NOT_PUBLISHED_YET"] }).status, "ERRORE_TECNICO");
  assert.equal(gmePublicationOf({ bands: null, monthly: null, errors: ["GME_BANDS_CHECKS:HOURS", "GME_NEWSLETTER_NOT_PUBLISHED_YET"] }).status, "DOCUMENTO_NON_CONFORME");
  assert.equal(gmePublicationOf({ bands: ok, monthly: null, errors: ["GME_MONTHLY_INCONSISTENT:scarto"] }).monthly, "DOCUMENTO_NON_CONFORME");
  assert.equal(gmePublicationOf({ bands: null, monthly: null, errors: ["GME_JOB_FAILED"] }).status, "ERRORE_TECNICO");
}
console.log("GME_PUBLICATION_CLASSIFICATION=PASS");
console.log("official-data-service gme pubblicazione: OK");
