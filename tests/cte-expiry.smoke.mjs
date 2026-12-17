import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { createCteArchive, expireCteArchive, expireCteArchives } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { cteLastSaleDay, cteSaleState, italianDay } from "../app/lib/cte/sale-window.ts";
import { toPublicCteApprovedArchiveSummary } from "../app/lib/cte/archive/service.ts";

const root = await mkdtemp(path.join(os.tmpdir(), "cte-expiry-smoke-"));
const tenant = "tenant_cte-expiry";
try {
  const repository = new LocalCteArchiveRepository(root);
  const source = await createCteArchive(repository, {
    tenantId: tenant,
    actor: "fixture",
    now: "2026-01-01T00:00:00.000Z",
    contract: { ...structuredClone(syntheticElectricityCte), tenantId: tenant, cteId: "cte-expiry", recordId: "cte-expiry" },
  });
  const expired = await expireCteArchive(repository, tenant, source.archiveId, "SYSTEM", "2027-01-01T00:00:00.000Z");
  assert.equal(expired.currentApprovedVersionId, null);
  assert.equal(expired.versions[0].status, "EXPIRED");
  assert.equal(expired.history.at(-1).type, "EXPIRED");
  assert.equal((await expireCteArchive(repository, tenant, source.archiveId, "SYSTEM", "2027-01-01T00:00:00.000Z")).history.length, expired.history.length);
  const run = await expireCteArchives(repository, tenant, "SYSTEM", "2027-01-02T00:00:00.000Z");
  assert.equal(run.expired, 0);
  assert.equal((await repository.get(tenant, source.archiveId)).currentApprovedVersionId, null);
  assert.equal(run.deleted, 0, "an already expired CTE is not deleted again");
  // A CTE whose validity ends is expired and removed from the commercial archive in the same run.
  const second = await createCteArchive(repository, { tenantId: tenant, actor: "fixture", now: "2026-01-01T00:00:00.000Z", contract: { ...structuredClone(syntheticElectricityCte), tenantId: tenant, cteId: "cte-expiry-2", recordId: "cte-expiry-2" } });
  assert.equal((await expireCteArchives(repository, tenant, "SYSTEM", "2026-01-02T00:00:00.000Z")).deleted, 0, "a valid CTE stays");
  const retired = await expireCteArchives(repository, tenant, "SYSTEM", "2027-01-03T00:00:00.000Z");
  assert.equal(retired.deleted, 1); assert.equal(retired.expired, 1);
  const stored = await repository.get(tenant, second.archiveId);
  assert.equal(stored.commercialStatus, "DELETED"); assert.equal(stored.currentApprovedVersionId, null);
  assert.deepEqual(stored.history.slice(-2).map((item) => item.type), ["COMMERCIAL_DELETED", "EXPIRED"]);

  // Tony 17/12/2026 («CTE scadute»).
  // 1. The expiry is the last day the offer can be subscribed, included, on the Italian calendar; the duration of the economic
  //    conditions of a signed contract (12 months from the start of supply) plays no part.
  const offer = { validity: { periodStart: "2025-11-01", periodEnd: "2026-12-31" }, expiry: { status: "EXPIRES_ON", date: "2026-12-31" }, commercialTerms: { economicDuration: { value: 12, unit: "MONTHS" } } };
  assert.equal(cteSaleState(offer, "2026-12-31"), "ACTIVE", "«adesioni entro il 31/12/2026»: still subscribable on 31/12");
  assert.equal(cteSaleState(offer, "2026-12-31T23:30:00.000Z"), "EXPIRED", "23:30 UTC on 31/12 is already 00:30 of 01/01 in Italy");
  assert.equal(cteSaleState(offer, "2026-12-31T22:30:00.000Z"), "ACTIVE", "23:30 in Italy on 31/12");
  assert.equal(cteSaleState(offer, "2027-01-01"), "EXPIRED");
  assert.equal(italianDay("2026-12-31T23:30:00.000Z"), "2027-01-01");
  assert.deepEqual(cteLastSaleDay(offer), { date: "2026-12-31", verified: true });
  // 2. No expiry declared: past the validity window it is «non verificabile», never EXPIRED.
  const undeclared = { validity: { periodStart: "2026-01-01", periodEnd: "2026-06-30" }, expiry: { status: "NO_EXPIRY_DECLARED", reason: "NOT_PROVIDED" } };
  assert.equal(cteSaleState(undeclared, "2026-06-30"), "ACTIVE"); assert.equal(cteSaleState(undeclared, "2026-07-01"), "EXPIRY_UNVERIFIABLE");
  assert.deepEqual(cteLastSaleDay(undeclared), { date: "2026-06-30", verified: false });
  console.log("CTE_EXPIRY_LAST_DAY_INCLUDED=PASS");

  // 3. Automatic removal: active CTE stay, documented expiry → removed from the operational archive (soft, versions and history
  //    kept), undeclared expiry → reported, never removed; another company's archive is never touched.
  const other = "tenant_cte-expiry-other";
  const make = (tenantId, id, extra = {}) => createCteArchive(repository, { tenantId, actor: "fixture", now: "2026-01-01T00:00:00.000Z", contract: { ...structuredClone(syntheticElectricityCte), tenantId, cteId: id, recordId: id, offer: { ...syntheticElectricityCte.offer, code: id }, ...extra } });
  const active = await make(tenant, "cte-active", { validity: { periodStart: "2026-01-01", periodEnd: "2027-06-30" }, expiry: { status: "EXPIRES_ON", date: "2027-06-30" } });
  const uncertain = await make(tenant, "cte-uncertain", { validity: { periodStart: "2026-01-01", periodEnd: "2026-06-30" }, expiry: { status: "NO_EXPIRY_DECLARED", reason: "NOT_PROVIDED" } });
  const lastDay = await make(tenant, "cte-last-day", { validity: { periodStart: "2026-01-01", periodEnd: "2027-01-05" }, expiry: { status: "EXPIRES_ON", date: "2027-01-05" } });
  const foreign = await make(other, "cte-foreign", { validity: { periodStart: "2026-01-01", periodEnd: "2026-06-30" }, expiry: { status: "EXPIRES_ON", date: "2026-06-30" } });
  const foreignBefore = await repository.get(other, foreign.archiveId);
  const sweep = await expireCteArchives(repository, tenant, "SYSTEM", "2027-01-05T10:00:00.000Z");
  assert.deepEqual(sweep.expiryUnverifiable, [uncertain.archiveId]);
  for (const id of [active.archiveId, uncertain.archiveId, lastDay.archiveId]) {
    const stored = await repository.get(tenant, id);
    assert.equal(stored.commercialStatus ?? "ACTIVE", "ACTIVE", id); assert.ok(stored.currentApprovedVersionId, id);
  }
  assert.ok(toPublicCteApprovedArchiveSummary(await repository.get(tenant, uncertain.archiveId)).expiryVerified === false, "flagged in the list");
  assert.deepEqual(await repository.get(other, foreign.archiveId), foreignBefore, "other company untouched");
  const nextDay = await expireCteArchives(repository, tenant, "SYSTEM", "2027-01-06T10:00:00.000Z");
  const gone = await repository.get(tenant, lastDay.archiveId);
  assert.equal(gone.commercialStatus, "DELETED"); assert.equal(gone.versions.length, 1); assert.equal(gone.versions[0].status, "EXPIRED");
  assert.ok(gone.versions[0].contract.offer.code === "cte-last-day", "the version stays readable for simulations, proposals and audits");
  assert.equal(toPublicCteApprovedArchiveSummary(gone), null, "not selectable for new simulations");
  assert.deepEqual(nextDay.expiryUnverifiable, [uncertain.archiveId]);
  assert.equal((await repository.get(tenant, active.archiveId)).commercialStatus ?? "ACTIVE", "ACTIVE");
  console.log("CTE_EXPIRED_REMOVED_UNCERTAIN_REPORTED=PASS");
  console.log("cte-expiry.smoke: PASS");
} finally {
  await rm(root, { recursive: true, force: true });
}
