import assert from "node:assert/strict";
import { TERNA_CAPACITY_DATASOURCE, TERNA_DISPATCHING_DATASOURCE } from "../app/lib/foundation/terna-electricity-regulatory.ts";
import { checkOfficialSources, OFFICIAL_SOURCES_CHECK_LIMITS } from "../app/lib/regulatory-refresh/official-sources-check.ts";
import { requestJsonWithTimeout, UiApiError } from "../app/lib/ui/client.ts";

// Tony (13/12/2026, «Controlla fonti ufficiali»): the check must answer in a bounded time, with limited concurrency, keeping
// what it read and never presenting a partial check as a complete one. No network: every source is a local fake.

/** Terna site with the Q4 2026 capacity document (same shape as tests/terna-capacity-refresh.smoke.mjs). */
function ternaSite({ delayMs = 0 } = {}) {
  const pdf = (lines) => new TextEncoder().encode(`%PDF-1.4\n1 0 obj << /Length 10 >>\nstream\n${lines.map((line) => `(${line}) Tj`).join("\n")}\nendstream\nendobj\n%%EOF`);
  const routes = new Map([
    ["https://dati.terna.it/corrispettivi", `<html><script src="/bundle.js"></script><div data-ds="${TERNA_DISPATCHING_DATASOURCE}"></div><div data-ds="${TERNA_CAPACITY_DATASOURCE}"></div></html>`],
    ["https://dati.terna.it/bundle.js", `fetch("/api/sitecore/dati/corrispettivi/get")`],
    ["https://dati.terna.it/docs/cm-4q2026.pdf", pdf(["Corrispettivo unitario ore di picco del sistema elettrico", "18,250 €/MWh", "Corrispettivo unitario ore diverse dalle ore di picco del sistema elettrico", "3,423 €/MWh"])],
  ]);
  const fetcher = async (input) => {
    if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    const url = new URL(input);
    let body = routes.get(`${url.origin}${url.pathname}`);
    if (url.pathname === "/api/sitecore/dati/corrispettivi/get") body = JSON.stringify({ Results: url.searchParams.get("year") === "2026" ? [{ Title: "Corrispettivo mercato capacità 4Q2026", Url: "/docs/cm-4q2026.pdf", PublicationDate: "22/09/2026" }] : [] });
    if (body === undefined) return { status: 404, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) };
    const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
    return { status: 200, headers: { get: () => "application/octet-stream" }, text: async () => new TextDecoder().decode(bytes), arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) };
  };
  return fetcher;
}
const counted = (fetcher) => { const calls = []; return { calls, fetcher: (input, init) => { calls.push(input); return fetcher(input, init); } }; };
/** Never answers and ignores the abort signal: the worst case of a hanging official site. */
const hanging = () => new Promise(() => {});
/** Answers 200 but the body never arrives. */
const hangingBody = async () => ({ status: 200, headers: { get: () => "text/html" }, text: hanging, arrayBuffer: hanging });
const http = (status) => async () => ({ status, headers: { get: () => null }, text: async () => "", arrayBuffer: async () => new ArrayBuffer(0) });
const NOW = "2026-12-13T09:00:00.000Z";

// 0. Production limits: bounded overall time well under the 90 s function limit, a limit per download, two reads at once.
assert.deepEqual(OFFICIAL_SOURCES_CHECK_LIMITS, { overallMs: 75_000, perRequestMs: 25_000, concurrency: 2 });

// 1. Slow sources: a download that never answers stops at the per-request limit; completed reads are kept; the result is PARTIAL.
{
  const started = Date.now();
  const report = await checkOfficialSources({ now: NOW, ternaFetcher: ternaSite(), areraFetcher: http(503), cdispdFetcher: hanging, limits: { overallMs: 2_000, perRequestMs: 150, concurrency: 2 } });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 2_500, `bounded time, took ${elapsed} ms`);
  assert.equal(report.outcome, "PARTIAL");
  assert.equal(report.terna.status, "OK");
  assert.equal(report.terna.offPeakEurPerMwh, 3.423);
  assert.deepEqual({ status: report.psv.status, error: report.psv.error }, { status: "ERROR", error: "ARERA_HTTP_503" });
  assert.notEqual(report.cdispd.status, "OK");
  assert.ok(report.summary.completed.includes("terna"));
  assert.ok(!report.summary.completed.includes("psv"));
  // The tariffs reader prefixes each source (ARERA_BTA6:SOURCE_REQUEST_TIMEOUT…): still a TIMEOUT, with the sources listed.
  assert.equal(report.tariffs.status, "TIMEOUT");
  assert.ok(report.tariffs.errors.length > 0 && report.tariffs.errors.every((item) => /SOURCE_REQUEST_TIMEOUT/.test(item)));
  assert.deepEqual([...report.summary.timedOut].sort(), ["cdispd", "tariffs"]);
}

// 2. A body that never arrives is stopped too (the limit covers the download, not only the headers).
{
  const report = await checkOfficialSources({ now: NOW, ternaFetcher: ternaSite(), areraFetcher: hangingBody, cdispdFetcher: http(503), limits: { overallMs: 2_000, perRequestMs: 150, concurrency: 2 } });
  assert.deepEqual({ status: report.psv.status, error: report.psv.error }, { status: "TIMEOUT", error: "SOURCE_REQUEST_TIMEOUT" });
  assert.equal(report.terna.status, "OK");
  assert.equal(report.outcome, "PARTIAL");
}

// 3. Overall deadline: everything hangs; the check answers at the deadline and reports TIMEOUT, never COMPLETE.
{
  const started = Date.now();
  const report = await checkOfficialSources({ now: NOW, ternaFetcher: hanging, areraFetcher: hanging, cdispdFetcher: hanging, limits: { overallMs: 300, perRequestMs: 10_000, concurrency: 2 } });
  const elapsed = Date.now() - started;
  assert.ok(elapsed < 1_000, `deadline respected, took ${elapsed} ms`);
  assert.notEqual(report.outcome, "COMPLETE");
  assert.equal(report.terna.status, "TIMEOUT");
  assert.equal(report.terna.error, "SOURCE_CHECK_TIMEOUT");
  assert.equal(report.psv.status, "TIMEOUT");
  assert.equal(report.tariffs.status, "TIMEOUT");
  assert.equal(report.outcome, "FAILED");
  assert.deepEqual(report.summary.completed, []);
}

// 4. Limited concurrency: with one read at a time and the first read (tariffs) using the whole budget, the others are not even
//    started: they are TIMEOUT without any download.
{
  const terna = counted(hanging); const psv = counted(hanging);
  const report = await checkOfficialSources({ now: NOW, ternaFetcher: terna.fetcher, areraFetcher: psv.fetcher, cdispdFetcher: hanging, limits: { overallMs: 300, perRequestMs: 10_000, concurrency: 1 } });
  assert.equal(terna.calls.length, 0); assert.equal(psv.calls.length, 0);
  assert.equal(report.terna.status, "TIMEOUT"); assert.equal(report.psv.status, "TIMEOUT"); assert.equal(report.cdispd.status, "TIMEOUT");
}
// …and with two at a time, two reads start together.
{
  const terna = counted(ternaSite({ delayMs: 20 }));
  const report = await checkOfficialSources({ now: NOW, ternaFetcher: terna.fetcher, areraFetcher: http(503), cdispdFetcher: http(503), limits: { overallMs: 2_000, perRequestMs: 500, concurrency: 2 } });
  assert.ok(terna.calls.length > 0); assert.equal(report.terna.status, "OK");
}

// 5. HTTP errors everywhere: each read reports its own HTTP error; nothing is read; FAILED, not COMPLETE.
{
  const report = await checkOfficialSources({ now: NOW, ternaFetcher: http(500), areraFetcher: http(503), cdispdFetcher: http(502), limits: { overallMs: 2_000, perRequestMs: 500, concurrency: 2 } });
  assert.deepEqual({ status: report.terna.status, error: report.terna.error }, { status: "ERROR", error: "TERNA_HTTP_500" });
  assert.deepEqual({ status: report.psv.status, error: report.psv.error }, { status: "ERROR", error: "ARERA_HTTP_503" });
  assert.equal(report.cdispd.status, "ERROR");
  assert.notEqual(report.outcome, "COMPLETE");
  if (report.tariffs.status === "OK") assert.ok(report.tariffs.errors.length > 0);
  assert.ok(report.summary.errors.includes("terna") && report.summary.errors.includes("psv"));
}

// 6. Client: a request with no HTTP answer is told apart from server errors, and a time limit gives its own code.
{
  const original = globalThis.fetch;
  const call = (fetchImpl, timeoutMs = 1_000, signal) => { globalThis.fetch = fetchImpl; return requestJsonWithTimeout("/api/system/official-sources-check", { method: "POST", body: "{}" }, timeoutMs, signal); };
  try {
    await assert.rejects(call(async () => { throw new TypeError("Failed to fetch"); }), (error) => error instanceof UiApiError && error.code === "UI_NETWORK_ERROR" && /Collegamento interrotto/.test(error.message));
    await assert.rejects(call((_, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))), 50), (error) => error instanceof UiApiError && error.code === "UI_REQUEST_TIMEOUT" && /tempo massimo/.test(error.message));
    await assert.rejects(call(async () => new Response("<html>504 GATEWAY_TIMEOUT</html>", { status: 504 })), (error) => error instanceof UiApiError && error.code === "HTTP_504");
    await assert.rejects(call(async () => Response.json({ error: { code: "AUTHORIZATION_DENIED" } }, { status: 403 })), (error) => error instanceof UiApiError && error.code === "AUTHORIZATION_DENIED");
    await assert.rejects(call(async () => Response.json({ error: { code: "OFFICIAL_SOURCES_CHECK_FAILED" } }, { status: 500 })), (error) => error instanceof UiApiError && error.code === "OFFICIAL_SOURCES_CHECK_FAILED" && /Nessun dato è stato salvato/.test(error.message));
    const stop = new AbortController();
    const pending = call((_, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))), 5_000, stop.signal);
    stop.abort();
    await assert.rejects(pending, (error) => error.name === "AbortError");
    const ok = await call(async () => Response.json({ outcome: "PARTIAL" }));
    assert.deepEqual(ok, { outcome: "PARTIAL" });
  } finally { globalThis.fetch = original; }
}

console.log("official sources check limits smoke passed");
