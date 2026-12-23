// Tony (18/12/2026, «completamento del motore di simulazione GAS»): test on the three gas CTEs archived for Energia Priva (BPower
// GAS TOP 26, GAS FAMILY 26, Gas CONDOMINI), exactly as stored (contract) with the words of their stored reading, on the ARERA
// CMEM PSV of the Area di Prova (September and November 2026) and on the quantities of the real gas bill archived for Energia
// Priva (BPower, 01/09–30/09/2026, 18 Smc, C 0,994858). No personal data of the bill is used.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createCteArchive } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { withOneOffRepair } from "../app/lib/cte/one-off-repair.ts";
import { gasIndexDefinitionFromReading, verifyGasIndex, statedPcs } from "../app/lib/cte/gas-index.ts";
import { createMarketArchive } from "../app/lib/market/service.ts";
import { LocalMarketArchiveRepository } from "../app/lib/market/repository.ts";
import { parseSimulationRequest } from "../app/lib/calculation/input.ts";
import { calculateApprovedOffer } from "../app/lib/calculation/engine.ts";
import { buildQuoteReceipt, VAT_RATE_NOT_PRINTED } from "../app/lib/quote/receipt.ts";
import { cteSaleState } from "../app/lib/cte/sale-window.ts";

const tenant = "tenant_energia-priva";
const approval = { status: "APPROVED", reviewer: "user_3823173a-823b-44be-8cd9-d0653fa0cced", reviewedAt: "2026-10-31T17:59:11.276Z", decisionId: "cte-approval" };
const money = (amount, unit) => ({ amount, currency: "EUR", unit, taxTreatment: "EXCLUDED" });
const fee = (feeId, label, amount, unit, extra = {}) => ({ feeId, label, amount, currency: "EUR", unit, taxTreatment: "EXCLUDED", ...extra });
const duration = { unit: "MONTHS", value: 12, sourceText: "Le presenti condizioni economiche saranno applicate per 12 mesi a partire dalla data di inizio della somministrazione." };
const base = (id, code, name, validity, eligibility, spread, terms) => ({
  schemaVersion: 1, recordType: "CTE", recordId: id, cteId: id, tenantId: tenant, version: "1", parentVersionId: null, approval,
  supplier: { supplierId: "01867000851", name: "BPower Energia S.p.A." }, offer: { offerId: code, code, name },
  validity, expiry: { status: "EXPIRES_ON", date: "2026-12-31" }, currency: "EUR", taxTreatment: "EXCLUDED", vector: "GAS", eligibility,
  pricing: { mode: "INDEXED", reference: "PSV", spread: money(spread, "EUR_PER_SMC") },
  commercialTerms: { imbalance: { status: "NOT_DECLARED", reason: "NOT_PROVIDED" }, commercialDiscounts: [], economicDuration: duration, ...terms },
});

// Contracts exactly as archived (cte-archives, version 2, APPROVED).
const TOP = "cte-ingestion-1d43a23d-98b9-4912-8507-7e27588f867c";
const FAMILY = "cte-ingestion-c87b7b75-738e-4d1c-9ff8-6da948b6e5f6";
const CONDOMINI = "cte-ingestion-e713d9b2-598e-4524-8ffe-eaa4c5095dea";
const voltura = "In caso di Voltura o Voltura con cambio fornitore o Subentro: corrispettivo una tantum pari a € 60,00 + Iva per il costo pratica (oltre a qualsiasi altro onere richiesto dal Distributore)";
const contracts = {
  [TOP]: base(TOP, "003888GSVML03XXXXXXXXXXBTOPGAS26", "GAS TOP 26", { periodStart: "2026-10-05", periodEnd: "2026-12-31" }, { customerTypes: ["NON_RESIDENTIAL"], allowedSupplyUses: ["OTHER_USE"] }, 0.15, {
    fixedFees: [fee(`${TOP}-fixed`, "Quote fisse", 180, "EUR_PER_YEAR")],
    variableFees: [fee(`${TOP}-variable`, "Quote variabili", 0.009, "EUR_PER_SMC", { lossTreatment: "NET_OF_LOSSES" })],
    oneOffFees: [fee(`${TOP}-one-off`, voltura, 60, "EUR_PER_CONTRACT")],
  }),
  [FAMILY]: base(FAMILY, "003888GSVML04XXXXXXXXXXXORGFAM26", "GAS FAMILY 26", { periodStart: "2026-10-05", periodEnd: "2026-12-31" }, { customerTypes: ["RESIDENTIAL"], allowedSupplyUses: ["DOMESTIC"] }, 0.18, {
    fixedFees: [fee(`${FAMILY}-fixed`, "Quote fisse", 168, "EUR_PER_MONTH")],
    variableFees: [fee(`${FAMILY}-variable`, "Quote variabili", 0.18, "EUR_PER_SMC", { lossTreatment: "NET_OF_LOSSES" })],
    oneOffFees: [fee(`${FAMILY}-one-off`, "Iva per il costo pratica", 60, "EUR_PER_CONTRACT")],
  }),
  [CONDOMINI]: base(CONDOMINI, "003888GSVML01XXXXXXXCONDOMINIGAS", "Gas CONDOMINI", { periodStart: "2026-01-01", periodEnd: "2026-12-31" }, { customerTypes: ["NON_RESIDENTIAL"], allowedSupplyUses: ["OTHER_USE"] }, 0.25, {
    fixedFees: [fee(`${CONDOMINI}-fixed`, "Quote fisse", 180, "EUR_PER_YEAR")],
    variableFees: [fee(`${CONDOMINI}-variable`, "Quote variabili", 0.013, "EUR_PER_SMC", { lossTreatment: "NET_OF_LOSSES" })],
    oneOffFees: [],
  }),
};
// The words of the stored readings (cte-records, approvedSnapshot.reviewFields and extractionNotes), as far as index and fees go.
const field = (fieldKey, sourceTextComplete, extra = {}) => ({ fieldKey, sourceText: sourceTextComplete, sourceTextComplete, ...extra });
const readings = {
  [TOP]: { approvedSnapshot: { reviewFields: [field("pricing.reference", "L'indice PSV è pari alla media aritmetica delle quotazioni day ahead e weekend presso l'hub PSV, rilevate da ICIS-Heren nel mese M di fornitura del gas"), field("commercialTerms.fixedFees", "Quota Fissa Gas business pari a 180 €/anno.", { periodicity: "anno", unit: "€/anno" })] }, extractionNotes: ["Spread: il corrispettivo fisso d'acquisto bloccato è 0,15 €/Smc, sommato all'indice PSV (valore settembre 2026: 0,84318 Eur/Smc)."] },
  [FAMILY]: { approvedSnapshot: { reviewFields: [field("pricing.reference", "Totale corrispettivi a consumo del venditore PSV + 0,18 €/Smc"), field("commercialTerms.fixedFees", "Totale corrispettivi fissi del venditore 168 €/PdR/anno; Si applica inoltre un Totale corrispettivi fissi del venditore fisso per l'intera durata contrattuale, fatturato in quote mensili pari a 14 €/mese.", { periodicity: "anno", unit: "€/mese" })] }, extractionNotes: ["Offerta gas domestica a prezzo variabile indicizzata al PSV (media mensile del PSV Price Assessment Day Ahead, ICIS Heren), PCS 0,03852 GJ/Smc, coefficiente C=1.", "Quota fissa: 168 €/PdR/anno fatturata in quote mensili da 14 €/mese (la stessa voce, non due quote distinte)."] },
  [CONDOMINI]: { approvedSnapshot: { reviewFields: [field("pricing.reference", "Indice PSV"), field("commercialTerms.fixedFees", "Quota Fissa Gas business pari a 180 €/anno.", { periodicity: "anno", unit: "€/anno" })] }, extractionNotes: ["Spread: il corrispettivo fisso d'acquisto è 0,25 €/Smc; la scheda sintetica riporta il totale PSV + 0,29203 €/Smc"] },
};
const storedReadings = { get: async (_tenantId, id) => readings[id] ? { payload: readings[id] } : null };

// ARERA CMEM PSV as archived in the Area di Prova (market-archives arera-psv-2026-09 / 2026-11).
const cmem = (month, eurPerMwh, eurPerSmc, next) => ({
  schemaVersion: 1, recordType: "MONTHLY_MARKET_DATA", recordId: `arera-psv-${month}`, tenantId: tenant, version: "1", parentVersionId: null, vector: "GAS", index: "PSV", month,
  value: { unit: "EUR_PER_SMC", value: eurPerSmc, currency: "EUR" }, effectiveFrom: `${month}-01`, effectiveTo: next, publicationDate: "2026-12-15",
  source: { url: "https://www.arera.it/area-operatori/prezzi-e-tariffe/valore-cmemm-vulnerabili", name: `ARERA CMEM,m — media mensile PSV day-ahead (${eurPerMwh} €/MWh, PCS 0,038520 GJ/Smc)`, sourceId: "ARERA_CMEM_PSV_DAY_AHEAD", authority: "ARERA", sourceType: "OFFICIAL", sourceSha256: "3da016c91d799c7313b68cc94a24390cc5373390aa4cd84d5a5a71e6593f1007" },
  approval: { status: "APPROVED", reviewer: "market-regulatory-auto-refresh", reviewedAt: "2026-12-15T08:42:03.313Z", decisionId: `psv-${month}` },
});

const request = (month, next, customerCategory) => parseSimulationRequest({ schemaVersion: 1, tenantId: tenant, vector: "GAS", calculationDate: "2026-12-18", supplyPeriod: { periodStart: `${month}-01`, periodEnd: next }, customerCategory, currency: "EUR", taxTreatment: "EXCLUDED", consumption: { basis: "PERIOD", unit: "SMC", smc: 18, correctionCoefficient: { required: true, value: 0.994858 } } }, tenant);
const amountOf = (result, prefix) => result.components.filter((component) => component.componentId.startsWith(prefix)).reduce((total, component) => total + component.amount.minorUnits, 0) / 100;

// 1. Index definitions read from the CTEs (rule 3): verified, never replaced.
const definitions = Object.fromEntries(Object.entries(readings).map(([id, reading]) => [id, gasIndexDefinitionFromReading(reading)]));
assert.equal(verifyGasIndex(definitions[TOP], contracts[TOP].offer.code).methodology, "CORRESPONDING");
const family = verifyGasIndex(definitions[FAMILY], contracts[FAMILY].offer.code);
assert.equal(family.methodology, "TO_CONFIRM");
assert.match(family.reason, /Weekend/);
assert.equal(definitions[FAMILY].pcsGjPerSmc, 0.03852);
assert.equal(verifyGasIndex(definitions[CONDOMINI], contracts[CONDOMINI].offer.code).methodology, "NOT_DEFINED");
assert.equal(statedPcs("PCS pari a 0,039 GJ/Smc"), 0.039);
assert.equal(statedPcs("PCS 10,69 kWh/Smc"), 10.69 * 3.6 / 1000);

const root = await mkdtemp(path.join(os.tmpdir(), "gas-engine-cte-reali-"));
try {
  const stored = new LocalCteArchiveRepository(path.join(root, "cte"));
  for (const contract of Object.values(contracts)) await createCteArchive(stored, { tenantId: tenant, contract, now: "2026-10-31T17:59:11.276Z", actor: "SMOKE" });
  const cteRepository = withOneOffRepair(stored, storedReadings);
  const marketRepository = new LocalMarketArchiveRepository(path.join(root, "market"));
  for (const record of [cmem("2026-09", "78,8021", 0.843182, "2026-10-01"), cmem("2026-11", "90,1233", 0.964319, "2026-12-01")]) await createMarketArchive(marketRepository, { tenantId: tenant, record, now: "2026-12-15T08:42:03.313Z", actor: "SMOKE" });

  // 2. The archived FAMILY 26 is read back with its fixed fee per year (168 €/anno = 14 €/mese); nothing is written.
  const familyRecord = await cteRepository.get(tenant, FAMILY);
  assert.deepEqual(familyRecord.versions[0].contract.commercialTerms.fixedFees.map((item) => [item.amount, item.unit]), [[168, "EUR_PER_YEAR"]]);
  assert.equal((await stored.get(tenant, FAMILY)).versions[0].contract.commercialTerms.fixedFees[0].unit, "EUR_PER_MONTH");
  assert.equal(familyRecord.versions[0].contract.pricing.indexDefinition.pcsGjPerSmc, 0.03852);

  // 3. GAS FAMILY 26 and Gas CONDOMINI: «Confronto non determinabile», the CMEM is not used in place of their index.
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, request("2026-09", "2026-10-01", "RESIDENTIAL"), FAMILY), /GAS_INDEX_NOT_VERIFIED/);
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, request("2026-09", "2026-10-01", "NON_RESIDENTIAL"), CONDOMINI), /GAS_INDEX_NOT_VERIFIED/);

  // 4. GAS TOP 26 on the real bill's month and quantities (customer type set to business, as the CTE requires).
  const effectiveSmc = 18 * 0.994858; // 17,907444 Smc
  for (const [month, next, psv, mwh] of [["2026-09", "2026-10-01", 0.843182, "78.8021"], ["2026-11", "2026-12-01", 0.964319, "90.1233"]]) {
    const result = await calculateApprovedOffer(cteRepository, marketRepository, request(month, next, "NON_RESIDENTIAL"), TOP);
    const energy = result.components.find((component) => component.componentId === `energy:${month}`);
    assert.equal(energy.formulaId, "GAS_PSV_PLUS_SPREAD_TIMES_SMC");
    assert.equal(energy.formulaInputs.psvEurPerSmc, psv);
    assert.equal(energy.formulaInputs.psvEurPerMwh, mwh);
    assert.equal(energy.formulaInputs.pcsGjPerSmc, 0.03852);
    assert.equal(energy.formulaInputs.pcsOrigin, "ARERA_CMEM");
    assert.equal(energy.formulaInputs.marketSourceId, "ARERA_CMEM_PSV_DAY_AHEAD");
    assert.equal(energy.formulaInputs.marketPeriod, `${month}-01/${next}`);
    assert.equal(energy.formulaInputs.indexMethodology, "CORRESPONDING");
    assert.equal(energy.formulaInputs.ctePriceFormula, "(PSV + spread) × Smc × C");
    assert.equal(energy.amount.minorUnits, Math.round((psv + 0.15) * effectiveSmc * 100));
    assert.equal(amountOf(result, "variable_fee:"), Math.round(0.009 * effectiveSmc * 100) / 100);
    assert.equal(amountOf(result, "fixed_fee:"), 15);
    // The 60 € «Voltura o Subentro» one-off is not a charge of a change of supplier.
    assert.equal(result.components.some((component) => component.category === "ONE_OFF_FEE"), false);
    assert.ok(result.warnings.includes(`GAS_ONE_OFF_CONDITIONAL_EXCLUDED:${TOP}-one-off`));
    console.log(`GAS_TOP_26_${month}=PSV ${psv} €/Smc (${mwh} €/MWh, PCS 0,03852) energia ${energy.amount.minorUnits / 100} € quota variabile ${amountOf(result, "variable_fee:")} € quota fissa ${amountOf(result, "fixed_fee:")} € totale materia gas ${result.totalCommercialCost.minorUnits / 100} €`);
  }
  const november = await calculateApprovedOffer(cteRepository, marketRepository, request("2026-11", "2026-12-01", "NON_RESIDENTIAL"), TOP);
  assert.equal(november.totalCommercialCost.minorUnits, Math.round((0.964319 + 0.15) * effectiveSmc * 100) + Math.round(0.009 * effectiveSmc * 100) + 1500);

  // 4b. Tony (18/12/2026, «solo CTE effettivamente in vigore»): the gas CTEs follow the same sale window as the electricity ones,
  //     last day of subscription (31/12/2026) included in Europe/Rome, expired from 01/01/2027, also on a direct engine call.
  for (const contract of Object.values(contracts)) {
    assert.equal(cteSaleState(contract, "2026-12-31T22:59:59.000Z"), "ACTIVE");
    assert.equal(cteSaleState(contract, "2026-12-31T23:00:00.000Z"), "EXPIRED");
  }
  const lateRequest = parseSimulationRequest({ ...request("2026-11", "2026-12-01", "NON_RESIDENTIAL"), calculationDate: "2027-01-01" }, tenant);
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, lateRequest, TOP), /CTE_EXPIRED|CTE_VALIDITY_MISMATCH/);

  // 5. A CTE that states its own PCS has the €/MWh converted with it (here 0,0390 GJ/Smc: 90,1233 × 0,039 ÷ 3,6).
  const ownPcs = { ...contracts[TOP], recordId: "cte-own-pcs", cteId: "cte-own-pcs", offer: { offerId: "OWN-PCS", code: "OWN-PCS", name: "Prova PCS" } };
  await createCteArchive(stored, { tenantId: tenant, contract: ownPcs, now: "2026-10-31T17:59:11.276Z", actor: "SMOKE" });
  readings["cte-own-pcs"] = { approvedSnapshot: { reviewFields: [field("pricing.reference", "L'indice PSV è pari alla media aritmetica delle quotazioni day ahead e weekend presso l'hub PSV, rilevate da ICIS-Heren nel mese M, convertita con PCS 0,0390 GJ/Smc")] } };
  const converted = await calculateApprovedOffer(cteRepository, marketRepository, request("2026-11", "2026-12-01", "NON_RESIDENTIAL"), "cte-own-pcs");
  const ownEnergy = converted.components.find((component) => component.componentId === "energy:2026-11");
  assert.equal(ownEnergy.formulaInputs.pcsOrigin, "CTE");
  assert.equal(ownEnergy.formulaInputs.psvEurPerSmc, Math.round(90.1233 * 0.039 / 3.6 * 1e6) / 1e6);

  // 6. Comparison with the real bill (rules 5–6): materia gas, regulated, taxes and total apart; network, oneri and taxes have
  //    no official gas source, so the saving is «Confronto non determinabile» and lists what is missing.
  const totals = { sellerEnergyTotal: 33.93, sellerCommercializationTotal: null, sellerOtherTotal: null, regulatedNetworkTotal: 14.49, systemChargesTotal: 0, taxTotal: 10.78, total: 59.2 };
  const september = await calculateApprovedOffer(cteRepository, marketRepository, request("2026-09", "2026-10-01", "NON_RESIDENTIAL"), TOP);
  // Real bill, September 2026: vendita 19,93 (quota consumi) + 14,00 (quota fissa); rete e oneri 8,26 + 6,23; accise e IVA 10,78;
  // altre partite (deposito cauzionale 49,00, una tantum app 1,50) outside the comparison. Comparable total 59,20 of 109,70.
  const receipt = buildQuoteReceipt({ vector: "GAS", offerSupplyCost: september.totalCommercialCost.minorUnits / 100, analysis: { components: [], totals }, domestic: false, validUntil: null, warnings: september.warnings });
  assert.deepEqual(receipt.rows.map((row) => row.key), ["ENERGY", "NETWORK", "SYSTEM", "TAXES"]);
  // QuickQuoteFlow.savingDetermined/missingComponents add receipt.officialMissing: the saving is then not determined.
  // Collaudo economico 23/12/2026 (Tony 18/11: «Mai 22% automatico»): this synthetic analysis prints no IVA rate, so the offer's
  // IVA is listed as missing too (expectation changed: it was 2 items).
  assert.equal(receipt.officialMissing.length, 3);
  assert.ok(receipt.officialMissing.some((item) => /aliquota non esposta in bolletta/.test(item)));
  assert.ok(receipt.officialMissing.some((item) => /tariffe ARERA di distribuzione/.test(item)));
  assert.ok(receipt.officialMissing.some((item) => /accise e addizionale regionale/.test(item)));
  console.log(`CONFRONTO_BOLLETTA_SETTEMBRE=${JSON.stringify(receipt.rows.map((row) => [row.key, row.current, row.offer]))} totale bolletta ${receipt.currentTotal} offerta ${receipt.offerTotal} differenza ${receipt.savings}`);
  // Electricity receipts get none of the gas items; with no IVA rate printed only the offer's IVA is missing (23/12/2026).
  assert.deepEqual(buildQuoteReceipt({ vector: "EE", offerSupplyCost: 10, analysis: { components: [], totals }, domestic: false, validUntil: null }).officialMissing, [VAT_RATE_NOT_PRINTED]);
  assert.equal(buildQuoteReceipt({ vector: "EE", offerSupplyCost: 10, analysis: { components: [], totals }, domestic: false, validUntil: null, offerVatRate: 0.22 }).officialMissing, undefined, "an IVA rate chosen by the operator is not missing");
} finally {
  await rm(root, { recursive: true, force: true });
}
console.log("gas-engine-cte-reali smoke: ok");
