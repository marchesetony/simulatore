import assert from "node:assert/strict";

import { parseSimulationRequest } from "../app/lib/calculation/input.ts";
import { calculatePreparedOffer } from "../app/lib/calculation/engine.ts";
import { cteIndexOnlyLossFormula } from "../app/lib/cte/loss-formula.ts";
import { appliedConditions, unverifiedRegulatoryLines } from "../app/lib/export/comparison-facts.ts";
import { billDocumentNumber, excludedItemReason, invoiceReconciliation } from "../app/lib/quote/bill-reconciliation.ts";

// Tony (21/12/2026, "AUTORIZZO la correzione delle perdite di rete nel motore EE, limitatamente alle difformità
// documentate"):
// 1. Be Smile FLEX 25: "Applica esattamente la formula contrattuale: PUN Index GME × (1 + λ) + 0,05942 €/kWh. Il fattore
//    perdite non deve maggiorare lo spread." The correction follows each CTE's own written formula, never a rule for every
//    offer: a CTE that does not write it keeps the 15/11 treatment.
// 2. Capacity regolata: 386/2025/R/com art. 3 (555/2017 art. 18.1.c.ii) prices the capacity charge of TIV comma 34.8
//    "tenendo conto delle perdite di rete"; the value acquired from 338/2026 art. 4.1 is net of losses, so ×1,10 once, never
//    twice.
// 3. Fattura 070990E (06/11/2026): componenti confrontabili 211,23 + spese di sollecito 9,00 + RID impagato (fattura 064284E)
//    13,00 = 233,23 €, the two extraordinary items shown apart.
// 4. Results are derived from the formula in this test, never a predetermined saving. Synthetic data shaped on the bill
//    (October 2026, BT, F1 200 / F2 62 / F3 86 kWh) and on the Be Smile FLEX 25 wording.
const tenant = "tenant_perdite-formula-cte";
const fee = (feeId, label, amount, unit, lossTreatment) => ({ feeId, label, amount, currency: "EUR", unit, taxTreatment: "EXCLUDED", ...(lossTreatment ? { lossTreatment } : {}) });
const reference = { authority: "ARERA_TERNA", document: "TIS", article: "Art. 24" };
const lossReference = { lossMode: "OFFICIAL_REFERENCE", reference: { authority: "ARERA_TERNA", document: "TIS", table: "Tabella 4", column: "A" }, applicationTargets: ["DISPATCHING", "IMBALANCE", "COMMERCIALIZATION_FEE"], sourceEvidence: "incrementati del fattore ... Tabella 4, colonna A" };
const prepared = () => {
  const value = preparedOffer();
  value.version.contract.commercialTerms = { lossReference, dispatchingReference: value.offer.dispatchingReference, capacityMarketSchedule: value.offer.capacityMarketSchedule };
  return value;
};
const preparedOffer = () => ({
  record: { archiveId: "archive-relax", cteId: "cte-relax" },
  version: { versionId: "version-relax", contract: { tenantId: tenant, vector: "EE", version: "1", supplier: { name: "Fornitore sintetico" }, offer: { code: "RELAX-SYN", name: "Relax sintetica" }, commercialTerms: { lossReference } } },
  offer: {
    schemaVersion: 1, tenantId: tenant, sourceCteId: "cte-relax", sourceCteVersion: "1", approval: { status: "APPROVED" }, offerId: "offer-relax", supplierId: "syn", offerCode: "RELAX-SYN", offerName: "Relax sintetica",
    currency: "EUR", taxTreatment: "EXCLUDED", validity: { periodStart: "2025-11-01", periodEnd: "2027-01-01" }, expiry: { status: "NO_EXPIRY_DECLARED", reason: "NOT_PROVIDED" }, vector: "EE",
    pricing: { mode: "INDEXED", reference: "PUN", spread: { amount: 0.025, currency: "EUR", unit: "EUR_PER_KWH", taxTreatment: "EXCLUDED" } },
    fixedFees: [fee("pcv", "Quote fisse", 15, "EUR_PER_MONTH")],
    // The CTE calls it "Commercializzazione", the archive row only "Quote variabili": the price's own "al netto delle
    // perdite" decides, not the label.
    variableFees: [fee("relax-variable", "Quote variabili", 0.003, "EUR_PER_KWH", "NET_OF_LOSSES")],
    imbalance: { status: "DECLARED", component: fee("relax-imbalance", "Sbilanciamento", 0.005, "EUR_PER_KWH", "NET_OF_LOSSES") },
    oneOffFees: [], commercialDiscounts: [],
    dispatchingReference: { mode: "OFFICIAL_PASS_THROUGH", reference, formula: "Corrispettivo Art. 24 TIS con fattore perdite Tabella 4 colonna A TIS", lossTreatment: "OFFICIAL_REFERENCE", snapshotValue: 0.01155, snapshotUnit: "EUR_PER_KWH", effectiveFrom: "2025-11-01", effectiveTo: "2026-12-31", sourceEvidence: "attualmente pari a 0,01155 Eur/kWh" },
    lossReference,
    capacityMarketSchedule: [
      { voltageScope: "LV", timeClass: "ALL", value: 0.00559, unit: "EUR_PER_KWH", mode: "OFFICIAL_PASS_THROUGH", effectiveFrom: "2025-11-01", effectiveTo: "2026-12-31", lossTreatment: "NOT_DECLARED", officialReference: { authority: "ARERA", document: "TIV", article: "comma 34.8 bis" }, sourceEvidence: "attualmente pari a 0,00559 Eur/kWh in bassa tensione" },
      { timeClass: "CAPACITY_MARKET_LIBERO", value: 0.007, unit: "EUR_PER_KWH", mode: "FIXED_VALUE", effectiveFrom: "2025-11-01", effectiveTo: "2026-12-31", lossTreatment: "GROSS_OF_LOSSES", sourceEvidence: "Capacity Market libero pari a 0,007 Eur/kWh al lordo delle perdite di rete" },
    ],
  },
  markets: [{ month: "2026-10", record: { vector: "EE", f1: { value: 233.39 }, f2: { value: 252.14 }, f3: { value: 215.88 } } }],
});
// The archive of the synthetic tenant: Terna TIDE Q4 2026 and the ARERA capacity values of 338/2026 (art. 4.1), both
// published net of losses. Runtime lookups are recorded to check the date they are asked for.
const tide = { componentCode: "DISPATCHING_TOTAL", regulatoryVariant: "TIDE", customerScope: "NON_DOMESTIC_BT", normalizedUnit: "EUR/KWH", normalizedValue: 0.009888, effectiveFrom: "2026-10-01", effectiveTo: "2027-01-01", officialIdentifier: "TERNA_TIDE_2026Q4", sourceReference: "https://www.terna.it/", retrievedAt: "2026-10-02T00:00:00.000Z" };
const capacity = (month, value) => ({ componentCode: "CAPACITY_MARKET", customerScope: "ALL_ELECTRICITY", normalizedUnit: "EUR/KWH", normalizedValue: value, effectiveFrom: `${month}-01`, effectiveTo: null, officialIdentifier: `338/2026/R/eel:art.4.1:${month}`, sourceReference: "https://www.arera.it/", retrievedAt: "2026-10-02T00:00:00.000Z" });
const stored = [tide, capacity("2026-10", 0.003423), capacity("2026-11", 0.003423), capacity("2026-12", 0.009243)];
const asked = [];
const deps = (resolver = { resolveDispatching: async (input) => { asked.push(input.effectiveAt); return null; }, resolveCapacity: async (input) => { asked.push(input.effectiveAt); return null; }, resolveLoss: async () => null }) => ({ regulatoryRuntimeResolver: resolver, regulatoryBridge: { list: async () => stored } });
const line = (result, predicate) => result.components.filter(predicate);
const bills = (overrides = {}) => parseSimulationRequest({
  schemaVersion: 1, tenantId: tenant, vector: "EE", calculationDate: "2026-11-14", supplyPeriod: { periodStart: "2026-10-01", periodEnd: "2026-11-01" },
  customerCategory: "NON_RESIDENTIAL", voltageLevel: "LV", currency: "EUR", taxTreatment: "EXCLUDED",
  consumption: { basis: "PERIOD", unit: "KWH", f1: 200, f2: 62, f3: 86 }, sourceBill: { billId: "bill-synthetic", version: "v1" }, ...overrides,
}, tenant);
const FORMULA_TEXT = "Commercializzazione pari a 0,003 €/kWh al netto delle perdite di rete; Sbilanciamento pari a 0,008 €/kWh al netto delle perdite di rete; PUN Index GME*(1+λ) + 0,05942 €/kWh";
const beSmile = (text = FORMULA_TEXT) => {
  const value = prepared();
  value.offer.pricing.spread.amount = 0.02;
  value.offer.lossSemantics = { present: true, rawText: text, appliesTo: "UNSPECIFIED", provenance: "Pagina 1 sezione 1.1; Scheda sintetica pagina 2" };
  value.offer.lossReference = { ...value.offer.lossReference, sourceEvidence: text };
  return value;
};
const losses = (result) => line(result, (component) => component.formulaInputs?.kind === "LOSSES");
const cents = (value) => Math.round(value * 100) / 100;
const PUN = { F1: 233.39, F2: 252.14, F3: 215.88 }; const KWH = { F1: 200, F2: 62, F3: 86 }; const LAMBDA = 0.1; const SPREAD = 0.02;

// The formula reader: only what the CTE writes.
assert.equal(cteIndexOnlyLossFormula([FORMULA_TEXT]), "PUN Index GME*(1+λ) + 0,05942 €/kWh");
assert.equal(cteIndexOnlyLossFormula(["PUN Index GME × (1 + λ) + 0,05942 €/kWh"]), "PUN Index GME × (1 + λ) + 0,05942 €/kWh");
assert.equal(cteIndexOnlyLossFormula(["(PUN + spread) × (1+λ)"]), null, "λ on the whole price: the spread bears losses");
assert.equal(cteIndexOnlyLossFormula(["Spread 0,02 €/kWh al netto delle perdite"]), null);
assert.equal(cteIndexOnlyLossFormula([undefined, null, ""]), null);

// 1. Formula respected: losses = kWh × λ × PUN, band by band; the spread bears none.
const corrected = await calculatePreparedOffer(bills(), beSmile(), deps());
const lossLines = losses(corrected);
assert.equal(lossLines.length, 3, "one losses line per band, never two");
for (const component of lossLines) {
  const band = component.formulaInputs.band;
  assert.equal(component.formulaInputs.spreadIncluded, 0);
  assert.equal(component.formulaInputs.indexIncluded, 1);
  assert.equal(component.formulaInputs.lossTreatment, "CTE_FORMULA_INDEX_ONLY");
  assert.equal(component.formulaInputs.contractFormula, "PUN Index GME*(1+λ) + 0,05942 €/kWh");
  assert.equal(component.amount.amount, cents(KWH[band] * LAMBDA * PUN[band] / 1000));
}
// The same CTE without the written formula (15/11 treatment): the spread also bears losses. The difference is the spread's
// share, derived here from the formula: Σ kWh × λ × spread = 348 × 0,1 × 0,02 = 0,70 € (IVA esclusa).
const previous = await calculatePreparedOffer(bills(), beSmile("Commercializzazione pari a 0,003 €/kWh al netto delle perdite di rete"), deps());
assert.ok(losses(previous).every((component) => component.formulaInputs.spreadIncluded === 1), "other CTEs keep their treatment");
const sum = (items) => cents(items.reduce((total, component) => total + component.amount.amount, 0));
const spreadShare = cents(Object.values(KWH).reduce((total, kwh) => total + kwh * LAMBDA * SPREAD, 0));
assert.equal(spreadShare, 0.7);
assert.equal(cents(sum(losses(previous)) - sum(losses(corrected))), spreadShare);
assert.equal(cents(previous.totalCommercialCost.amount - corrected.totalCommercialCost.amount), spreadShare, "only the spread share changes");
// Energy itself stays PUN + spread on the billed kWh (no λ on the spread anywhere).
const energy = line(corrected, (component) => component.category === "ENERGY");
assert.equal(sum(energy), cents(Object.keys(KWH).reduce((total, band) => total + cents(KWH[band] * (PUN[band] / 1000 + SPREAD)), 0)));

// 2. No duplicated losses: commercializzazione and sbilanciamento ×(1+λ) once on the billed kWh; the regulated capacity
// (338/2026 art. 4.1, net of losses) ×1,10 once on 348 kWh, never on kWh already grossed up; the Capacity Market libero
// "al lordo delle perdite" is not grossed up.
const fees = line(corrected, (component) => component.formulaInputs?.feeUnit === "EUR_PER_KWH" && ["VARIABLE_FEE", "IMBALANCE"].includes(component.category) && component.formulaInputs?.feeId);
for (const component of fees) {
  assert.equal(Number(component.formulaInputs.basisQuantity), 348);
  assert.equal(component.amount.amount, cents(component.formulaInputs.feeRate * 348 * (1 + LAMBDA)));
}
const regulated = line(corrected, (component) => component.formulaInputs?.capacityNature === "REGULATED");
assert.equal(regulated.length, 1);
assert.ok(Math.abs(regulated[0].formulaInputs.officialRate - 0.003423) < 1e-12, "the acquired official value");
assert.equal(regulated[0].formulaInputs.feeRate, 0.003765, "0,003423 × 1,10 once");
assert.equal(Number(regulated[0].formulaInputs.basisQuantity), 348);
assert.equal(regulated[0].formulaInputs.lossTreatment, "OFFICIAL_NET_OF_LOSSES");
assert.equal(regulated[0].amount.amount, cents(0.003765 * 348));
const libero = line(corrected, (component) => component.formulaInputs?.capacityNature === "CONTRACTUAL");
assert.equal(libero[0].formulaInputs.lossFactor, 0);
// Every component sums to the total: nothing is added outside the listed lines.
assert.equal(sum(corrected.components.filter((component) => component.sign !== "CREDIT")) - sum(corrected.components.filter((component) => component.sign === "CREDIT")), corrected.totalCommercialCost.amount);

// The PDF says what the factor was applied to and quotes the CTE formula (no generic "secondo la CTE").
const condition = appliedConditions({ vector: "EE", components: corrected.components }, { taxesIncluded: true })[0];
assert.match(condition, /sul solo indice, non sullo spread/);
assert.match(condition, /PUN Index GME\*\(1\+lambda\) \+ 0,05942/);
assert.doesNotMatch(condition, /λ/, "the PDF font has no Greek letters");
assert.match(appliedConditions({ vector: "EE", components: previous.components }, { taxesIncluded: true })[0], /sull'indice e sullo spread/);

// 3. Reconciliation of fattura 070990E.
const excluded = [{ label: "Altre partite - Spese di sollecito", amount: 9 }, { label: "Altre partite - Spese RID impagato della fattura 064284E emessa il 06/10/2026", amount: 13 }];
assert.deepEqual(invoiceReconciliation(211.23, excluded, 233.23), { comparable: 211.23, extraordinary: excluded, invoiceTotal: 233.23, status: "RICONCILIATA", gap: 0, cause: null });
// Tony 22/12/2026 18:02Z (regola 7): when items are missing the bill is never called reconciled, and the 13,00 € gap stays
// visible with its cause instead of disappearing.
const unreconciled = invoiceReconciliation(211.23, excluded.slice(0, 1), 233.23);
assert.equal(unreconciled.status, "NON_RICONCILIATA");
assert.equal(unreconciled.gap, 13);
assert.match(unreconciled.cause, /dato mancante nella lettura/);
assert.equal(invoiceReconciliation(null, excluded, 233.23), null);
assert.match(excludedItemReason(excluded[0].label), /sollecito/);
assert.match(excludedItemReason(excluded[1].label), /pagamento non andato a buon fine/);
assert.equal(billDocumentNumber(null, [{ text: "Documento n. 070990E del 06/11/2026" }]), "070990E");
assert.equal(billDocumentNumber("F-123", [{ text: "Documento n. 070990E" }]), "F-123");
assert.equal(billDocumentNumber(null, [{ text: "Totale bolletta 233,23 €" }]), "");

// Tony (21/12/2026, 16:02: "ALTRE SEI CTE BPOWER. Verifica la formula effettivamente scritta in ciascuna CTE. Applica la
// correzione delle perdite soltanto quando il contratto prevede lo stesso criterio. Non utilizzare una regola unica").
// The "Totale" line of each CTE as written. AZIENDA PROTETTA and Be Smile 11.25: read from the original PDF (SHA-256
// 563ece83… and 55202f75…, identical to the archived documents). The other four: the archived reading of the original
// (Scheda sintetica, pagina 2); the PDF itself is in the archive storage, not readable from the test environment.
const SIX = [
  { name: "AZIENDA PROTETTA", source: "PDF originale", text: "Totale PUN Index GME*(1+λ) + 0,05707 €/kWh", spread: 0.025, commercialization: 0.003, imbalance: 0.005 },
  { name: "Be Smile 11.25", source: "PDF originale", text: "Totale PUN Index GME*(1+λ) + 0,05612 €/kWh", spread: 0.02, commercialization: 0.003, imbalance: 0.005 },
  { name: "Be Smart", source: "lettura archiviata", text: "Prezzo Variabile; PUN Index GME*(1+λ) + 0,04159 €/kWh", spread: 0.01, commercialization: 0.002, imbalance: 0.005 },
  { name: "Be STRONG >80.000 Kwh/A", source: "lettura archiviata", text: "Totale PUN Index GME*(1+λ) + 0,03687 €/kWh", spread: 0.006, commercialization: 0.002, imbalance: 0.005 },
  { name: "Be Top 11.25", source: "lettura archiviata", text: "Totale PUN Index GME*(1+λ) + 0,04709 €/kWh", spread: 0.015, commercialization: 0.002, imbalance: 0.005 },
  { name: "Be Special NEW >50.000 Kwh/anno", source: "lettura archiviata", text: "Totale PUN Index GME*(1+λ) + 0,03444 €/kWh", spread: 0.008, commercialization: 0, imbalance: 0.005 },
];
const cte = (item, text) => {
  const value = beSmile(text);
  value.offer.pricing.spread.amount = item.spread;
  value.offer.variableFees[0].amount = item.commercialization;
  value.offer.imbalance.component.amount = item.imbalance;
  return value;
};
for (const item of SIX) {
  const written = `Commercializzazione pari a ${item.commercialization} €/kWh al netto delle perdite di rete; ${item.text}`;
  assert.ok(cteIndexOnlyLossFormula([written]), `${item.name}: formula read`);
  const result = await calculatePreparedOffer(bills(), cte(item, written), deps());
  const lines = losses(result);
  assert.equal(lines.length, 3, `${item.name}: one losses line per band`);
  for (const component of lines) {
    assert.equal(component.formulaInputs.spreadIncluded, 0, `${item.name}: λ never on the spread`);
    assert.equal(component.amount.amount, cents(KWH[component.formulaInputs.band] * LAMBDA * PUN[component.formulaInputs.band] / 1000), `${item.name}: λ × PUN`);
  }
  // Without the written formula the 15/11 treatment would also gross up the spread: the gap is the spread's share only.
  const without = await calculatePreparedOffer(bills(), cte(item, `Commercializzazione pari a ${item.commercialization} €/kWh al netto delle perdite di rete`), deps());
  // Each band line is rounded to the cent, so the gap may differ from 348 × λ × spread by one cent per total.
  assert.ok(Math.abs((without.totalCommercialCost.amount - result.totalCommercialCost.amount) - 348 * LAMBDA * item.spread) <= 0.011, `${item.name}: only the spread share`);
  // Commercializzazione and sbilanciamento "al netto delle perdite": ×(1+λ) once.
  for (const component of line(result, (entry) => entry.formulaInputs?.feeUnit === "EUR_PER_KWH" && ["VARIABLE_FEE", "IMBALANCE"].includes(entry.category) && entry.formulaInputs?.feeId)) assert.equal(component.amount.amount, cents(component.formulaInputs.feeRate * 348 * (1 + LAMBDA)), `${item.name}: ${component.label}`);
}
// The regulated capacity line says that its net-of-losses basis is not verified on the ARERA document (Tony 21/12, CAPACITY).
assert.equal(regulated[0].formulaInputs.lossBasisVerification, "NOT_VERIFIED_ON_SOURCE");
const unverifiedLines = unverifiedRegulatoryLines({ components: corrected.components });
assert.equal(unverifiedLines.length, 1);
assert.match(unverifiedLines[0], /non è verificato sul documento originale: importo applicato 1,31 €, senza il fattore 1,19 €/);

console.log("perdite-formula-cte-be-smile-flex: PASS");
