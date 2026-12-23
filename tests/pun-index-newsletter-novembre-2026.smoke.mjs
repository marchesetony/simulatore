import assert from "node:assert/strict";
import { createServiceStore, memoryBackend } from "../services/dati-ufficiali/src/store.ts";
import { createOfficialFetch } from "../services/dati-ufficiali/src/official-fetch.ts";
import { runGmeJob } from "../services/dati-ufficiali/src/gme/job.ts";
import { resolveMonthNewsletter, GME_NEWSLETTER_SOURCE_ID } from "../services/dati-ufficiali/src/gme/newsletter.ts";
import { authorizedPunIndex, AUTHORIZED_PUN_INDEX_SOURCES } from "../app/lib/market/pun-index-source.ts";
import { syntheticGmeBandsPdf } from "./fixtures/official-monitor/synthetic-gme-bands-pdf.mjs";
import { syntheticGmeNewsletterPdf } from "./fixtures/official-data-service/synthetic-gme-newsletter-pdf.mjs";

/**
 * Tony 23/12/2026: «AUTORIZZO l'utilizzo della Newsletter ufficiale GME, Tabella 1, come fonte del PUN Index GME mensile».
 * November 2026: Newsletter GME n. 209 of 23/12/2026, PUN Index GME Baseload 248,85 €/MWh (value checked by Tony; the original PDF
 * is not reachable from the test environment, so these are synthetic PDFs carrying the same wording and values). F1/F2/F3 are
 * those of «Prezzo medio per fasce» of November 2026 (dry run of 17/12/2026: 274,27 / 259,16 / 225,05, hours 231/169/320).
 * The three series stay distinct; no network, no Supabase.
 */
const MONTH = "2026-11";
const PAGE = "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce";
const BANDS = "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/20261201PrezzomedioperfasceNovembre2026.pdf";
const NEWSLETTER = "https://gme.mercatoelettrico.org/Portals/0/Documents/Newsletter/20261223Newsletter.pdf";
const link = `<a href="/Portals/0/Documents/it-IT/20261201PrezzomedioperfasceNovembre2026.pdf">Prezzo medio per fasce - Novembre 2026</a>`;
const bandsPdf = syntheticGmeBandsPdf({ month: "Novembre 2026", f1: "274,27", f2: "259,16", f3: "225,05", hours: [231, 169, 320] });
const november = syntheticGmeNewsletterPdf({ number: "209", issueMonth: "DICEMBRE 2026", reportMonth: "Novembre 2026", baseload: "248,85", prose: "248,85" });
const october = syntheticGmeNewsletterPdf({ number: "208", issueMonth: "NOVEMBRE 2026", reportMonth: "Ottobre 2026", baseload: "230,82", prose: "230,82" });

function site({ newsletter = november } = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push(`${init.method ?? "GET"} ${url}`);
    if (url === PAGE) return new Response(`<html><body>${link}</body></html>`, { headers: { "content-type": "text/html" } });
    const file = url === BANDS ? bandsPdf : url === NEWSLETTER ? newsletter : null;
    if (!file) return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
    if ((init.method ?? "GET") === "HEAD") return new Response(null, { headers: { "content-type": "application/pdf" } });
    return new Response(file, { headers: { "content-type": "application/pdf" } });
  };
  return { fetchImpl, calls };
}
async function run(mode, gme = site(), month = MONTH) {
  const now = "2026-12-23T05:20:00.000Z";
  const official = createOfficialFetch({ fetchImpl: gme.fetchImpl, now: () => now, sleep: async () => undefined });
  const backend = memoryBackend([]);
  const [result] = await runGmeJob({ store: createServiceStore(backend), fetcher: official.fetch, recorded: official.recorded, tenants: ["tenant_piattaforma"], now, mode, nextCheckAt: "2027-01-01T05:20:00.000Z", months: [month], replaceDerived: false, replaceMonths: null });
  return { result, backend, gme };
}

assert.deepEqual(AUTHORIZED_PUN_INDEX_SOURCES, [GME_NEWSLETTER_SOURCE_ID], "the only authorised source: Newsletter GME, Tabella 1");

// 1. Dry run: value, month, unit, issue and document checked; three distinct series; nothing written.
{
  const { result, backend, gme } = await run("DRY_RUN");
  assert.equal(result.state, "READY_DRY_RUN", JSON.stringify(result.errors));
  assert.equal(result.monthly.value, 248.85); assert.equal(result.monthly.newsletter, "209"); assert.equal(result.monthly.url, NEWSLETTER);
  assert.equal(result.monthly.sourceId, GME_NEWSLETTER_SOURCE_ID); assert.match(result.monthly.sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual([result.bands.f1, result.bands.f2, result.bands.f3], [274.27, 259.16, 225.05], "bands from their own PDF");
  assert.notEqual(result.bands.sha256, result.monthly.sha256, "two documents, two fingerprints");
  assert.ok(gme.calls.some((call) => call.endsWith(NEWSLETTER)));
  assert.equal(backend.writes.length, 0, "a dry run writes nothing");
}
console.log("NOVEMBER_2026_PUN_INDEX_READ=PASS"); console.log("SERIES_DISTINCT=PASS"); console.log("DRY_RUN_NO_WRITE=PASS");

// 2. The newsletter's own checks: report month, Tabella 1, Baseload, €/MWh, issue number, commentary.
{
  const resolved = await resolveMonthNewsletter({ month: MONTH, known: NEWSLETTER, fetchPdf: async (url) => url === NEWSLETTER ? { url, bytes: november, sha256: "x", contentType: "application/pdf", retrievedAt: "2026-12-23T05:20:00.000Z" } : null });
  assert.ok(!("error" in resolved));
  assert.deepEqual(resolved.reading.checks.filter((check) => !check.ok), []);
  for (const code of ["REPORT_MONTH", "NEWSLETTER", "TABLE", "VALUE", "UNIT", "RANGE", "PROSE"]) assert.ok(resolved.reading.checks.some((check) => check.code === code && check.ok), code);
  // A newsletter reporting on another month is never taken for November (no wrong month, no expired value reused).
  const wrong = await resolveMonthNewsletter({ month: MONTH, known: NEWSLETTER, fetchPdf: async (url) => url === NEWSLETTER ? { url, bytes: october, sha256: "y", contentType: "application/pdf", retrievedAt: "2026-12-23T05:20:00.000Z" } : null });
  assert.deepEqual(wrong, { error: "GME_NEWSLETTER_NOT_PUBLISHED_YET" });
}
console.log("NEWSLETTER_CHECKS_MONTH_UNIT_ISSUE=PASS"); console.log("OTHER_MONTH_NEVER_USED=PASS");

// 3. Cross-document check (not a source): the band-weighted average of the bands PDF must be consistent with Tabella 1.
{
  const weighted = (274.27 * 231 + 259.16 * 169 + 225.05 * 320) / 720;
  assert.ok(Math.abs(weighted - 248.85) / 248.85 < 0.01, `coerenza ${weighted}`);
  const { result } = await run("DRY_RUN", site({ newsletter: syntheticGmeNewsletterPdf({ number: "209", issueMonth: "DICEMBRE 2026", reportMonth: "Novembre 2026", baseload: "348,85", prose: "348,85" }) }));
  assert.equal(result.monthly, null, "inconsistent documents: no value");
  assert.ok(result.errors.some((error) => error.startsWith("GME_MONTHLY_INCONSISTENT")), JSON.stringify(result.errors));
}
console.log("INCONSISTENT_UPDATE_REFUSED=PASS");

// 4. Missing newsletter: the monthly value is missing and reported, never derived from the bands or the PUNop.
{
  const { result } = await run("DRY_RUN", site({ newsletter: null }));
  assert.equal(result.monthly, null); assert.ok(result.bands !== null);
  assert.ok(result.errors.includes("GME_NEWSLETTER_NOT_PUBLISHED_YET"), JSON.stringify(result.errors));
  // August 2026: GME published no newsletter on it; Grafico 1 is not an authorised source.
  const august = await resolveMonthNewsletter({ month: "2026-08", known: null, fetchPdf: async () => { throw new Error("never called"); } });
  assert.match(august.error, /^GME_NEWSLETTER_MONTH_NOT_PUBLISHED:.*Grafico 1 non è una fonte autorizzata/);
}
console.log("MISSING_VALUE_REPORTED_NOT_DERIVED=PASS"); console.log("AUGUST_2026_NO_CHART_SOURCE=PASS");

// 5. Publication (memory only): one record with the two components, each with source, document, SHA-256; the app accepts the
// monthly value only because its component is the Newsletter, Tabella 1.
{
  const { result, backend } = await run("PUBLISH");
  assert.equal(result.state === "PUBLISHED" || result.tenants.some((item) => item.outcome === "PUBLISHED"), true, JSON.stringify(result));
  const archived = [...backend.rows.values()].filter((row) => row.collection === "market-archives").map((row) => row.payload.record).filter((record) => record.month === MONTH);
  assert.equal(archived.length, 1, "one version, no duplicate");
  const record = archived[0];
  assert.equal(record.monthly.value, 248.85); assert.equal(record.monthly.unit, "EUR_PER_MWH");
  assert.equal(record.officialComponents.monthly.sourceId, GME_NEWSLETTER_SOURCE_ID); assert.equal(record.officialComponents.monthly.url, NEWSLETTER); assert.equal(record.officialComponents.monthly.newsletter, "209");
  assert.notEqual(record.officialComponents.bands.sourceId, record.officialComponents.monthly.sourceId);
  assert.equal(authorizedPunIndex(record).value, 248.85);
  assert.equal(authorizedPunIndex({ ...record, officialComponents: { ...record.officialComponents, monthly: { ...record.officialComponents.monthly, sourceId: "GME_NEWSLETTER_PUN_INDEX_CHART" } } }), null, "Grafico 1 values are never used");
  // The same documents again: no new version (no unjustified overwrite).
  const again = await runGmeJob({ store: createServiceStore(backend), fetcher: createOfficialFetch({ fetchImpl: site().fetchImpl, now: () => "2026-12-24T05:20:00.000Z", sleep: async () => undefined }).fetch, recorded: [], tenants: ["tenant_piattaforma"], now: "2026-12-24T05:20:00.000Z", mode: "PUBLISH", nextCheckAt: "2027-01-01T05:20:00.000Z", months: [MONTH], replaceDerived: false, replaceMonths: null });
  assert.ok(again[0].tenants.every((item) => item.outcome === "UNCHANGED"), JSON.stringify(again[0].tenants));
}
console.log("PUBLISHED_WITH_SOURCE_DOCUMENT_VERSION=PASS"); console.log("NO_UNJUSTIFIED_OVERWRITE=PASS");
console.log("pun index newsletter novembre 2026 smoke: ok");
