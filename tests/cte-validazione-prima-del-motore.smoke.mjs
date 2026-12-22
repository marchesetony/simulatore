import assert from "node:assert/strict";
import { prepareBillDrivenSimulation, resolveBillDrivenExecution } from "../app/lib/calculation/bill-driven.ts";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";

// Tony 22/12/2026, regola 8: «La validazione normativa della CTE deve precedere la sua utilizzabilità nel motore.»
// An approved CTE enters simulations, comparisons and proposals only when its latest normative validation is VALIDATA for
// the approved version in use. CTEs approved before the validation existed, or «Da chiarire», stay out. Per company.
const tenantA = "tenant_rule8-a";
const tenantB = "tenant_rule8-b";
const contractFor = (tenant, cteId, expiry = { status: "EXPIRES_ON", date: "2026-12-31" }) => ({ ...structuredClone(syntheticElectricityCte), tenantId: tenant, cteId, recordId: cteId,
  offer: { ...syntheticElectricityCte.offer, name: "Offerta QA PUN per fasce", code: cteId }, validity: { periodStart: "2026-10-01", periodEnd: "2026-12-31" }, expiry });
const archive = (contract, commercialStatus = "ACTIVE") => ({
  archiveId: contract.cteId, tenantId: contract.tenantId, cteId: contract.cteId, vector: contract.vector, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z",
  currentWorkingVersionId: `${contract.cteId}-v1`, currentApprovedVersionId: `${contract.cteId}-v1`,
  versions: [{ versionId: `${contract.cteId}-v1`, versionNumber: 1, supersedesVersionId: null, status: "APPROVED", contract: { ...contract, approval: { ...contract.approval, status: "APPROVED" } }, createdAt: "2026-10-01T00:00:00.000Z" }],
  approvals: [], history: [], commercialStatus,
});

const known = (value) => ({ status: "KNOWN", value });
const found = (value) => ({ value, status: "FOUND", confidence: 0.99, source: "DOCUMENT_AI" });
const notFound = () => ({ value: null, status: "NOT_FOUND", confidence: 0, source: "DOCUMENT_AI" });
const billFor = (tenant, id, period, issueDate = "2026-11-10") => {
  const versionId = `${id}-v1`;
  const contract = { schemaVersion: 1, recordId: `${id}::energy::${versionId}`, version: "1", parentVersionId: null, tenantId: tenant, approval: { status: "DRAFT", reason: "BILL_PENDING_REVIEW" }, recordType: "BILL", billId: id, vector: "EE",
    billingPeriod: period, currentSupplier: "QA Supplier", customer: { customerId: `customer-${id}`, customerType: "NON_RESIDENTIAL", name: known("QA Customer"), taxIdentifiers: [] },
    offer: { supplier: "QA Supplier", offerName: known("QA Offer"), offerCode: known("QA-OFFER") }, regulatedCharges: [], fieldProvenance: [], reviewState: "APPROVED",
    supply: { vector: "EE", pod: "ITQA00000000001", voltageLevel: "LV" }, consumption: { vector: "EE", f1: known(100), f2: known(50), f3: known(25), total: known(175) } };
  const structuredBill = { schemaVersion: 1, vector: found("EE"), supplier: found("QA Supplier"), customerName: found("QA Customer"), customerId: found(`customer-${id}`), customerType: found("NON_RESIDENTIAL"), customerTaxIdentifier: notFound(),
    billingPeriod: found({ from: period.periodStart ?? null, to: period.periodEnd ?? null }), totalAmount: found(20), annualConsumption: found(2100), billedConsumption: found(175), pod: found("ITQA00000000001"), pdr: notFound(), voltageLevel: found("LV"), powerKw: found(10),
    f1Consumption: found(100), f2Consumption: found(50), f3Consumption: found(25), smcConsumption: notFound(), conversionCoefficient: notFound(), pcs: notFound(), offerName: found("QA Offer"), offerCode: found("QA-OFFER"),
    extendedFacts: [{ code: "SUPPLY_USE_CATEGORY_RAW", value: "Altri usi", status: "FOUND" }, { code: "POWER_COMMITTED", value: "10 kW", status: "FOUND" }, { code: "POWER_AVAILABLE", value: "10 kW", status: "FOUND" }, { code: "VOLTAGE_CLASS_RAW", value: "BT", status: "FOUND" }, { code: "DOMESTIC_RESIDENCE_STATUS_RAW", value: "Altri usi", status: "FOUND" }, { code: "BILL_ISSUE_DATE", value: issueDate, status: "FOUND" }],
    economicChargeLines: [] };
  return { id, tenantId: tenant, ownerUserId: "qa_admin", fileName: `${id}.pdf`, objectKey: `${id}.pdf`, size: 100, createdAt: "2026-11-10T00:00:00.000Z", updatedAt: "2026-11-10T00:00:00.000Z", currentVersionId: versionId, currentApprovedVersionId: versionId, lifecycleState: "ACTIVE", lifecycleVersion: 1,
    retention: { retentionClass: "FISCAL_DOCUMENT", policyId: "FISCAL_15_MONTHS", policyVersion: 2, archivedAt: null, deletionDueAt: null, deletedAt: null }, lifecycleHistory: [],
    versions: [{ versionId, versionNumber: 1, supersedesVersionId: null, status: "EXTRACTED", fields: {}, createdAt: "2026-11-10T00:00:00.000Z", origin: "INGESTION", energyContract: contract, structuredBill }],
    provenance: [], approvals: [{ approvalId: `${id}-approval`, tenantId: tenant, documentId: id, versionId, versionNumber: 1, approvedAt: "2026-11-10T00:00:00.000Z", origin: "LOCAL_APPROVAL", supersedesApprovalId: null, actorId: "qa_admin", auditEventId: `${id}-audit` }] };
};
const principalFor = (tenant) => ({ userId: "qa_admin", tenantId: tenant, role: "ADMIN", sessionId: "session_local-dev", issuedAt: "2026-12-01T00:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z", source: "LOCAL_SYNTHETIC" });
const bills = new Map([tenantA, tenantB].map((tenant) => [tenant, billFor(tenant, "bill-expiry", { periodStart: "2026-10-01", periodEnd: "2026-10-31" })]));
const ctes = [archive(contractFor(tenantA, "CTE_EXPIRY_GATE")), archive(contractFor(tenantB, "CTE_OTHER", { status: "EXPIRES_ON", date: "2027-06-30" }))];
ctes[1].versions[0].contract.validity = { periodStart: "2026-10-01", periodEnd: "2027-06-30" };
const repositories = {
  billRepository: { async get(t, id) { const bill = bills.get(t); return bill && bill.id === id ? bill : null; }, async list(t) { return bills.has(t) ? [bills.get(t)] : []; } },
  foundationMemberships: { async list() { return []; } },
  cteArchiveRepository: { async get(t, id) { return ctes.find((item) => item.tenantId === t && (item.archiveId === id || item.cteId === id)) ?? null; }, async list(t) { return ctes.filter((item) => item.tenantId === t); }, async save() { throw new Error("NO_WRITE_EXPECTED"); } },
  marketArchiveRepository: { async get() { return null; }, async list() { return []; }, async save() { throw new Error("NO_WRITE_EXPECTED"); } },
};
const validations = [];
repositories.cteValidations = { async list(t) { return validations.filter((item) => item.tenantId === t).map((payload) => ({ tenantId: payload.tenantId, recordId: payload.validationId, payload })); } };
const validation = (tenant, archiveId, archiveVersionId, outcome, at) => ({ validationId: `v-${validations.length}`, tenantId: tenant, ingestionId: archiveId, archiveId, archiveVersionId, trigger: "REVALIDATION", actor: "qa_admin", at, result: { outcome, findings: [], openFindings: [] }, decision: outcome === "VALIDATA" ? "ABILITABILE" : "NON_ABILITABILE" });
const outcomeOf = async (tenant) => (await prepareBillDrivenSimulation(principalFor(tenant), repositories, "bill-expiry", "EXCLUDED", "2026-12-15", "2026-12-15")).candidates.map((item) => [item.compatibilityReason, item.finalStatus]);
const execute = (tenant) => resolveBillDrivenExecution(principalFor(tenant), repositories, { billId: "bill-expiry", billVersionId: "bill-expiry-v1", cteId: "CTE_EXPIRY_GATE", cteVersionId: "CTE_EXPIRY_GATE-v1", taxTreatment: "EXCLUDED", calculationDate: "2026-12-15", today: "2026-12-15" });

// 1. Approved before the validation existed (no record): not usable, said why, and a direct request is refused.
assert.deepEqual(await outcomeOf(tenantA), [["CTE_VALIDATION_REQUIRED", "BLOCKED"]]);
await assert.rejects(execute(tenantA), /REVIEW_REQUIRED/);
// 1b. A forcing authorized for this bill and CTE never reopens it (Tony 22/12/2026 13:31Z: «Verifica che il confronto forzato
// non aggiri i blocchi di validazione»): the candidate stays BLOCKED and a request carrying the forcing is refused.
repositories.eligibilityOverrides = { async list(t) { return t !== tenantA ? [] : [{ tenantId: t, recordId: "override_rule8", payload: { overrideId: "override_rule8", tenantId: t, billId: "bill-expiry", billVersionId: "bill-expiry-v1", cteId: "CTE_EXPIRY_GATE", status: "AUTHORIZED", overrideScope: ["CONSUMPTION_THRESHOLD_MISMATCH", "VOLTAGE_MISMATCH", "CUSTOMER_LEGAL_TYPE_MISMATCH"], authorizedByUserId: "qa_admin", requestedByUserId: "qa_admin", reason: "QA", oneShot: false } }]; } };
assert.deepEqual(await outcomeOf(tenantA), [["CTE_VALIDATION_REQUIRED", "BLOCKED"]]);
await assert.rejects(resolveBillDrivenExecution(principalFor(tenantA), repositories, { billId: "bill-expiry", billVersionId: "bill-expiry-v1", cteId: "CTE_EXPIRY_GATE", cteVersionId: "CTE_EXPIRY_GATE-v1", taxTreatment: "EXCLUDED", calculationDate: "2026-12-15", today: "2026-12-15", eligibilityOverrideId: "override_rule8" }), /REVIEW_REQUIRED/);
delete repositories.eligibilityOverrides;
// 2. Latest validation «Da chiarire»: still out.
validations.push(validation(tenantA, "CTE_EXPIRY_GATE", "CTE_EXPIRY_GATE-v1", "DA_CHIARIRE", "2026-12-20T10:00:00.000Z"));
assert.deepEqual(await outcomeOf(tenantA), [["CTE_VALIDATION_REQUIRED", "BLOCKED"]]);
// 3. A validation of another approved version does not enable this one.
validations.push(validation(tenantA, "CTE_EXPIRY_GATE", "CTE_EXPIRY_GATE-v0", "VALIDATA", "2026-12-21T10:00:00.000Z"));
assert.deepEqual(await outcomeOf(tenantA), [["CTE_VALIDATION_REQUIRED", "BLOCKED"]]);
// 4. VALIDATA for the version in use: usable, and the gate no longer appears.
validations.push(validation(tenantA, "CTE_EXPIRY_GATE", "CTE_EXPIRY_GATE-v1", "VALIDATA", "2026-12-22T10:00:00.000Z"));
assert.ok(!(await outcomeOf(tenantA)).some(([reason]) => reason === "CTE_VALIDATION_REQUIRED"));
// 5. A later «Da chiarire» (revalidation) takes it out again.
validations.push(validation(tenantA, "CTE_EXPIRY_GATE", "CTE_EXPIRY_GATE-v1", "DA_CHIARIRE", "2026-12-22T11:00:00.000Z"));
assert.deepEqual(await outcomeOf(tenantA), [["CTE_VALIDATION_REQUIRED", "BLOCKED"]]);
// 6. Per company: company A's validation never enables company B's CTE.
validations.push({ ...validation(tenantA, "CTE_OTHER", "CTE_OTHER-v1", "VALIDATA", "2026-12-22T12:00:00.000Z") });
assert.deepEqual(await outcomeOf(tenantB), [["CTE_VALIDATION_REQUIRED", "BLOCKED"]]);

const parseRequest = () => ({ schemaVersion: 1, tenantId: tenantA, vector: "EE", calculationDate: "2026-12-15", supplyPeriod: { periodStart: "2026-10-01", periodEnd: "2026-11-01" }, customerCategory: "NON_RESIDENTIAL", currency: "EUR", taxTreatment: "EXCLUDED", consumption: { basis: "PERIOD", unit: "KWH", f1: 100, f2: 50, f3: 25 }, voltageLevel: "LV" });
// 7. Comparison ranking: only CTEs whose validated version is the approved one take part.
const { compareApprovedOffers } = await import("../app/lib/comparison/service.ts");
const { validatedArchiveVersions } = await import("../app/lib/calculation/bill-driven.ts");
const map = await validatedArchiveVersions(repositories, tenantA);
assert.equal(map.has("CTE_EXPIRY_GATE"), false);
const forcedRanking = await compareApprovedOffers(repositories.cteArchiveRepository, repositories.marketArchiveRepository, parseRequest(), { validatedCteVersions: new Map(), eligibilityOverriddenCteIds: new Set(["CTE_EXPIRY_GATE"]) });
assert.equal(forcedRanking.results.length, 0, "a forced but unvalidated CTE is not priced in the comparison");
assert.ok(!forcedRanking.ranking.length);

// 8. Collaudo 22/12/2026 (BPower 071808E / Be Relax 06.25): a comparison forced on the consumption threshold is re-read
// unchanged by the proposal (all the forcible reasons, authorization instant kept), so it can become a proposal.
const { parseSimulationRequest } = await import("../app/lib/calculation/input.ts");
const forced = { overrideId: "override_abc", authorizedByUserId: "qa_admin", authorizedAt: "2026-12-22T13:03:01.053Z", reason: "Collaudo", originalMismatchReasons: ["CONSUMPTION_THRESHOLD_MISMATCH"] };
const request = { schemaVersion: 1, tenantId: tenantA, vector: "EE", calculationDate: "2026-12-15", supplyPeriod: { periodStart: "2026-10-01", periodEnd: "2026-11-01" }, customerCategory: "NON_RESIDENTIAL", currency: "EUR", taxTreatment: "EXCLUDED",
  consumption: { basis: "PERIOD", unit: "KWH", f1: 3, f2: 4, f3: 3 }, voltageLevel: "LV", eligibilityOverride: forced };
let parsed;
try { parsed = parseSimulationRequest(request, tenantA); } catch (error) { parsed = error; }
if (!(parsed instanceof Error)) {
  assert.deepEqual(parsed.eligibilityOverride, forced);
  assert.deepEqual(parseSimulationRequest(JSON.parse(JSON.stringify(parsed)), tenantA).eligibilityOverride, forced);
} else assert.fail(`request not parsed: ${parsed.message}`);

console.log("CTE_VALIDATION_ENGINE_GATE=PASS");
