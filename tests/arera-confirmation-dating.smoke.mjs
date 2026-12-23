import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { areraDecisionAdoptionDate, confirmedFromDecision, createRegulatoryValue } from "../app/lib/foundation/arera-electricity-regulatory.ts";
import { CALCULATED_REGULATORY_DOMAINS } from "../app/lib/calculation/regulated-ee.ts";
import { runRegulatoryRefresh } from "../app/lib/regulatory-refresh/service.ts";
import { regulatoryDomainKey } from "../app/lib/regulatory-refresh/registry.ts";
import { pdfCompactText } from "../app/lib/regulatory-refresh/pdf-text.ts";

// Tony 23/12/2026: automatic update of the official data with correct temporal substitution. 343/2026/R/com (from 01/10/2026)
// only confirms the ASOS/ARIM/UC3/UC6 of 227/2026 and 588/2025: the update must record it as the source of Q4 2026.
class MemoryRepository {
  constructor() { this.records = []; }
  async get(tenantId, recordId) { return this.records.find((record) => record.tenantId === tenantId && record.recordId === recordId) ?? null; }
  async list(tenantId) { return this.records.filter((record) => record.tenantId === tenantId); }
  async put(input) {
    const existing = await this.get(input.tenantId, input.recordId);
    if (input.idempotencyKey && existing?.idempotencyKey === input.idempotencyKey) return existing;
    if (input.expectedVersion === undefined && existing) throw new Error("PERSISTENCE_RECORD_ALREADY_EXISTS");
    const next = { schemaVersion: 1, recordId: input.recordId, tenantId: input.tenantId, version: existing ? existing.version + 1 : 1, createdAt: input.now, updatedAt: input.now, payload: structuredClone(input.payload), ...(input.idempotencyKey ? { idempotencyKey: input.idempotencyKey } : {}) };
    this.records = this.records.filter((record) => !(record.tenantId === input.tenantId && record.recordId === input.recordId)); this.records.push(next); return next;
  }
  async append(input) { if (await this.get(input.tenantId, input.recordId)) throw new Error("PERSISTENCE_APPEND_ONLY_CONFLICT"); return this.put(input); }
}
const repos = () => ({ regulatoryValues: new MemoryRepository(), approvalDomains: new MemoryRepository(), auditEvents: new MemoryRepository(), regulatoryRefreshState: new MemoryRepository(), regulatoryRefreshRuns: new MemoryRepository() });

// Same rule as verifiedOpenEndedUntil of the reliability protocol (thread «Validare le CTE durante il caricamento», not
// committed): an open-ended value is proven to the end of the quarter of its start or of the latest confirming resolution.
const keys = (reference) => [...(reference ?? "").matchAll(/(\d{1,4})-(20\d{2})-R/g)].map((match) => `${match[1]}-${match[2]}`);
const provenUntil = (record, archive) => {
  let latest = Date.parse(record.effectiveFrom);
  for (const key of keys(record.confirmationSource)) for (const other of archive) if (keys(other.sourceReference).includes(key) && Date.parse(other.effectiveFrom) > latest) latest = Date.parse(other.effectiveFrom);
  const date = new Date(latest); return new Date(Date.UTC(date.getUTCFullYear(), Math.floor(date.getUTCMonth() / 3) * 3 + 3, 1)).toISOString().slice(0, 10);
};

const tenant = "tenant_confirmation-smoke";
const URL_227 = "https://www.arera.it/fileadmin/allegati/docs/26/227-26-TABELLE.xlsx";
const URL_588 = "https://www.arera.it/fileadmin/allegati/docs/25/588-25-R-com-tabelle.xlsx";
const URL_343 = "https://www.arera.it/fileadmin/allegati/docs/26/343-2026-R-com.pdf";
const domains = CALCULATED_REGULATORY_DOMAINS.filter((domain) => ["ASOS", "ARIM", "UC3", "UC6"].includes(domain.componentCode));
assert.ok(domains.length >= 4, "system-charge domains present");
const domainKeys = domains.map(regulatoryDomainKey);
const stored = domains.map((domain, index) => createRegulatoryValue({ tenantId: tenant, sourceType: "OFFICIAL_ATTACHMENT", sourceReference: domain.componentCode === "ASOS" ? URL_227 : URL_588, officialIdentifier: `QA-${domain.componentCode}-${domain.customerScope}-${domain.normalizedUnit}-${domain.regulatoryVariant ?? "L"}`, publicationDate: domain.componentCode === "ASOS" ? "2026-06-25" : "2025-12-30", retrievedAt: "2026-09-01T03:40:00.000Z", effectiveFrom: domain.componentCode === "ASOS" ? "2026-07-01" : "2026-01-01", effectiveTo: null, componentCode: domain.componentCode, customerScope: domain.customerScope, ...(domain.regulatoryVariant === undefined ? {} : { regulatoryVariant: domain.regulatoryVariant }), originalValue: 0.01 + index / 1000, originalUnit: domain.normalizedUnit, applicationBasis: "QA fixture", sourceSha256: "a".repeat(64), ...(domain.componentCode === "ASOS" ? {} : { confirmationSource: "https://www.arera.it/x/98-2026-R-com.pdf;https://www.arera.it/x/227-2026-R-com.pdf" }) }));
const repositories = repos();
const reader = (records) => ({ adapterName: "ARERA_ELECTRICITY", async load() { return records; } });
// The CALCULATED domains outside ASOS/ARIM/UC3/UC6 are not part of this check: the reader of the test returns only these.
const run = (records, runId, now) => runRegulatoryRefresh({ tenantId: tenant, repositories, sourceReader: reader(records), now, runId, trigger: "TEST", domainKeys });
const first = await run(stored, "q3", "2026-09-01T03:40:00.000Z");
assert.equal(first.status, "SUCCESS", JSON.stringify(first.errors ?? first));
const archiveQ3 = (await repositories.regulatoryValues.list(tenant)).map((item) => item.payload);
for (const record of archiveQ3) assert.ok(provenUntil(record, archiveQ3) <= "2026-10-01", `${record.componentCode} before 343: never proven for October`);
console.log("Q4_NOT_PROVEN_BEFORE_343=PASS");

// The date comes from the official 343/2026 PDF itself (two real copies kept as fixtures).
for (const name of ["arera-343-2026-libreoffice-incremental.pdf", "arera-343-2026-type0-objstm-aes256.pdf"]) {
  const bytes = new Uint8Array(await readFile(new URL(`./fixtures/pdf/${name}`, import.meta.url)));
  assert.equal(areraDecisionAdoptionDate(pdfCompactText(bytes).text), "2026-09-29", name);
}
assert.equal(areraDecisionAdoptionDate("deliberazione 227/2026/R/com"), null, "no date, no confirmation dating");
console.log("ARERA_343_DATE_FROM_OFFICIAL_PDF=PASS");
const confirmation = { identifier: "343/2026/R/com", effectiveFrom: "2026-10-01", url: URL_343, sourceSha256: "3".repeat(64), adoptedOn: "2026-09-29" };
const q4 = stored.map((record) => confirmedFromDecision(record, confirmation));
q4.forEach((record, index) => {
  assert.equal(record.effectiveFrom, "2026-10-01"); assert.equal(record.effectiveTo, null);
  assert.equal(record.normalizedValue, stored[index].normalizedValue, "value never changed"); assert.equal(record.normalizedUnit, stored[index].normalizedUnit);
  assert.equal(record.sourceReference, URL_343); assert.equal(record.sourceSha256, "3".repeat(64)); assert.equal(record.publicationDate, "2026-09-29");
  assert.ok(record.confirmationSource.includes(stored[index].sourceReference), "confirmed tables kept as provenance");
  assert.ok(record.officialIdentifier.startsWith("343/2026/R/com:conferma:")); assert.ok(record.applicationBasis.includes("343/2026/R/com"));
});
console.log("CONFIRMATION_KEEPS_SOURCE_DOCUMENT_DATE_VALIDITY_UNIT=PASS");
// A value already starting at or after the confirmation, or already bounded, is left as it is.
const later = { ...stored[0], effectiveFrom: "2026-10-01" }; assert.equal(confirmedFromDecision(later, confirmation), later);
const bounded = { ...stored[0], effectiveTo: "2026-10-01" }; assert.equal(confirmedFromDecision(bounded, confirmation), bounded);
console.log("CONFIRMATION_ONLY_OPEN_EARLIER_VALUES=PASS");

const dry = await runRegulatoryRefresh({ tenantId: tenant, repositories, sourceReader: reader(q4), now: "2026-10-02T03:40:00.000Z", runId: "q4-dry", trigger: "TEST", domainKeys, dryRun: true });
assert.equal(dry.status, "SUCCESS"); assert.equal((await repositories.regulatoryValues.list(tenant)).length, stored.length, "dry run writes nothing");
console.log("DRY_RUN_SEPARATE_FROM_PUBLICATION=PASS");

const second = await run(q4, "q4", "2026-10-02T03:40:00.000Z");
assert.equal(second.status, "SUCCESS", JSON.stringify(second));
assert.equal(second.replacedCount, domains.length, "each previous value bounded at the confirmation");
const archive = (await repositories.regulatoryValues.list(tenant)).map((item) => item.payload);
for (const domain of domains) {
  const same = archive.filter((record) => record.componentCode === domain.componentCode && record.customerScope === domain.customerScope && record.normalizedUnit === domain.normalizedUnit && record.regulatoryVariant === domain.regulatoryVariant);
  const open = same.filter((record) => record.effectiveTo === null && record.effectiveFrom === "2026-10-01");
  const closed = same.filter((record) => record.effectiveTo === "2026-10-01");
  assert.equal(open.length, 1); assert.equal(closed.length, 1, "previous value bounded, no overlap");
  assert.equal(same.length, 3, "original kept, bounded version and confirmed version");
  assert.equal(provenUntil(open[0], archive), "2027-01-01", `${domain.componentCode} Q4 proven through December`);
}
console.log("TEMPORAL_SUBSTITUTION_AT_2026_10_01=PASS"); console.log("NO_DUPLICATES_NO_OVERLAP=PASS"); console.log("Q4_PROVEN_THROUGH_DECEMBER=PASS");
// November and December use the confirmed value; Q1 2027 stays not proven until ARERA's next decision is read.
assert.ok(archive.every((record) => record.effectiveTo !== null || provenUntil(record, archive) <= "2027-01-01"));
console.log("Q1_2027_NOT_PRESUMED=PASS");

const third = await run(q4, "q4-again", "2026-10-03T03:40:00.000Z");
assert.equal(third.unchangedCount, domains.length); assert.equal(third.createdCount, 0); assert.equal(third.replacedCount, 0);
console.log("CONFIRMATION_IDEMPOTENT=PASS");
console.log("arera confirmation dating smoke: ok");
