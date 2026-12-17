import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syntheticElectricityCte, syntheticGasCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { createCteArchive } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { syntheticElectricityPun } from "../app/lib/energy/synthetic-fixtures.ts";
import { createMarketArchive } from "../app/lib/market/service.ts";
import { LocalMarketArchiveRepository } from "../app/lib/market/repository.ts";
import { parseSimulationRequest } from "../app/lib/calculation/input.ts";
import { calculateApprovedOffer } from "../app/lib/calculation/engine.ts";
import { compareApprovedOffers } from "../app/lib/comparison/service.ts";
import { PRICE_INDEX_UNSUPPORTED_MESSAGE, unsupportedPriceIndex } from "../app/lib/cte/price-index-support.ts";
import { reasonLabel } from "../app/lib/eligibility/domain.ts";

const tenant = "tenant_calculation-smoke";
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
const request = () => parseSimulationRequest({ schemaVersion: 1, tenantId: tenant, vector: "EE", calculationDate: "2026-01-15", supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-02-01" }, customerCategory: "NON_RESIDENTIAL", voltageLevel: "LV", currency: "EUR", taxTreatment: "EXCLUDED", consumption: { basis: "PERIOD", unit: "KWH", f1: 300, f2: 100, f3: 100 } }, tenant);

/**
 * Tony (17/12/2026): a CTE indexed to the parameter of art. 5.2 of ARERA deliberation 300/05 (GME «PUNop») is never calculated
 * with the PUN Index in its place: the comparison is «non determinabile» on the server, with no saving or extra cost. CTEs on
 * the PUN Index keep their calculation unchanged.
 */
// 1. Recognition: PUNop / 300/05 references; the PUN Index alone is not affected.
for (const text of ["PUNop + 0,01 €/kWh", "PUN op", "Indice 5.2 delibera ARERA 300/05", "parametro delibera n. 300/05", "300/05/R/eel"]) assert.equal(unsupportedPriceIndex({ offer: { name: text } }), "PUNOP_300_05", text);
for (const text of ["PUN Index GME + 0,01 €/kWh", "PUN monorario", "media aritmetica PUN F1 F2 F3", "delibera 386/2025"]) assert.equal(unsupportedPriceIndex({ offer: { name: text } }), null, text);
assert.equal(reasonLabel("PRICE_INDEX_UNSUPPORTED"), PRICE_INDEX_UNSUPPORTED_MESSAGE); assert.match(PRICE_INDEX_UNSUPPORTED_MESSAGE, /^Confronto non determinabile/);

const root = await mkdtemp(path.join(os.tmpdir(), "cte-punop-"));
try {
  const cteRepository = new LocalCteArchiveRepository(path.join(root, "cte"));
  const marketRepository = new LocalMarketArchiveRepository(path.join(root, "market"));
  await createMarketArchive(marketRepository, { tenantId: tenant, record: pun("2026-01"), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const pricing = { mode: "INDEXED", reference: "PUN", spread: price(0.01, "EUR_PER_KWH") };
  // Tony 17/12/2026: a CTE defining the PUN per time band is calculated on GME «Prezzo medio per fasce» (authorised source).
  const punCte = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-pun-index", { pricing, offerName: "PUN per fasce F1, F2, F3 + spread" }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  const before = await calculateApprovedOffer(cteRepository, marketRepository, request(), punCte.archiveId);
  // 2. Band PUN CTE: calculated as before.
  assert.equal(before.components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD").length, 3);
  // 3. The same CTE read as «PUNop delibera 300/05»: refused on the server, never calculated on the PUN Index.
  const punopCte = await createCteArchive(cteRepository, { tenantId: tenant, contract: cte("EE", "cte-punop", { pricing, offerName: "PUN per fasce F1, F2, F3 + spread", offerCode: "PUNop-300-05" }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  await assert.rejects(() => calculateApprovedOffer(cteRepository, marketRepository, request(), punopCte.archiveId), /PRICE_INDEX_UNSUPPORTED/);
  // 4. In the comparison: excluded with its reason, no result, no saving, no extra cost; the PUN Index CTE is unchanged.
  const comparison = await compareApprovedOffers(cteRepository, marketRepository, request());
  assert.deepEqual(comparison.results.map((result) => result.offer?.code ?? result.cteId ?? result.archiveId).filter((value) => String(value).includes("punop") || String(value).includes("PUNop")), []);
  assert.ok(!comparison.results.some((result) => JSON.stringify(result).includes("PUNop")), "nessun risultato per la CTE PUNop");
  const excluded = comparison.excludedOffers.find((item) => item.archiveId === punopCte.archiveId);
  assert.equal(excluded.code, "PRICE_INDEX_UNSUPPORTED");
  assert.ok(!("totalCommercialCost" in excluded) && !JSON.stringify(excluded).match(/saving|risparmio/i));
  const kept = comparison.results.find((result) => JSON.stringify(result).includes("cte-pun-index"));
  assert.equal(kept.totalCommercialCost.minorUnits, before.totalCommercialCost.minorUnits, "CTE PUN per fasce invariata");
} finally { await rm(root, { recursive: true, force: true }); }
console.log("CTE_PUNOP_300_05_NOT_DETERMINABLE=PASS");
