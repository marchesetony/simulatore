import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { syntheticElectricityCte, syntheticGasCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { createCteArchive } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { syntheticElectricityPun, syntheticGasPsv } from "../app/lib/energy/synthetic-fixtures.ts";
import { createMarketArchive, queryApprovedHistoricalMarketData } from "../app/lib/market/service.ts";
import { LocalMarketArchiveRepository } from "../app/lib/market/repository.ts";
import { atomicWriteJson, readJsonFile } from "../app/lib/archive/atomic.ts";
import { parseSimulationRequest } from "../app/lib/calculation/input.ts";
import { calculateApprovedOffer } from "../app/lib/calculation/engine.ts";
import { compareApprovedOffers } from "../app/lib/comparison/service.ts";

const tenant = "tenant_calculation-smoke";
const otherTenant = "tenant_other-smoke";
const approval = { status: "APPROVED", reviewer: "smoke-reviewer", reviewedAt: "2026-01-02T00:00:00.000Z", decisionId: "smoke-approval" };
const fee = (feeId, label, amount, unit) => ({ feeId, label, amount, currency: "EUR", unit, taxTreatment: "EXCLUDED" });
const price = (amount, unit) => ({ amount, currency: "EUR", unit, taxTreatment: "EXCLUDED" });
const nextMonth = (month) => { const [year, number] = month.split("-").map(Number); return new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 10); };

function cte(kind, id, options = {}) {
  const base = structuredClone(kind === "EE" ? syntheticElectricityCte : syntheticGasCte);
  const unit = kind === "EE" ? "EUR_PER_KWH" : "EUR_PER_SMC";
  const pricing = options.pricing ?? (kind === "EE"
    ? { mode: "FIXED", reference: "NONE", fixedPrice: price(0.2, unit), spread: { status: "DECLARED", component: fee(`${id}-spread`, "Spread", 0.01, unit) } }
    : { mode: "FIXED", reference: "NONE", fixedPrice: price(0.5, unit), spread: { status: "DECLARED", component: fee(`${id}-spread`, "Spread", 0.02, unit) } });
  const imbalance = options.imbalance ?? { status: "DECLARED", component: fee(`${id}-imbalance`, "Imbalance", kind === "EE" ? 0.002 : 0.003, unit) };
  return {
    ...base,
    recordId: id,
    cteId: id,
    tenantId: options.tenantId ?? tenant,
    approval: options.approval ?? approval,
    supplier: { supplierId: `${id}-supplier`, name: options.supplierName ?? `${id} Supplier` },
    offer: { offerId: `${id}-offer`, name: options.offerName ?? `${id} Offer`, code: options.offerCode ?? `${id}-CODE` },
    validity: options.validity ?? { periodStart: "2026-01-01", periodEnd: "2027-01-01" },
    expiry: options.expiry ?? { status: "NO_EXPIRY_DECLARED", reason: "NOT_PROVIDED" },
    eligibility: options.eligibility ?? (kind === "EE" ? { customerTypes: ["NON_RESIDENTIAL"], voltageLevels: ["LV"] } : { customerTypes: ["NON_RESIDENTIAL"] }),
    pricing,
    commercialTerms: {
      fixedFees: options.fixedFees ?? [fee(`${id}-fixed`, "Fixed monthly fee", kind === "EE" ? 4 : 5, "EUR_PER_MONTH")],
      variableFees: options.variableFees ?? [fee(`${id}-variable`, "Variable fee", kind === "EE" ? 0.003 : 0.004, unit)],
      imbalance,
      oneOffFees: options.oneOffFees ?? [fee(`${id}-oneoff`, "Activation", 2, "EUR_PER_CONTRACT")],
      commercialDiscounts: options.discounts ?? [fee(`${id}-discount`, "Discount", kind === "EE" ? 0.001 : 0.002, unit)],
    },
  };
}

function pun(month, id = `pun-${month}`) {
  return { ...structuredClone(syntheticElectricityPun), tenantId: tenant, recordId: id, version: "1", month, effectiveFrom: `${month}-01`, effectiveTo: nextMonth(month), publicationDate: nextMonth(month), approval };
}
function psv(month, id = `psv-${month}`) {
  return { ...structuredClone(syntheticGasPsv), tenantId: tenant, recordId: id, version: "1", month, effectiveFrom: `${month}-01`, effectiveTo: nextMonth(month), publicationDate: nextMonth(month), approval };
}
async function addMarket(repository, record) { return createMarketArchive(repository, { tenantId: tenant, record, now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" }); }
function eeRequest(overrides = {}) {
  return parseSimulationRequest({ schemaVersion: 1, tenantId: tenant, vector: "EE", calculationDate: "2026-01-15", supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-02-01" }, customerCategory: "NON_RESIDENTIAL", voltageLevel: "LV", currency: "EUR", taxTreatment: "EXCLUDED", consumption: { basis: "PERIOD", unit: "KWH", f1: 100, f2: 50, f3: 50 }, ...overrides }, tenant);
}
function gasRequest(overrides = {}) {
  return parseSimulationRequest({ schemaVersion: 1, tenantId: tenant, vector: "GAS", calculationDate: "2026-01-15", supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-02-01" }, customerCategory: "NON_RESIDENTIAL", currency: "EUR", taxTreatment: "EXCLUDED", consumption: { basis: "PERIOD", unit: "SMC", smc: 100, correctionCoefficient: { required: true, value: 1.02 } }, ...overrides }, tenant);
}

const root = await mkdtemp(path.join(os.tmpdir(), "calculation-comparison-")).catch((error) => { throw error; });
try {
  const cteRepository = new LocalCteArchiveRepository(path.join(root, "cte"));
  const marketRepository = new LocalMarketArchiveRepository(path.join(root, "market"));
  await addMarket(marketRepository, pun("2026-01"));
  await addMarket(marketRepository, pun("2026-02"));
  // Tony 17/12/2026: no source is authorised for the monthly PUN Index GME: a monthly value is refused at the archive.
  await assert.rejects(() => addMarket(marketRepository, { ...pun("2026-03"), monthly: { value: 90, currency: "EUR", unit: "EUR_PER_MWH" } }), /PUN_INDEX_SOURCE_NOT_CONFIGURED/);
  await addMarket(marketRepository, pun("2026-03"));
  await addMarket(marketRepository, psv("2026-01"));
  await addMarket(marketRepository, psv("2026-02"));

  const fixedEe = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-fixed"), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  // Tony 17/12/2026: an indexed CTE is calculated on the bands only when it defines the PUN per time band (GME «Prezzo medio per
  // fasce»); a CTE on the monthly PUN Index GME is «non determinabile» (source not configured).
  const indexedEe = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-indexed", { offerName: "Offerta PUN per fasce F1, F2, F3", pricing: { mode: "INDEXED", reference: "PUN", spread: price(0.01, "EUR_PER_KWH") } }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const punIndexEe = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-pun-index", { offerName: "PUN Index GME + spread", pricing: { mode: "INDEXED", reference: "PUN", spread: price(0.01, "EUR_PER_KWH") } }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const fixedGas = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("GAS", "cte-gas-fixed"), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const indexedGas = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("GAS", "cte-gas-indexed", { pricing: { mode: "INDEXED", reference: "PSV", spread: price(0.08, "EUR_PER_SMC"), indexDefinition: { text: "PSV: CMEM,m pubblicato da ARERA", pcsGjPerSmc: null, source: "CTE_READING" } } }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });

  const fixedEeResult = await calculateApprovedOffer(cteRepository, marketRepository, eeRequest(), fixedEe.archiveId);
  assert.equal(fixedEeResult.vector, "EE");
  assert.equal(fixedEeResult.totalCommercialCost.currency, "EUR");
  assert.ok(fixedEeResult.components.some((component) => component.formulaId === "EE_FIXED_PRICE_TIMES_KWH"));
  assert.deepEqual(fixedEeResult, await calculateApprovedOffer(cteRepository, marketRepository, eeRequest(), fixedEe.archiveId), "calculation must be reproducible");
  // Tony (28/10): "certamente il contributo una tantum solo sulla prima bolletta". A bill already issued with this CTE that
  // does not charge it is a later bill: no one-off fee. The first bill (it charges it) and a different supplier keep it.
  const oneOff = (result) => result.components.filter((component) => component.category === "ONE_OFF_FEE").length;
  const later = await calculateApprovedOffer(cteRepository, marketRepository, eeRequest(), fixedEe.archiveId, { currentOffer: { supplier: "cte-ee-fixed Supplier S.p.A.", offer: "Offerta cte-ee-fixed-CODE", oneOffBilled: false } });
  assert.equal(oneOff(fixedEeResult), 1); assert.equal(oneOff(later), 0);
  assert.equal(fixedEeResult.totalCommercialCost.minorUnits - later.totalCommercialCost.minorUnits, 200);
  assert.equal(oneOff(await calculateApprovedOffer(cteRepository, marketRepository, eeRequest(), fixedEe.archiveId, { currentOffer: { supplier: "cte-ee-fixed Supplier", offer: "cte-ee-fixed-CODE", oneOffBilled: true } })), 1);
  assert.equal(oneOff(await calculateApprovedOffer(cteRepository, marketRepository, eeRequest(), fixedEe.archiveId, { currentOffer: { supplier: "Altro fornitore", offer: "cte-ee-fixed-CODE", oneOffBilled: false } })), 1);

  const indexedEeRequest = eeRequest({ supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-03-01" }, consumption: { basis: "PERIOD", unit: "KWH", f1: 300, f2: 100, f3: 100, monthlyProfile: [{ month: "2026-01", f1: 150, f2: 50, f3: 25 }, { month: "2026-02", f1: 150, f2: 50, f3: 75 }] } });
  const indexedEeResult = await calculateApprovedOffer(cteRepository, marketRepository, indexedEeRequest, indexedEe.archiveId);
  assert.equal(indexedEeResult.marketData.length, 2);
  assert.equal(indexedEeResult.components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD").length, 6);
  // The CTE on the monthly PUN Index GME: never calculated on the bands in its place, whatever the bill.
  // Tony 23/12/2026: the source is the GME Newsletter, Tabella 1. Without the documented monthly value of the month the CTE stops
  // (never the bands in its place); with it, every kWh is priced on the monthly PUN Index only.
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, indexedEeRequest, punIndexEe.archiveId), /MARKET_MONTHLY_PUN_MISSING/);
  const newsletterMonthly = { value: 248.85, currency: "EUR", unit: "EUR_PER_MWH" };
  await addMarket(marketRepository, { ...pun("2026-04"), monthly: newsletterMonthly, officialComponents: { monthly: { sourceId: "GME_NEWSLETTER_PUN_INDEX", url: "https://gme.mercatoelettrico.org/Portals/0/Documents/Newsletter/20260515Newsletter.pdf", sha256: "a".repeat(64), newsletter: "209" } } });
  const aprilRequest = eeRequest({ supplyPeriod: { periodStart: "2026-04-01", periodEnd: "2026-05-01" }, consumption: { basis: "PERIOD", unit: "KWH", f1: 300, f2: 100, f3: 100 } });
  const punIndexEnergy = (await calculateApprovedOffer(cteRepository, marketRepository, aprilRequest, punIndexEe.archiveId)).components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD");
  assert.deepEqual(punIndexEnergy.map((component) => [component.formulaInputs.band, component.formulaInputs.punEurPerMwh, component.formulaInputs.quantityKwh]), [["F0", 248.85, 500]], "PUN Index CTE: monthly value only");
  // The CTE defined per band stays on the bands, even when the monthly PUN Index of the month is in the archive.
  const bandsWithMonthly = (await calculateApprovedOffer(cteRepository, marketRepository, aprilRequest, indexedEe.archiveId)).components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD");
  assert.deepEqual(bandsWithMonthly.map((component) => component.formulaInputs.band), ["F1", "F2", "F3"], "per-band CTE: bands only");
  // Tony (29/10, "stessa cte, stessa bolletta"): a monorario bill simulated with its own CTE needs the month's single PUN, as the
  // bill does: with no authorised monthly PUN Index it stops (17/12/2026), never falls back to the bands; any other CTE, or a bill
  // priced by band, keeps the F1/F2/F3 PUN.
  const marchRequest = eeRequest({ supplyPeriod: { periodStart: "2026-03-01", periodEnd: "2026-04-01" }, consumption: { basis: "PERIOD", unit: "KWH", f1: 300, f2: 100, f3: 100 } });
  const sameMono = { supplier: "cte-ee-indexed Supplier", offer: "cte-ee-indexed-CODE", oneOffBilled: false, indexStructure: "MONO" };
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, marchRequest, indexedEe.archiveId, { currentOffer: sameMono }), /MARKET_MONTHLY_PUN_MISSING/);
  const bandEnergy = (await calculateApprovedOffer(cteRepository, marketRepository, marchRequest, indexedEe.archiveId, { currentOffer: { ...sameMono, indexStructure: "BANDS" } })).components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD");
  assert.equal(bandEnergy.length, 3);
  const otherMono = (await calculateApprovedOffer(cteRepository, marketRepository, marchRequest, indexedEe.archiveId, { currentOffer: { ...sameMono, supplier: "Altro fornitore", offer: "Altra offerta" } })).components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD");
  assert.equal(otherMono.length, 3, "another supplier's monorario bill does not decide this CTE's structure");
  // Tony (20/11/2026, PUN maggio 2026 a sole fasce): a month without the official monthly PUN stops a monorario calculation with
  // the same CTE; it never falls back to the bands. Band calculations of that month go on.
  const januaryRequest = eeRequest({ supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-02-01" }, consumption: { basis: "PERIOD", unit: "KWH", f1: 300, f2: 100, f3: 100 } });
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, januaryRequest, indexedEe.archiveId, { currentOffer: sameMono }), /MARKET_MONTHLY_PUN_MISSING/);
  assert.equal((await calculateApprovedOffer(cteRepository, marketRepository, januaryRequest, indexedEe.archiveId, { currentOffer: { ...sameMono, indexStructure: "BANDS" } })).components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD").length, 3);
  // Tony (28/10, BPower BE Family Casa Protetta, "PUN Index GME + 0,03 €/kWh ... spread al lordo delle perdite di rete"):
  // the spread read again as a generic per-kWh fee is not charged twice.
  const grossSpread = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-gross-spread", { offerName: "PUN per fasce + spread lordo", pricing: { mode: "INDEXED", reference: "PUN", spread: { ...price(0.01, "EUR_PER_KWH"), lossTreatment: "GROSS_OF_LOSSES" } }, variableFees: [fee("cte-ee-gross-spread-variable", "Quote variabili", 0.01, "EUR_PER_KWH"), fee("cte-ee-gross-spread-comm", "Commercializzazione", 0.01, "EUR_PER_KWH")] }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const grossResult = await calculateApprovedOffer(cteRepository, marketRepository, indexedEeRequest, grossSpread.archiveId);
  assert.deepEqual(grossResult.components.filter((component) => component.category === "VARIABLE_FEE" && component.formulaId === "FEE_RATE_TIMES_BASIS").map((component) => component.label), ["Commercializzazione"]);

  const fixedGasResult = await calculateApprovedOffer(cteRepository, marketRepository, gasRequest(), fixedGas.archiveId);
  assert.ok(fixedGasResult.components.some((component) => component.formulaId === "GAS_FIXED_PRICE_TIMES_SMC"));
  const indexedGasRequest = gasRequest({ supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-03-01" }, consumption: { basis: "PERIOD", unit: "SMC", smc: 100, monthlyProfile: [{ month: "2026-01", smc: 60 }, { month: "2026-02", smc: 40 }], correctionCoefficient: { required: true, value: 1.02 } } });
  const indexedGasResult = await calculateApprovedOffer(cteRepository, marketRepository, indexedGasRequest, indexedGas.archiveId);
  assert.equal(indexedGasResult.marketData.length, 2);
  assert.equal(indexedGasResult.components.filter((component) => component.formulaId === "GAS_PSV_PLUS_SPREAD_TIMES_SMC").length, 2);

  assert.throws(() => parseSimulationRequest({ ...eeRequest(), tenantId: otherTenant }, tenant), /TENANT_MISMATCH/);
  assert.equal(await cteRepository.get(otherTenant, fixedEe.archiveId), null);
  assert.throws(() => parseSimulationRequest({ ...eeRequest(), vector: "GAS", voltageLevel: undefined, consumption: { basis: "PERIOD", unit: "KWH", f1: 1, f2: 0, f3: 0 } }, tenant), /UNIT_MISMATCH|CONSUMPTION_INVALID/);
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, eeRequest(), indexedGas.archiveId), /VECTOR_MISMATCH/);
  await assert.rejects(() => calculateApprovedOffer(cteRepository, new LocalMarketArchiveRepository(path.join(root, "missing-market")), indexedEeRequest, indexedEe.archiveId), /MARKET_DATA_MISSING/);
  const incompleteMarketRepository = new LocalMarketArchiveRepository(path.join(root, "incomplete-market"));
  const incompleteMarket = pun("2026-03", "pun-incomplete");
  delete incompleteMarket.f3;
  await addMarket(incompleteMarketRepository, incompleteMarket);
  const incompleteRequest = eeRequest({ supplyPeriod: { periodStart: "2026-03-01", periodEnd: "2026-04-01" } });
  await assert.rejects(() => calculateApprovedOffer(cteRepository, incompleteMarketRepository, incompleteRequest, indexedEe.archiveId), /MARKET_VALUES_MISSING/);
  console.log("CALCULATION_MISSING_BANDS_FAIL_CLOSED=PASS");
  assert.throws(() => gasRequest({ consumption: { basis: "PERIOD", unit: "SMC", smc: 100, correctionCoefficient: { required: true } } }), /CORRECTION_COEFFICIENT_REQUIRED/);
  assert.throws(() => eeRequest({ consumption: { basis: "PERIOD", unit: "KWH", f1: 0.1, f2: 0.2, f3: 0.3, monthlyProfile: [{ month: "2026-01", f1: 0.1, f2: 0.2, f3: 0.2 }] } }), /PROFILE_TOTAL_MISMATCH/);

  await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-tie-a", { pricing: { mode: "FIXED", reference: "NONE", fixedPrice: price(0.2, "EUR_PER_KWH"), spread: { status: "NOT_DECLARED", reason: "NOT_APPLICABLE" } }, fixedFees: [], variableFees: [], oneOffFees: [], discounts: [], imbalance: { status: "NOT_DECLARED", reason: "NOT_APPLICABLE" }, supplierName: "Tie A", offerCode: "TIE-A" }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-tie-b", { pricing: { mode: "FIXED", reference: "NONE", fixedPrice: price(0.2, "EUR_PER_KWH"), spread: { status: "NOT_DECLARED", reason: "NOT_APPLICABLE" } }, fixedFees: [], variableFees: [], oneOffFees: [], discounts: [], imbalance: { status: "NOT_DECLARED", reason: "NOT_APPLICABLE" }, supplierName: "Tie B", offerCode: "TIE-B" }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const draft = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-draft", { approval: { status: "DRAFT", reason: "PENDING" }, supplierName: "Draft", offerCode: "DRAFT" }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const voltage = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-ee-mv", { eligibility: { customerTypes: ["NON_RESIDENTIAL"], voltageLevels: ["MV"] }, supplierName: "MV only", offerCode: "MV" }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const comparison = await compareApprovedOffers(cteRepository, marketRepository, eeRequest());
  assert.ok(comparison.results.length >= 3);
  assert.ok(comparison.excludedOffers.some((offer) => offer.archiveId === draft.archiveId && offer.code === "CTE_NOT_APPROVED"));
  assert.ok(comparison.excludedOffers.some((offer) => offer.archiveId === voltage.archiveId && offer.code === "VOLTAGE_NOT_ELIGIBLE"));
  const tieRanks = comparison.ranking.filter((entry) => entry.offerCode === "TIE-A" || entry.offerCode === "TIE-B");
  assert.equal(tieRanks.length, 2);
  assert.equal(tieRanks[0].rank, tieRanks[1].rank);
  assert.equal(tieRanks[0].tieGroup, tieRanks[1].tieGroup);
  // The commercial chain gate removes CTEs the operator may not sell, without listing them as excluded.
  const gated = await compareApprovedOffers(cteRepository, marketRepository, eeRequest(), { cteUsable: (archiveId) => archiveId !== fixedEe.archiveId });
  assert.ok(!gated.results.some((result) => result.sourceCte.archiveId === fixedEe.archiveId));
  assert.ok(!gated.excludedOffers.some((offer) => offer.archiveId === fixedEe.archiveId));
  assert.equal(gated.results.length, comparison.results.length - 1);

  const immutable = structuredClone(await cteRepository.get(tenant, fixedEe.archiveId));
  immutable.history[0].reason = "tampered";
  await assert.rejects(() => cteRepository.save(immutable), /ARCHIVE_HISTORY_IMMUTABLE/);
  await assert.rejects(() => createMarketArchive(marketRepository, { tenantId: tenant, record: { ...pun("2026-01", "pun-conflicting"), version: "1" }, now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" }), /MARKET_APPROVED_DUPLICATE/);
  const historical = await queryApprovedHistoricalMarketData(marketRepository, tenant, "2026-02-15", "EE");
  assert.equal(historical[0].month, "2026-02");

  const atomicFile = path.join(root, "atomic", "data.json");
  await atomicWriteJson(atomicFile, { stable: true });
  await writeFile(`${atomicFile}.${process.pid}.${Date.now()}.tmp`, "interrupted", "utf8");
  assert.deepEqual(await readJsonFile(atomicFile, {}), { stable: true });
  console.log("calculation-comparison smoke: ok");
} finally {
  await rm(root, { recursive: true, force: true });
}
