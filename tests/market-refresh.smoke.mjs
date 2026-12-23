import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parseGmeCompletePublication, parseGmeOfficialPublication } from "../app/lib/market/gme-pun-source.ts";
import { findPublicationLink } from "../app/lib/market/gme-publication.ts";
import { resolveOfficialPunForBill } from "../app/lib/market/pun-reference.ts";
import { approveMarketArchive, createMarketArchive } from "../app/lib/market/service.ts";
import { closedPunTargetMonths, punRefreshStateIsStale, runPunMarketRefresh } from "../app/lib/market-refresh/service.ts";
import { assertPunRefreshCoverage, AUTO_REFRESH_REGISTERED_PUN_DOMAINS, CALCULATED_PUN_DOMAINS, MINIMUM_PUN_HISTORY_MONTHS, PUN_REFRESH_CRON, PUN_REFRESH_FREQUENCY } from "../app/lib/market-refresh/registry.ts";
import { configuredMarketRefreshTenants, marketCronAuthorizationMatches, marketCronSecretConfigured } from "../app/lib/market-refresh/config.ts";
import { deterministicRecordId } from "../app/lib/persistence/types.ts";

class MemoryRepository {
  constructor() { this.records = []; }
  async get(tenantId, recordId) { return this.records.find((record) => record.tenantId === tenantId && record.recordId === recordId) ?? null; }
  async list(tenantId) { return this.records.filter((record) => record.tenantId === tenantId); }
  async put(input) { const existing = await this.get(input.tenantId, input.recordId); if (input.idempotencyKey && existing?.idempotencyKey === input.idempotencyKey) return existing; if (input.expectedVersion === undefined && existing) throw new Error("PERSISTENCE_RECORD_ALREADY_EXISTS"); if (input.expectedVersion !== undefined && (!existing || existing.version !== input.expectedVersion)) throw new Error("PERSISTENCE_VERSION_CONFLICT"); const next = { schemaVersion: 1, recordId: input.recordId, tenantId: input.tenantId, version: existing ? existing.version + 1 : 1, createdAt: existing?.createdAt ?? input.now, updatedAt: input.now, payload: structuredClone(input.payload), ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) }; this.records = this.records.filter((record) => !(record.tenantId === input.tenantId && record.recordId === input.recordId)); this.records.push(next); return next; }
  async append(input) { if (await this.get(input.tenantId, input.recordId)) throw new Error("PERSISTENCE_APPEND_ONLY_CONFLICT"); return this.put(input); }
}

const tenant = "tenant_market-refresh";
const now = "2026-09-04T00:00:00.000Z";
const gmeSource = "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/qa-pun.pdf";
const monthWords = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const repositories = () => ({ marketArchiveRepository: new (class { constructor() { this.records = []; } async get(_tenant, id) { return this.records.find((record) => record.archiveId === id) ?? null; } async list(_tenant) { return this.records; } async save(record) { this.records = this.records.filter((item) => item.archiveId !== record.archiveId); this.records.push(structuredClone(record)); } })(), marketRefreshState: new MemoryRepository(), marketRefreshRuns: new MemoryRepository(), marketRefreshLocks: new MemoryRepository() });
const valuesFor = (month, offset = 0) => ({ monthly: 179.999 + offset, f1: 174.516 + offset, f2: 204.353 + offset, f3: 171.716 + offset, month });
const recordFor = ({ month, offset = 0 }) => { const value = valuesFor(month, offset); const label = `${monthWords[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`; return parseGmeCompletePublication({ tenantId: tenant, referenceMonth: month, publicationText: `${label} PUN Index GME ${value.monthly} EUR/MWh`, monthlyPublicationText: `${label} PUN Index GME ${value.monthly} EUR/MWh`, bandsPublicationText: `${label} F1 (1 ore) ${value.f1} F2 (1 ore) ${value.f2} F3 (1 ore) ${value.f3} EUR/MWh`, sourceReference: gmeSource, retrievedAt: now }); };
const sourceReader = (overrides = {}) => ({ async load({ referenceMonth }) { return { gme: { record: overrides[referenceMonth] ?? recordFor({ month: referenceMonth }) } }; } });
const makeRepositories = () => { const marketArchiveRepository = new (class { constructor() { this.records = []; } async get(_tenant, id) { return this.records.find((record) => record.archiveId === id) ?? null; } async list(_tenant) { return this.records; } async save(record) { this.records = this.records.filter((item) => item.archiveId !== record.archiveId); this.records.push(structuredClone(record)); } })(); return { marketArchiveRepository, marketRefreshState: new MemoryRepository(), marketRefreshRuns: new MemoryRepository(), marketRefreshLocks: new MemoryRepository() }; };
const bandsUrl = "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/20260601PrezzomedioperfasceMaggio2026.pdf";
const bandsOnlyFor = (month, offset = 0) => { const full = recordFor({ month, offset }); const { monthly: _monthly, ...rest } = full; return { ...rest, source: { ...full.source, sourceId: "GME_PREZZO_MEDIO_FASCE", url: bandsUrl } }; };
const bandsReader = { async load({ referenceMonth }) { return { gme: { record: bandsOnlyFor(referenceMonth) } }; } };
/** Approved bands-only versions, as the Control Room publishes them (no monthly value). */
async function seedBands(repositories, months) {
  for (const month of months) {
    const created = await createMarketArchive(repositories.marketArchiveRepository, { tenantId: tenant, record: { ...bandsOnlyFor(month), recordId: `gme-pun-${month}`, version: "1", parentVersionId: null, approval: { status: "NEEDS_REVIEW", reason: "SEED" } }, archiveId: `gme-pun-${month}`, now, actor: "SMOKE" });
    await approveMarketArchive(repositories.marketArchiveRepository, tenant, created.archiveId, "SMOKE", `seed-${month}`, now);
  }
}

assertPunRefreshCoverage(CALCULATED_PUN_DOMAINS);
assert.deepEqual(AUTO_REFRESH_REGISTERED_PUN_DOMAINS, CALCULATED_PUN_DOMAINS);
await assert.rejects(() => runPunMarketRefresh({ tenantId: "invalid-tenant", repositories: makeRepositories(), sourceReader: sourceReader(), now, trigger: "TEST", dryRun: true }), /TENANT_ACCESS_DENIED/);
console.log("PUN_REFRESH_TENANT_GUARD=PASS");
assert.equal(PUN_REFRESH_FREQUENCY, "DAILY");
assert.equal(PUN_REFRESH_CRON, "15 4 * * *");
// Rule changed by Tony on 17/11/2026 (binding): six closed months of official PUN are kept (was five since 26/10).
assert.equal(MINIMUM_PUN_HISTORY_MONTHS, 6);
assert.deepEqual(closedPunTargetMonths(now), ["2026-08", "2026-07", "2026-06", "2026-05", "2026-04", "2026-03"]);
console.log("PUN_BACKFILL_6_MONTHS=PASS");

const gmePartial = parseGmeOfficialPublication({ tenantId: tenant, referenceMonth: "2026-08", publicationText: "Agosto 2026 F1 (1 ore) 174,516 F2 (1 ore) 204,353 F3 (1 ore) 171,716 EUR/MWh", sourceReference: gmeSource, retrievedAt: now });
assert.equal(gmePartial.monthly, undefined);
assert.throws(() => parseGmeCompletePublication({ tenantId: tenant, referenceMonth: "2026-08", publicationText: "Agosto 2026", monthlyPublicationText: "Agosto 2026 EUR/MWh", bandsPublicationText: "Agosto 2026 F1 (1 ore) 174,516 F2 (1 ore) 204,353 F3 (1 ore) 171,716 EUR/MWh", sourceReference: gmeSource, retrievedAt: now }), /GME_PUBLICATION_VALUES_MISSING/);
console.log("PARTIAL_PUBLICATION_FAIL_CLOSED=PASS");

const discovered2028 = findPublicationLink('<a href="/Portals/0/Documents/it-IT/PUN%20Gennaio%202028.pdf">PUN gennaio 2028</a>', "https://gme.mercatoelettrico.org/it-it/Home/Pubblicazioni/PrezzoMedioDel300", "2028-01");
assert.equal(discovered2028, "https://gme.mercatoelettrico.org/Portals/0/Documents/it-IT/PUN%20Gennaio%202028.pdf");
console.log("PUN_YEAR_INDEPENDENT_DISCOVERY=PASS");

// A candidate that is not from GME is never canonical (ARERA PLACET is no source of the PUN Index, Tony 17/12/2026).
const notGme = await runPunMarketRefresh({ tenantId: tenant, repositories: makeRepositories(), sourceReader: { async load({ referenceMonth }) { return { arera: { record: recordFor({ month: referenceMonth }) } }; } }, now, runId: "pun-arera-only", trigger: "TEST", dryRun: true });
assert.equal(notGme.status, "FAILED"); assert.equal(notGme.monthsFailed, 6);
console.log("ARERA_CANONICAL_FALLBACK_BLOCKED=PASS");

// Tony 17/12/2026 (regola definitiva): no source is authorised for the monthly PUN Index GME. A reading that carries one is
// refused in the dry run and in the real run; nothing is written to the archive, nothing approved.
for (const dryRun of [true, false]) {
  const repositories = makeRepositories();
  const result = await runPunMarketRefresh({ tenantId: tenant, repositories, sourceReader: sourceReader(), now, runId: `pun-monthly-${dryRun}`, trigger: "TEST", dryRun });
  assert.equal(result.status, "FAILED"); assert.equal(result.monthsFailed, 6); assert.equal(result.monthsCreated, 0);
  assert.ok(result.errors.every((error) => /:PUN_INDEX_SOURCE_NOT_CONFIGURED$/.test(error)), JSON.stringify(result.errors));
  assert.equal((await repositories.marketArchiveRepository.list(tenant)).length, 0);
}
console.log("PUN_INDEX_MONTHLY_NEVER_WRITTEN=PASS");

// Bands only («Prezzo medio per fasce»): never written or approved by the refresh; an approved month with the same bands stays as
// it is, a different reading is only reported; a month without an approved version is reported (PUN_MONTHLY_NOT_DOCUMENTED).
{
  const empty = makeRepositories();
  const blocked = await runPunMarketRefresh({ tenantId: tenant, repositories: empty, sourceReader: bandsReader, now, runId: "pun-bands-only", trigger: "TEST" });
  assert.equal(blocked.monthsCreated, 0);
  assert.ok(blocked.errors.length === 6 && blocked.errors.every((error) => /PUN_MONTHLY_NOT_DOCUMENTED/.test(error)));
  assert.equal((await empty.marketArchiveRepository.list(tenant)).length, 0);
  console.log("PUN_BANDS_ONLY_NEVER_WRITES_MONTHLY=PASS");
  const published = makeRepositories();
  await seedBands(published, closedPunTargetMonths(now));
  const before = structuredClone(await published.marketArchiveRepository.list(tenant));
  const same = await runPunMarketRefresh({ tenantId: tenant, repositories: published, sourceReader: bandsReader, now: "2026-09-04T01:00:00.000Z", runId: "pun-bands-same", trigger: "TEST" });
  assert.equal(same.monthsUnchanged, 6); assert.equal(same.monthsCreated, 0); assert.equal(same.status, "SUCCESS");
  const differs = await runPunMarketRefresh({ tenantId: tenant, repositories: published, sourceReader: { async load({ referenceMonth }) { return { gme: { record: referenceMonth === "2026-08" ? bandsOnlyFor(referenceMonth, 1) : bandsOnlyFor(referenceMonth) } }; } }, now: "2026-09-04T02:00:00.000Z", runId: "pun-bands-differ", trigger: "TEST" });
  assert.deepEqual(differs.errors, ["2026-08:PUN_PUBLISHED_BANDS_DIFFER"]);
  assert.deepEqual(await published.marketArchiveRepository.list(tenant), before);
  // A bill priced on the single PUN finds no monthly PUN Index: «Fonte non configurata», the bands never take its place.
  const resolved = await resolveOfficialPunForBill(published.marketArchiveRepository, { tenantId: tenant, vector: "EE", billingPeriod: { periodStart: "2026-07-01", periodEnd: "2026-08-01" }, structure: "MONO" });
  assert.equal(resolved[0].status, "UNAVAILABLE"); assert.equal(resolved[0].unavailableReason, "PUN_INDEX_SOURCE_NOT_CONFIGURED");
  console.log("PUN_BANDS_ONLY_APPROVED_UNTOUCHED=PASS");
}

const lockRepositories = makeRepositories();
await lockRepositories.marketRefreshLocks.put({ tenantId: tenant, recordId: deterministicRecordId("market-refresh-lock", tenant, "pun-market-refresh"), payload: { ownerRunId: "other", expiresAt: "2026-09-04T00:15:00.000Z" }, now });
const locked = await runPunMarketRefresh({ tenantId: tenant, repositories: lockRepositories, sourceReader: sourceReader(), now, runId: "pun-locked", trigger: "TEST" });
assert.equal(locked.status, "ALREADY_RUNNING");
console.log("MARKET_REFRESH_CONCURRENCY_GUARD=PASS");

assert.equal(punRefreshStateIsStale({ lastSuccessfulAt: "2026-07-01T00:00:00.000Z" }, now), true);
console.log("PUN_REFRESH_STALE_TRACKED=PASS");
assert.deepEqual(configuredMarketRefreshTenants({ APP_RUNTIME_MODE: "production", MARKET_REFRESH_TENANT_IDS: "tenant_a,tenant_b" }), ["tenant_a", "tenant_b"]);
assert.throws(() => configuredMarketRefreshTenants({ APP_RUNTIME_MODE: "production" }), /MARKET_REFRESH_TENANTS_REQUIRED/);
assert.throws(() => marketCronSecretConfigured({}), /CRON_SECRET_REQUIRED/);
assert.equal(marketCronAuthorizationMatches(new Request("https://example.test", { headers: { authorization: "Bearer qa-secret" } }), "qa-secret"), true);
assert.equal(marketCronAuthorizationMatches(new Request("https://example.test", { headers: { authorization: "Bearer wrong" } }), "qa-secret"), false);
const vercel = JSON.parse(await readFile("vercel.json", "utf8"));
assert.ok(vercel.crons.some((cron) => cron.path === "/api/cron/regulatory-refresh" && cron.schedule === "15 3 8 * *"));
// Product rule (owner, 2026-10-26): PUN acquired every 15 days, after the official publication by the 10th.
assert.ok(vercel.crons.some((cron) => cron.path === "/api/cron/market-refresh" && cron.schedule === "15 4 11,26 * *"));
console.log("CRON_SECRET_PROTECTED=PASS");

// Retention (Tony 17/11/2026): approved PUN older than six closed months leaves the active archive, recoverably, with its history.
{
  const retentionRepositories = makeRepositories();
  await seedBands(retentionRepositories, ["2026-01", "2026-02", ...closedPunTargetMonths(now)]);
  const later = await runPunMarketRefresh({ tenantId: tenant, repositories: retentionRepositories, sourceReader: bandsReader, now, runId: "pun-retention-new", trigger: "TEST" });
  const all = await retentionRepositories.marketArchiveRepository.list(tenant);
  const oldest = later.targetMonths.at(-1);
  assert.equal(later.monthsRetired, 2);
  assert.ok(all.filter((record) => record.status === "APPROVED").every((record) => record.month >= oldest));
  const retired = all.filter((record) => record.month < oldest);
  assert.ok(retired.length === 2 && retired.every((record) => record.status === "REJECTED" && record.history.at(-1).reason === "PUN_RETENTION_6_MONTHS" && record.record.f3 !== undefined));
  console.log("PUN_RETENTION_RECOVERABLE=PASS");
}
console.log("market refresh smoke: ok");
