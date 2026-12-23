import assert from "node:assert/strict";
import { readNewsletterText } from "../services/dati-ufficiali/src/gme/newsletter.ts";

// Tony 23/12/2026: the monthly PUN Index GME comes only from the Newsletter GME, «Tabella 1: MGP, dati di sintesi». The real
// n. 209 (December 2026, report on November) has a second «Tabella 1» on crude oil and fuels in another section: it is never read
// as the MGP one, and a document with only that table gives no value. Text-level check with the wording of n. 209 (Tabella 1
// MGP: Baseload 248,85, Picco 276,73, Fuori picco 233,83 €/MWh, read by the coordinator on the original PDF).
const head = "NEWSLETTER DEL GME NUMERO 209 DICEMBRE 2026 REPORT │ Novembre 2026";
const fuels = "Tabella 1: Greggi e combustibili, quotazioni medie del mese Brent $/bbl 74,12 Baseload 999,99 €/MWh Gasolio 612,40";
const mgp = "Tabella 1: MGP, dati di sintesi PUN INDEX GME €/MWh Baseload 248,85 Picco 276,73 Fuori picco 233,83";
const prose = "Il Pun Index GME si porta a 248,85 €/MWh.";

const fuelsFirst = readNewsletterText(`${head} ${prose} ${fuels} ${mgp}`, "2026-11");
assert.equal(fuelsFirst.monthly, 248.85, "the MGP Tabella 1 is read even when the fuels Tabella 1 comes first");
assert.equal(fuelsFirst.number, "209");
const mgpFirst = readNewsletterText(`${head} ${prose} ${mgp} ${fuels}`, "2026-11");
assert.equal(mgpFirst.monthly, 248.85, "and when it comes after");
assert.notEqual(mgpFirst.monthly, 276.73, "Picco is never taken for Baseload");
assert.notEqual(mgpFirst.monthly, 233.83, "nor Fuori picco");

// Control: with only the fuels Tabella 1 there is no value.
const fuelsOnly = readNewsletterText(`${head} ${fuels}`, "2026-11");
assert.equal(fuelsOnly.monthly, null, "the fuels table alone gives no PUN Index");
assert.equal(fuelsOnly.checks.find((check) => check.code === "TABLE").ok, false);
// Control: a report on November is not October.
assert.equal(readNewsletterText(`${head} ${mgp}`, "2026-10").monthly, null);
console.log("newsletter-due-tabelle-1 smoke: ok");
