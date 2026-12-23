import assert from "node:assert/strict";
import { gmeDryRunRows, gmeDryRunSources, gmeMonthLabel, gmeMonthName, gmePrice } from "../app/lib/ui/gme-dry-run-table.ts";

// Tony 17/12/2026 (15:32Z): presentation only. The values read by the service from June to November 2026 (dry run of 17/12 10:14Z)
// are shown unchanged, in €/MWh with the Italian decimal comma; plain state, no technical codes; documents listed apart.
const pdf = (name) => `https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/${name}.pdf`;
const read = [
  ["2026-11", 274.27, 259.16, 225.05, 233.83], ["2026-10", 233.39, 252.14, 215.88, 226.5], ["2026-09", 206.35, 227.58, 197.02, 204.82],
  ["2026-08", 174.52, 204.35, 171.72, 179.92], ["2026-07", 154.2, 169.38, 152.26, 156.77], ["2026-06", 125.76, 151.7, 127.24, 133.67],
];
// Tony 23/12/2026: the PUN Index GME (Newsletter GME, Tabella 1) is a column of its own; November 2026 = 248,85 €/MWh (n. 209).
const NEWSLETTER = "https://gme.mercatoelettrico.org/Portals/0/Documents/Newsletter/20261223Newsletter.pdf";
const months = read.map(([month, f1, f2, f3, punop]) => ({ month, state: "READY_DRY_RUN", monthly: month === "2026-11" ? { value: 248.85, newsletter: "209", url: NEWSLETTER } : null, bands: { f1, f2, f3, url: pdf(`bands-${month}`) },
  punop: { value: punop, label: `PUNop${month}`, url: pdf(`300-05-${month}`), errors: [] }, errors: month === "2026-11" ? [] : ["GME_NEWSLETTER_NOT_PUBLISHED_YET"] }));
const rows = gmeDryRunRows(months);
assert.deepEqual(rows.map((row) => [row.monthLabel, row.f1, row.f2, row.f3, row.punIndex, row.punop, row.status]), [
  ["Nov 2026", "274,27", "259,16", "225,05", "248,85", "233,83", "Pronto"], ["Ott 2026", "233,39", "252,14", "215,88", "—", "226,50", "Parziale"],
  ["Set 2026", "206,35", "227,58", "197,02", "—", "204,82", "Parziale"], ["Ago 2026", "174,52", "204,35", "171,72", "—", "179,92", "Parziale"],
  ["Lug 2026", "154,20", "169,38", "152,26", "—", "156,77", "Parziale"], ["Giu 2026", "125,76", "151,70", "127,24", "—", "133,67", "Parziale"],
]);
assert.ok(gmeDryRunSources(months)[0].documents.some((doc) => doc.url === NEWSLETTER && /Newsletter n\. 209, Tabella 1/.test(doc.label)));
// Values unchanged: the displayed text reads back to the same number.
for (const [index, [, f1, f2, f3, punop]] of read.entries()) {
  assert.deepEqual([rows[index].f1, rows[index].f2, rows[index].f3, rows[index].punop].map((text) => Number(text.replace(",", "."))), [f1, f2, f3, punop]);
}
// No technical codes, no links and no unit repeated in the table rows.
assert.doesNotMatch(JSON.stringify(rows.map((row) => [row.monthLabel, row.f1, row.f2, row.f3, row.punop, row.status])), /_|http|€|MWh|READY|PUN_INDEX/);
assert.equal(gmePrice(1234.5), "1234,50", "no thousands separator: no line breaks inside numbers");
assert.equal(gmePrice(0.123456), "0,12346");
assert.equal(gmeMonthLabel("2026-01"), "Gen 2026");
assert.deepEqual(["2026-11", "2026-10", "2026-06", "2027-01"].map(gmeMonthName), ["Novembre 2026", "Ottobre 2026", "Giugno 2026", "Gennaio 2027"]); assert.equal(gmeMonthLabel("2026-12"), "Dic 2026");

// Partial and missing data.
const [partial, missing, onlyPunop] = gmeDryRunRows([
  { month: "2026-12", state: "READY_DRY_RUN", bands: { f1: 1, f2: 2, f3: 3, url: pdf("b") }, punop: { value: null, label: null, url: null, errors: ["GME_PUNOP_NOT_PUBLISHED_YET"] }, errors: [] },
  { month: "2027-01", state: "INCOMPLETE", bands: null, punop: null, errors: ["GME_BANDS_PDF_NOT_FOUND"] },
  { month: "2027-02", state: "INCOMPLETE", bands: null, punop: { value: 99.1, label: null, url: pdf("p"), errors: [] }, errors: [] },
]);
assert.equal(partial.status, "Parziale"); assert.equal(partial.punop, "—");
assert.equal(missing.status, "Non disponibile"); assert.deepEqual([missing.f1, missing.f2, missing.f3, missing.punop], ["—", "—", "—", "—"]);
assert.equal(onlyPunop.status, "Parziale");

// Documents and provenance, apart from the values.
const sources = gmeDryRunSources(months);
assert.equal(sources[0].monthLabel, "Nov 2026");
assert.deepEqual(sources[0].documents.map((doc) => doc.url), [pdf("bands-2026-11"), NEWSLETTER, pdf("300-05-2026-11")]);
assert.match(sources[1].outcome, /GME_NEWSLETTER_NOT_PUBLISHED_YET/);

// The panel uses the new table: seven columns (PUN Index GME since 23/12/2026), unit once in the header, the single note under the table, sources in a separate block.
const panel = await (await import("node:fs/promises")).readFile("app/components/TestAreaPanel.tsx", "utf8");
const table = panel.slice(panel.indexOf("function PunTable("), panel.indexOf("function TestAreaPunDryRun("));
assert.equal((table.match(/€\/MWh/g) ?? []).length, 1, "€/MWh una sola volta");
for (const header of [">Mese<", ">F1<", ">F2<", ">F3<", ">PUN Index GME<", ">PUNop 300/05<", ">Stato<"]) assert.ok(table.includes(header), header);
assert.ok(table.includes("PUN Index GME: Newsletter GME, Tabella 1")); assert.ok(!table.includes("fonte non configurata")); assert.ok(table.includes("Documenti ufficiali e provenienza"));
assert.ok(table.indexOf("gme-table-scroll") < table.indexOf("<table"), "scorrimento orizzontale");
const css = await (await import("node:fs/promises")).readFile("app/globals.css", "utf8");
assert.match(css, /\.gme-table-scroll \{ overflow-x: auto;/); assert.match(css, /\.gme-table th, \.gme-table td \{ border: 1px solid/); assert.match(css, /white-space: nowrap/);
// Riquadro «Pubblica»: months by name, never «2026-11», no service state codes.
const publish = panel.slice(panel.indexOf("function TestAreaPunPublish("));
assert.ok(publish.includes("ready.map((row) => gmeMonthName(row.month))") && publish.includes("${gmeMonthName(row.month)} ("), "mesi per nome nel riquadro Pubblica");
assert.ok(!/row\.state :/.test(publish), "nessun codice di stato nel riquadro Pubblica");
// Tony 17/12/2026 (16:10Z): visible confirmation field, label «Scrivi PUBBLICA per confermare», button disabled until the exact word.
assert.ok(publish.includes('className="test-area-publish-confirm"') && /Scrivi <strong>\{TEST_AREA_PUBLISH_CONFIRMATION\}<\/strong> per confermare/.test(publish), "etichetta di conferma");
assert.ok(publish.includes("typed.trim() !== TEST_AREA_PUBLISH_CONFIRMATION}"), "pulsante disabilitato senza la conferma esatta");
assert.match(css, /\.test-area-publish-confirm input \{[^}]*border:2px solid #94a3b8;[^}]*background:#fff;/);
console.log("GME_DRY_RUN_TABLE=PASS");
