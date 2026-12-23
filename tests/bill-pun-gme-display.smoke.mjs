import assert from "node:assert/strict";

import { estimateBillSpread, billDeclaredPun, billIndexStructure } from "../app/lib/market/bill-spread.ts";
import { billReadSections } from "../app/lib/ui/bill-read-details.ts";
import { buildBillAnalystReview } from "../app/lib/foundation/bill-analyst-review.ts";

// Tony (20/11/2026, "PUN esclusivamente da archivio ufficiale GME"): the official PUN comes only from the approved GME archive;
// the PUN the seller prints is shown apart, for comparison, and never replaces it. Synthetic copy of the ELIOS September 2026
// case (offer "a fasce", formula table with PUN F1/F2/F3 and an unbanded SPREAD row): no customer, POD or document number.
const found = (value) => ({ value, status: "FOUND" });
const fact = (code, value) => ({ code, value, status: "FOUND" });
const priceRow = (label, unitPrice) => ({ page: 2, label, period: null, unitPrice });
const extraction = (rows, facts, consumption = [31.31, 22.03, 39.07]) => ({
  vector: found("EE"), f1Consumption: found(consumption[0]), f2Consumption: found(consumption[1]), f3Consumption: found(consumption[2]),
  extendedFacts: facts, economicChargeLines: [], documentPriceRows: rows,
});
const rate = (value) => ({ unit: "EUR_PER_MWH", currency: "EUR", value });
const gme = (recordId, version, sourceId, updatedAt, monthly, f1, f2, f3, status = "APPROVED", month = "2026-09") => ({
  archiveId: recordId, status, vector: "EE", index: "PUN", month, updatedAt,
  record: { recordId, version, vector: "EE", index: "PUN", month, monthly: rate(monthly), f1: rate(f1), f2: rate(f2), f3: rate(f3), source: { authority: "GME", sourceType: "OFFICIAL", sourceId, name: sourceId, url: "https://gme.mercatoelettrico.org/" } },
});
const archive = [
  gme("gme-pun-2026-09", "1", "GME_MGP_ANNUAL_ARCHIVE", "2026-10-22T00:00:00Z", 207.5422, 206.3505, 227.5762, 197.0241),
  gme("gme-pun-2026-09-v2", "2", "GME_PREZZO_MEDIO_FASCE", "2026-11-06T00:00:00Z", 207.54125, 206.35, 227.58, 197.02),
  // A rejected record is never read, whatever its values.
  gme("gme-pun-2026-09-rejected", "3", "GME_PREZZO_MEDIO_FASCE", "2026-11-19T00:00:00Z", 999, 999, 999, 999, "REJECTED"),
];
const official = () => true;
const close = (actual, expected, label) => assert.ok(Math.abs(actual - expected) < 1e-9, `${label}: ${actual} != ${expected}`);
const elios = (rows = [priceRow("PUN F1", "0,20635"), priceRow("PUN F2", "0,22758"), priceRow("PUN F3", "0,19702"), priceRow("SPREAD", "0,012"), priceRow("DISPACCIAMENTO", "0,011021")]) =>
  extraction(rows, [fact("PRICE_MECHANISM_RAW", "a prezzo variabile"), fact("PRICE_TIME_STRUCTURE_RAW", "a fasce"), fact("INDEX_NAME", "PUN, periodicità di aggiornamento mensile"), fact("SPREAD", "0,012 €/kWh")]);

// 1. ELIOS: an offer "a fasce" with an unbanded spread row is a band offer, not monorario.
const bands = estimateBillSpread(elios(), ["2026-09"], archive, official, "2026-11-20");
assert.equal(bands.status, "CALCULATED");
assert.equal(bands.structure, "F1_F2_F3");
close(bands.spread, 0.012, "spread printed on the bill");
// 2. Official GME values, monthly and per band apart, from the approved version 2 (PDF "Prezzo medio per fasce").
assert.deepEqual(bands.referenceBands.map((item) => item.band), ["F1", "F2", "F3"]);
close(bands.referenceBands[0].pun, 0.20635, "GME F1"); close(bands.referenceBands[1].pun, 0.22758, "GME F2"); close(bands.referenceBands[2].pun, 0.19702, "GME F3");
// Tony 17/12/2026: the archived monthly value is history, never used as PUN Index (source not configured).
assert.equal(bands.referenceMonthly, null, "GME monthly not used");
assert.deepEqual(bands.referenceSources.map((item) => [item.month, item.recordId, item.version, item.sourceId, item.status]), [["2026-09", "gme-pun-2026-09-v2", "2", "GME_PREZZO_MEDIO_FASCE", "APPROVED"]]);
// 3. The seller's PUN, kept apart.
assert.deepEqual(bands.declaredPun.map((item) => [item.band, item.pun]), [["F1", 0.20635], ["F2", 0.22758], ["F3", 0.19702]]);
console.log("PUN_GME_ELIOS_BANDS=PASS");

// 4. A seller PUN different from GME never replaces it: the official values and the spread stay the same.
const differs = estimateBillSpread(elios([priceRow("PUN F1", "0,30000"), priceRow("PUN F2", "0,30000"), priceRow("PUN F3", "0,30000"), priceRow("SPREAD", "0,012")]), ["2026-09"], archive, official, "2026-11-20");
close(differs.referenceBands[0].pun, 0.20635, "GME F1 kept"); assert.equal(differs.referenceMonthly, null, "GME monthly not used"); close(differs.spread, 0.012, "spread kept");
assert.deepEqual(differs.declaredPun.map((item) => item.pun), [0.3, 0.3, 0.3]);
// Missing GME month: nothing official is shown and the bill's PUN does not fill the gap.
const absent = estimateBillSpread(elios(), ["2026-05"], archive, official, "2026-11-20");
assert.equal(absent.referenceBands, undefined);
assert.equal(absent.referencePun, undefined);
assert.equal(absent.referenceMonthly, null);
assert.deepEqual(absent.referenceSources, []);
assert.equal(absent.declaredPun.length, 3);
// Only approved records: an archive with the rejected one alone has no official PUN.
const rejectedOnly = estimateBillSpread(elios(), ["2026-09"], [archive[2]], official, "2026-11-20");
assert.equal(rejectedOnly.referenceMonthly, null); assert.deepEqual(rejectedOnly.referenceSources, []);
console.log("PUN_GME_NEVER_FROM_BILL=PASS");

// 5. A monorario offer stays monorario. Tony 17/12/2026: its reference (monthly PUN Index GME) has no authorised source, so no
// reference is shown and the bands are never used in its place; the seller's PUN stays apart.
const mono = estimateBillSpread(extraction([priceRow("PUN", "0,20754"), priceRow("SPREAD", "0,015")], [fact("PRICE_TIME_STRUCTURE_RAW", "monorario"), fact("INDEX_NAME", "PUN mensile")]), ["2026-09"], archive, official, "2026-11-20");
assert.equal(mono.structure, "MONO");
assert.equal(mono.referencePun, null, "monorario: PUN Index GME mensile, fonte non configurata");
assert.deepEqual(mono.declaredPun.map((item) => [item.band, item.pun]), [["F0", 0.20754]]);
// No structure stated and nothing printed by band: still monorario, as before.
const plain = estimateBillSpread(extraction([priceRow("SPREAD", "0,015")], []), ["2026-09"], archive, official, "2026-11-20");
assert.equal(plain.structure, "MONO");
assert.equal(plain.declaredPun, undefined);
// A biorario statement keeps F1/F23.
const biorario = estimateBillSpread(extraction([priceRow("SPREAD", "0,015")], [fact("PRICE_TIME_STRUCTURE_RAW", "biorario F1 e F23")]), ["2026-09"], archive, official, "2026-11-20");
assert.equal(biorario.structure, "F1_F23");
console.log("PUN_GME_MONORARIO=PASS");

// 6. The time structure the V2 engine reads from the bill is unchanged (it decides the monthly PUN only for the same CTE).
assert.equal(billIndexStructure(elios()), "BANDS");
assert.equal(billIndexStructure(extraction([priceRow("PUN", "0,20754")], [fact("PRICE_TIME_STRUCTURE_RAW", "monorario")])), "MONO");
// Rows that add the markup to the index are not the seller's PUN.
assert.deepEqual(billDeclaredPun(extraction([priceRow("PUN F1 + spread", "0,21835"), priceRow("Prezzo energia PUN F2", "0,23958")], [])), []);
console.log("PUN_GME_V2_STRUCTURE_UNCHANGED=PASS");

// 7. "Dati letti": the seller's PUN is a read row of the contract section, apart from the official GME rows of the simulator.
const readBill = (sb) => ({ fields: {}, structuredBill: sb, resolvedVector: "EE", analystReview: buildBillAnalystReview({ id: "bill-fixture", fileName: "fixture.pdf", status: "REVIEW_REQUIRED", reviewState: "WORKING", currentVersionNumber: 1, currentApprovedVersionId: null, approvalReady: false, updatedAt: "2026-10-10T00:00:00.000Z", fields: {}, normalized: null, structuredBill: sb, resolvedVector: "EE", invoicePunReferences: [] }) });
const contract = billReadSections(readBill({ ...elios(), billingPeriod: { value: null, status: "NOT_FOUND" } })).find((section) => section.id === "CONTRACT");
const sellerPun = contract.rows.find((row) => row.label === "PUN dichiarato dal venditore");
assert.equal(sellerPun.state, "READ");
assert.equal(sellerPun.value, "F1 0,20635 · F2 0,22758 · F3 0,19702 €/kWh");
assert.match(sellerPun.note, /solo per confronto: il calcolo usa sempre il PUN ufficiale GME/);
assert.equal(billReadSections(readBill({ ...extraction([priceRow("SPREAD", "0,015")], []), billingPeriod: { value: null, status: "NOT_FOUND" } })).find((section) => section.id === "CONTRACT").rows.some((row) => row.label === "PUN dichiarato dal venditore"), false);
console.log("PUN_SELLER_READ_ROW=PASS");
