import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { handle, SCHEDULE } from "../services/dati-ufficiali/src/handler.ts";
import { GME_CHECK_DAYS, nextRunOnDays } from "../services/dati-ufficiali/src/status.ts";
import { memoryBackend } from "../services/dati-ufficiali/src/store.ts";
import { GME_PUNOP_300_PAGE } from "../services/dati-ufficiali/src/gme/punop.ts";
import { syntheticGmePunopPdf } from "./fixtures/official-data-service/synthetic-gme-punop-pdf.mjs";

/**
 * Tony (17/12/2026): GME prices (F1/F2/F3, PUNop 300/05, PUN Index from the Newsletter) are checked automatically on days 1, 3, 5
 * and 10 of each month, Europe/Rome, by the existing GME job of the official data service: one cron, no second schedule. Each
 * source is read on its own: a new publication of one is acquired even when the others are not out yet.
 */
// 1. One calendar, in code, in schedule.json and therefore in the built crons; the other jobs are unchanged.
assert.deepEqual([...GME_CHECK_DAYS], [1, 3, 5, 10]);
assert.equal(SCHEDULE.gme.cron, "20 5 1,3,5,10 * *");
const schedule = JSON.parse(await readFile("services/dati-ufficiali/schedule.json", "utf8"));
assert.deepEqual(Object.fromEntries(Object.entries(schedule).map(([job, value]) => [job, value.cron])), Object.fromEntries(Object.entries(SCHEDULE).map(([job, value]) => [job, value.cron])));
assert.equal(SCHEDULE.regulatory.cron, schedule.regulatory.cron); assert.equal(SCHEDULE["audit-pun"].cron, "0 6 * * 1");
assert.equal(Object.values(schedule).filter((job) => job.path.includes("job=gme")).length, 1, "un solo controllo GME pianificato");

// 2. 05:20 UTC is the same calendar day in Rome in winter and in summer.
const romeDay = (iso) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Rome", day: "2-digit" }).format(new Date(iso)));
for (const month of ["2026-01", "2026-03", "2026-07", "2026-10", "2026-12"]) for (const day of GME_CHECK_DAYS) assert.equal(romeDay(`${month}-${String(day).padStart(2, "0")}T05:20:00Z`), day);

// 3. Next check: the next of days 1, 3, 5, 10; after the 10th, the 1st of next month (also across the year).
const next = (now) => nextRunOnDays(now, GME_CHECK_DAYS, 5, 20);
assert.equal(next("2026-12-01T05:00:00Z"), "2026-12-01T05:20:00.000Z");
assert.equal(next("2026-12-01T05:20:00Z"), "2026-12-03T05:20:00.000Z");
assert.equal(next("2026-12-04T12:00:00Z"), "2026-12-05T05:20:00.000Z");
assert.equal(next("2026-12-06T00:00:00Z"), "2026-12-10T05:20:00.000Z");
assert.equal(next("2026-12-17T09:00:00Z"), "2027-01-01T05:20:00.000Z");
assert.throws(() => nextRunOnDays("2026-12-01T00:00:00Z", [31], 5, 20), /SERVICE_DAYS_SCHEDULE_INVALID/);

// 4. The GME job announces the next check of the calendar; sources are read independently (only the 300/05 PDF is out here).
const SECRET = "segreto-di-prova-0123456789";
const PUNOP_PDF = "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/20261201Indice%205.2%20delibera%20ARERA%20300.05%20-%20Novembre%202026.pdf";
const fetchImpl = async (url, init = {}) => {
  if (url === GME_PUNOP_300_PAGE) return new Response(`<html><a href="${PUNOP_PDF.replace("https://gme.mercatoelettrico.org", "")}">Prezzo medio delibera ARERA 300/05 - Novembre 2026</a></html>`, { headers: { "content-type": "text/html" } });
  if (url === PUNOP_PDF) return (init.method ?? "GET") === "HEAD" ? new Response(null, { headers: { "content-type": "application/pdf" } }) : new Response(syntheticGmePunopPdf({ month: "Novembre 2026", label: "PUNopNov2026", value: "118,44" }), { headers: { "content-type": "application/pdf" } });
  return new Response("not found", { status: 404, headers: { "content-type": "text/html" } });
};
const backend = memoryBackend([]);
const response = await handle(new Request("https://servizio.example/api/run?job=gme", { headers: { authorization: `Bearer ${SECRET}` } }), { CRON_SECRET: SECRET }, { backend, fetchImpl, now: () => "2026-12-03T05:20:00.000Z", sleep: async () => undefined });
const body = await response.json();
assert.equal(response.status, 200, JSON.stringify(body)); assert.equal(body.mode, "DRY_RUN");
assert.equal(body.nextCheckAt, "2026-12-05T05:20:00.000Z");
const november = body.months.find((month) => month.month === "2026-11");
assert.equal(november.punop.value, 118.44, "PUNop acquisito anche se fasce e Newsletter non sono ancora pubblicate");
assert.equal(november.monthly, null); assert.equal(november.bands, null, "nessun indice ricavato da un altro");
assert.ok(!backend.writes.some((write) => write.collection === "market-archives"), "prova a vuoto: nessun archivio");
assert.ok(backend.writes.every((write) => ["official-service-locks", "official-service-runs"].includes(write.collection) && write.tenantId === "tenant_piattaforma"), "prova a vuoto: al massimo lock e rapporto del servizio");
console.log("GME_CALENDAR_1_3_5_10_EUROPE_ROME=PASS");

// 5. Control Room: the GME job is shown with its calendar and is late only after the longest gap (10th → 1st, 22 days) plus one day.
{
  const source = await readFile("app/lib/official-monitor/service-overview.ts", "utf8");
  assert.match(source, /gme: \{ label: "giorni 1, 3, 5 e 10 di ogni mese alle 05:20 UTC \(06:20 o 07:20 ora italiana\)", maxAgeHours: 23 \* 24 \}/);
  console.log("GME_CALENDAR_CONTROL_ROOM=PASS");
}
