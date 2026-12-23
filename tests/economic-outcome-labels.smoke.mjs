import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "node:module";
import { economicOutcome, outcomeHeading, outcomeTitle, quoteCostTable, OUTCOME_LABEL } from "../app/lib/quote/economic-outcome.ts";
import { quoteCostSummary } from "../app/lib/quote/annual-saving.ts";
import { parseProposalPresentation } from "../app/lib/proposal/presentation.ts";
import { renderReceiptProposal } from "../app/lib/export/receipt-pdf.ts";

register("./node-tsx-render-loader.mjs", import.meta.url);
const { QuoteCosts } = await import("../app/components/QuickQuoteFlow.tsx");
const plain = (text) => String(text).replace(/[\u00a0\u202f]/g, " ");
const text = (html) => plain(html).replace(/<[^>]+>/g, "|");
const euro = (value) => `${value.toFixed(2).replace(".", ",")} €`;

// Tony (3/12/2026, "INTERVENTO 2 — Confronto economico"): the outcome in words, never a maggior costo under «Risparmio».
assert.equal(economicOutcome(4.14), "SAVING");
assert.equal(economicOutcome(-4.14), "EXTRA_COST");
assert.equal(economicOutcome(0), "EQUAL");
assert.equal(economicOutcome(0.004), "EQUAL", "within half a cent");
assert.equal(economicOutcome(-0.004), "EQUAL");
assert.equal(economicOutcome(10, false), "UNDETERMINED", "an incomplete comparison never says risparmio");
assert.equal(economicOutcome(null), "UNDETERMINED");
assert.equal(outcomeHeading(["EXTRA_COST", "EXTRA_COST"]), "Maggior costo");
assert.equal(outcomeHeading(["SAVING", "EXTRA_COST"]), "Differenza economica");
assert.equal(outcomeTitle("EQUAL", "annuo previsto", "annua prevista"), "Nessuna differenza annua prevista");
assert.equal(outcomeTitle("EXTRA_COST", "sulla bolletta caricata"), "Maggior costo sulla bolletta caricata");
console.log("ECONOMIC_OUTCOME_RULE=PASS");

// The real case: bill ELIOS EE20365/2026. Period 62,90 € against 67,04 € (one-off 1,65 €), recurring 62,90 € against 65,39 €,
// comparable month 79,08 € against 80,05 €, year 948,90 € against 962,24 €: a maggior costo on every row.
const elios = quoteCostSummary({ currentTotal: 62.9, offerTotal: 67.04, oneOff: { net: 1.65, taxes: 0, total: 1.65 } }, 1, { saving: -13.34, current: 948.9, oneOff: 1.65, recurringSaving: -11.69 });
assert.deepEqual([elios.periodSaving, elios.periodRecurringSaving, elios.monthly.current, elios.monthly.offer, elios.monthly.saving, elios.annual.current, elios.annual.offer, elios.annual.saving], [-4.14, -2.49, 79.08, 80.05, -0.97, 948.9, 962.24, -13.34], "formulas unchanged");
const eliosTable = quoteCostTable(elios, euro);
assert.equal(eliosTable.heading, "Maggior costo");
assert.deepEqual(eliosTable.rows.map((row) => [row.key, row.difference]), [["period", "4,14 €"], ["oneOff", "—"], ["recurring", "2,49 €"], ["monthly", "0,97 €"], ["annual", "13,34 €"]]);
const eliosHtml = text(renderToStaticMarkup(createElement(QuoteCosts, { costs: elios, taxesIncluded: false })));
assert.match(eliosHtml, /\|Maggior costo\|/);
assert.doesNotMatch(eliosHtml, /Risparmio/, "a maggior costo is never shown as risparmio");
assert.doesNotMatch(eliosHtml, /-\s?\d|−\s?\d/, "no negative amounts");
assert.doesNotMatch(eliosHtml, /€\s*€/, "one euro sign");
for (const value of ["62,90 €", "67,04 €", "4,14 €", "65,39 €", "2,49 €", "79,08 €", "80,05 €", "0,97 €", "948,90 €", "962,24 €", "13,34 €"]) assert.ok(eliosHtml.includes(value), `ELIOS shows ${value}`);
console.log("ELIOS_EE20365_MAGGIOR_COSTO=PASS");

// A real saving: the same table with the signs reversed reads «Risparmio» and positive amounts.
const saving = quoteCostSummary({ currentTotal: 67.04, offerTotal: 62.9, oneOff: null }, 1, { saving: 13.34, current: 962.24, oneOff: 0, recurringSaving: 13.34 });
const savingTable = quoteCostTable(saving, euro);
assert.equal(savingTable.heading, "Risparmio");
assert.deepEqual(savingTable.rows.map((row) => row.difference), ["4,14 €", "1,11 €", "13,34 €"]);
console.log("SAVING_TABLE=PASS");

// Same cost: «Nessuna differenza».
const equal = quoteCostSummary({ currentTotal: 62.9, offerTotal: 62.9, oneOff: null }, 1, { saving: 0, current: 948.9, oneOff: 0, recurringSaving: 0 });
const equalTable = quoteCostTable(equal, euro);
assert.equal(equalTable.heading, "Nessuna differenza");
assert.deepEqual(equalTable.rows.map((row) => row.difference), ["Nessuna differenza", "Nessuna differenza", "Nessuna differenza"]);
console.log("EQUAL_TABLE=PASS");

// Mixed outcomes (cheaper on this bill, dearer over the year with the one-off): neutral heading, the outcome on every row.
const mixed = quoteCostSummary({ currentTotal: 70, offerTotal: 68, oneOff: { net: 5, taxes: 0, total: 5 } }, 1, { saving: -3, current: 840, oneOff: 5, recurringSaving: 2 });
const mixedTable = quoteCostTable(mixed, euro);
assert.equal(mixedTable.heading, "Differenza economica");
assert.deepEqual(mixedTable.rows.map((row) => row.difference), ["Risparmio 2,00 €", "—", "Risparmio 7,00 €", "Risparmio 0,17 €", "Maggior costo 3,00 €"]);
const mixedHtml = text(renderToStaticMarkup(createElement(QuoteCosts, { costs: mixed, taxesIncluded: true })));
assert.match(mixedHtml, /\|Differenza economica\|/);
assert.match(mixedHtml, /Maggior costo 3,00 €/);
assert.doesNotMatch(mixedHtml, /€\s*€/);
console.log("MIXED_TABLE_NEUTRAL_HEADING=PASS");

// The proposal PDF says the same: ELIOS is a maggior costo on the bill, per month and per year, never a risparmio.
const presentation = (savings, savingsPercent, annualSaving, annualCurrent, costs) => parseProposalPresentation(JSON.parse(JSON.stringify({
  customerName: "Cliente di prova", supplyLabel: "", billSupplier: "ELIOS", billOfferName: "", offerSupplier: "Venditore", offerName: "Offerta", offerCode: "T",
  periodLabel: "01/10/2026 - 31/10/2026", consumptionLabel: "", taxesIncluded: false, sameOffer: false, currentTotal: 62.9, offerTotal: 67.04, savings, savingsPercent,
  annualSaving, annualCurrent, annualBasisLabel: "", validUntil: null, rows: [], comparison: [], excluded: [], scontrino: [], billScontrino: [], costs,
})));
const pdfOf = (value) => Buffer.from(renderReceiptProposal({ generatedAt: "2026-12-03T00:00:00.000Z", customer: { displayName: "Cliente di prova" }, selectedOffer: { supplier: "Venditore", offerCode: "T" } }, value, null)).toString("latin1");
const eliosPdf = pdfOf(presentation(-4.14, -6.58, -13.34, 948.9, elios));
// The PDF wraps long sentences into several text lines: read them joined.
const pdfText = (pdf) => (pdf.match(/\((?:[^()\\]|\\.)*\)\s*Tj/g) ?? []).map((line) => line.replace(/\)\s*Tj$/, "").slice(1)).join(" ");
for (const title of ["MAGGIOR COSTO ANNUO", "MAGGIOR COSTO MENSILE", "MAGGIOR COSTO SULLA BOLLETTA", "maggior costo ricorrente 2,49"]) assert.ok(pdfText(eliosPdf).includes(title), `PDF: ${title}`);
assert.ok(!/RISPARMIO|risparmio ricorrente/.test(eliosPdf), "the PDF never calls the maggior costo a risparmio");
assert.ok(!eliosPdf.includes("-13,34") && !eliosPdf.includes("-4,14"), "positive amounts");
const savingPdf = pdfOf(presentation(4.14, 6.17, 13.34, 962.24, saving));
assert.ok(savingPdf.includes("RISPARMIO ANNUO") && !savingPdf.includes("MAGGIOR COSTO"));
const equalPdf = pdfOf(presentation(0, 0, 0, 948.9, equal));
assert.ok(equalPdf.includes("NESSUNA DIFFERENZA ANNUA") && !/RISPARMIO|MAGGIOR COSTO/.test(equalPdf));
console.log("PROPOSAL_PDF_OUTCOME=PASS");

// The screen's cards, labels and badges use the same rule.
const flow = readFileSync(new URL("../app/components/QuickQuoteFlow.tsx", import.meta.url), "utf8");
assert.match(flow, /const headline = same \? sameCteHeadline\(receipt\.savingsPercent, sameOfferDifferences\(receipt\)\) : outcomeTitle\(billOutcome, "sulla bolletta caricata"\);/);
assert.match(flow, /outcomeTitle\(economicOutcome\(annualSaving\), "annuo previsto", "annua prevista"\)/);
assert.match(flow, /index === 0 && savingDetermined\(offer\.receipt\) && economicOutcome\(offer\.receipt\.savings\) === "SAVING" \? <span className="status-badge positive">La più conveniente<\/span>/, "never «La più conveniente» for a maggior costo");
assert.match(flow, /<small className="negative">\{OUTCOME_LABEL\.UNDETERMINED\}<\/small>/);
assert.doesNotMatch(flow, /"Costo in più|"Più cara"|Risparmio non determinabile/);
assert.equal(OUTCOME_LABEL.UNDETERMINED, "Confronto non determinabile");
console.log("SCREEN_LABELS_OUTCOME=PASS");
