import assert from "node:assert/strict";
import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AUTHORIZED_PUN_INDEX_SOURCES, PUN_INDEX_SOURCE_NOT_CONFIGURED, PUN_INDEX_SOURCE_NOT_CONFIGURED_LABEL, authorizedPunIndex } from "../app/lib/market/pun-index-source.ts";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { createCteArchive } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { unsupportedPriceIndex } from "../app/lib/cte/price-index-support.ts";
import { syntheticElectricityPun } from "../app/lib/energy/synthetic-fixtures.ts";
import { createMarketArchive } from "../app/lib/market/service.ts";
import { LocalMarketArchiveRepository } from "../app/lib/market/repository.ts";
import { estimateBillSpread } from "../app/lib/market/bill-spread.ts";
import { parseSimulationRequest } from "../app/lib/calculation/input.ts";
import { calculateApprovedOffer } from "../app/lib/calculation/engine.ts";
import { reasonLabel } from "../app/lib/eligibility/domain.ts";
import { SCHEDULE } from "../services/dati-ufficiali/src/handler.ts";
import { GME_SOURCE_PAGES } from "../services/dati-ufficiali/src/gme/job.ts";

/**
 * Tony (17/12/2026, regola definitiva, nessuna eccezione nemmeno agosto 2026): the only authorised GME sources are «Prezzo medio
 * per fasce» (F1/F2/F3) and «Prezzo medio delibera 300/05» (PUNop). Every other path to the monthly PUN Index (Newsletter, Grafico
 * 1, Tabella 1, ARERA PLACET, MGP, band averages, manual entry, any fallback) is removed; neither series takes its place. The
 * monthly PUN Index is «Fonte non configurata» and the comparison that needs it is not determinable. Archived documents and
 * values stay as history and are never used. No network, no Supabase.
 */
const tenant = "tenant_pun-index-smoke";
const approval = { status: "APPROVED", reviewer: "smoke", reviewedAt: "2026-01-02T00:00:00.000Z", decisionId: "smoke" };
const rate = (value) => ({ value, currency: "EUR", unit: "EUR_PER_MWH" });
const price = (amount, unit) => ({ amount, currency: "EUR", unit, taxTreatment: "EXCLUDED" });
const pun = (month, extra = {}) => ({ ...structuredClone(syntheticElectricityPun), tenantId: tenant, recordId: `pun-${month}`, version: "1", month, effectiveFrom: `${month}-01`, effectiveTo: "2026-02-01", publicationDate: "2026-02-01", approval, ...extra });

// 1. No acquisition path left: the removed modules are gone and nothing imports them or downloads the newsletter.
for (const file of ["app/lib/market/gme-historical-archive.ts", "app/lib/market/arera-pun-source.ts", "services/dati-ufficiali/src/gme/newsletter.ts"]) assert.equal(fs.existsSync(file), false, file);
const sources = (dir) => fs.readdirSync(dir, { recursive: true }).filter((name) => /\.(ts|tsx|mjs)$/.test(name)).map((name) => path.join(dir, name));
for (const file of [...sources("app"), ...sources("services/dati-ufficiali/src")]) {
  const text = fs.readFileSync(file, "utf8");
  assert.ok(!/gme-historical-archive|arera-pun-source|from\s+"\.\/newsletter"|Documents\/Newsletter/.test(text), `${file}: alternative PUN Index path`);
}
assert.deepEqual(AUTHORIZED_PUN_INDEX_SOURCES, [], "no source authorised for the monthly PUN Index");
assert.equal(PUN_INDEX_SOURCE_NOT_CONFIGURED_LABEL, "Fonte non configurata");
assert.deepEqual(GME_SOURCE_PAGES.map((page) => page.url), ["https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioFasce", "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioDel300"]);
assert.equal(SCHEDULE.gme.cron, "20 5 1,3,5,10 * *", "GME checks on days 1, 3, 5 and 10, on the two authorised publications");
// Manual entry API: refuses any PUN record (F1/F2/F3 come only from the service, the PUN Index from nowhere).
assert.match(fs.readFileSync("app/api/market/archive/route.ts", "utf8"), /MARKET_PUN_MANUAL_ENTRY_DISABLED/);
console.log("PUN_INDEX_ALTERNATIVE_PATHS_REMOVED=PASS");

// 2. The archive refuses a monthly PUN Index from any writer; bands only are accepted.
const root = await mkdtemp(path.join(os.tmpdir(), "pun-index-"));
try {
  const market = new LocalMarketArchiveRepository(path.join(root, "market"));
  await assert.rejects(() => createMarketArchive(market, { tenantId: tenant, record: pun("2026-01", { monthly: rate(110) }), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" }), new RegExp(PUN_INDEX_SOURCE_NOT_CONFIGURED));
  const bands = await createMarketArchive(market, { tenantId: tenant, record: pun("2026-01"), now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" });
  assert.equal(bands.record.monthly, undefined);
  // An archived monthly value (history, written before 17/12/2026) is kept and never used as PUN Index.
  const legacy = structuredClone(bands);
  legacy.archiveId = "pun-2026-01-legacy"; legacy.record = { ...legacy.record, recordId: "pun-2026-01-legacy", version: "2", monthly: rate(110), source: { ...legacy.record.source, sourceId: "GME_NEWSLETTER_PUN_INDEX" } };
  legacy.approvals = legacy.approvals.map((item) => ({ ...item, recordId: legacy.archiveId }));
  legacy.history = legacy.history.map((item) => ({ ...item, recordId: legacy.archiveId }));
  await market.save(legacy);
  assert.equal(authorizedPunIndex(legacy.record), null);
  assert.equal((await market.get(tenant, "pun-2026-01-legacy")).record.monthly.value, 110, "history kept untouched");
  console.log("PUN_INDEX_NEVER_WRITTEN_HISTORY_KEPT=PASS");

  // 3. CTE: the contractual index decides. PUN Index GME (monthly) → not determinable; PUN defined per time band → F1/F2/F3 from
  // «Prezzo medio per fasce»; PUNop 300/05 → its own reason; fixed price and PSV unchanged.
  const indexed = { mode: "INDEXED", reference: "PUN", spread: price(0.01, "EUR_PER_KWH") };
  const withName = (name, pricing = indexed) => ({ ...structuredClone(syntheticElectricityCte), tenantId: tenant, approval, offer: { ...syntheticElectricityCte.offer, name }, pricing, validity: { periodStart: "2026-01-01", periodEnd: "2027-01-01" } });
  assert.equal(unsupportedPriceIndex(withName("PUN Index GME + 0,01 €/kWh")), PUN_INDEX_SOURCE_NOT_CONFIGURED);
  assert.equal(unsupportedPriceIndex(withName("PUN monorario mensile + spread")), PUN_INDEX_SOURCE_NOT_CONFIGURED);
  assert.equal(unsupportedPriceIndex(withName("PUN Index GME, media aritmetica per ciascuna fascia oraria")), null);
  assert.equal(unsupportedPriceIndex(withName("PUN per fasce F1, F2, F3")), null);
  assert.equal(unsupportedPriceIndex(withName("PUNop delibera 300/05")), "PUNOP_300_05");
  assert.equal(unsupportedPriceIndex(withName("Prezzo fisso", { mode: "FIXED", reference: "NONE", fixedPrice: price(0.2, "EUR_PER_KWH"), spread: { status: "NOT_DECLARED", reason: "NOT_APPLICABLE" } })), null);
  assert.match(reasonLabel(PUN_INDEX_SOURCE_NOT_CONFIGURED), /^Confronto non determinabile.*Fonte non configurata/);

  const cteRepository = new LocalCteArchiveRepository(path.join(root, "cte"));
  const request = parseSimulationRequest({ schemaVersion: 1, tenantId: tenant, vector: "EE", calculationDate: "2026-01-15", supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-02-01" }, customerCategory: "NON_RESIDENTIAL", voltageLevel: "LV", currency: "EUR", taxTreatment: "EXCLUDED", consumption: { basis: "PERIOD", unit: "KWH", f1: 300, f2: 100, f3: 100 } }, tenant);
  const add = async (id, name) => (await createCteArchive(cteRepository, { tenantId: tenant, contract: { ...withName(name), recordId: id, cteId: id, offer: { offerId: `${id}-offer`, name, code: id } }, now: "2026-01-02T00:00:00.000Z", actor: "SMOKE" })).archiveId;
  const punIndexCte = await add("cte-pun-index", "PUN Index GME + 0,01 €/kWh");
  const bandCte = await add("cte-pun-fasce", "PUN Index GME, media aritmetica per ciascuna fascia oraria");
  // a) PUN Index CTE: never calculated on the bands (or on the archived monthly value) in its place.
  await assert.rejects(() => calculateApprovedOffer(cteRepository, market, request, punIndexCte), new RegExp(PUN_INDEX_SOURCE_NOT_CONFIGURED));
  // b) Band CTE: F1/F2/F3 from the approved bands, one component per band.
  const banded = await calculateApprovedOffer(cteRepository, market, request, bandCte);
  const energy = banded.components.filter((component) => component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD");
  assert.deepEqual(energy.map((component) => component.formulaInputs.band), ["F1", "F2", "F3"]);
  assert.ok(energy.every((component) => component.formulaInputs.punEurPerMwh !== 110), "the archived monthly value is never used");
  // c) Same CTE as a single-rate bill: needs the monthly PUN Index → not determinable, never the bands.
  const sameMono = { supplier: syntheticElectricityCte.supplier.name, offer: "cte-pun-fasce", oneOffBilled: false, indexStructure: "MONO" };
  await assert.rejects(() => calculateApprovedOffer(cteRepository, market, request, bandCte, { currentOffer: sameMono }), new RegExp(PUN_INDEX_SOURCE_NOT_CONFIGURED));
  console.log("CTE_NO_SILENT_INDEX_SUBSTITUTION=PASS");

  // 4. Bill spread: a single-rate bill has no PUN Index reference (archived monthly ignored, bands not used in its place).
  const found = (value) => ({ value, status: "FOUND" });
  const archived = { status: "APPROVED", vector: "EE", index: "PUN", month: "2026-01", updatedAt: "2026-02-02T00:00:00Z", record: { vector: "EE", index: "PUN", f1: { value: 120 }, f2: { value: 110 }, f3: { value: 100 }, monthly: { value: 114 } } };
  const mono = estimateBillSpread({ vector: found("EE"), f1Consumption: found(600), f2Consumption: found(300), f3Consumption: found(100), extendedFacts: [{ code: "MONORARIO_PRICE", value: "0,1290 €/kWh", status: "FOUND" }], economicChargeLines: [] }, ["2026-01"], [archived], () => true, "2026-02-20");
  assert.equal(mono.status, "PUN_MISSING"); assert.equal(mono.referencePun, null); assert.equal(mono.referenceMonthly, null);
  console.log("BILL_SPREAD_MONO_NOT_DETERMINABLE=PASS");
} finally { await rm(root, { recursive: true, force: true }); }
console.log("pun-index-fonte-non-configurata smoke: OK");
