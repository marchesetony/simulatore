import assert from "node:assert/strict";
import { romeToday } from "../app/lib/market/operational-window.ts";
import { assertCteUsableToday, prepareBillDrivenSimulation, resolveBillDrivenExecution } from "../app/lib/calculation/bill-driven.ts";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";

// Tony 17/12/2026 (14:08Z): an expired CTE can never be used, not even through a direct API request. Validity covers the whole
// last day on the Europe/Rome calendar and ends exactly at 00:00 of the following Italian day.
const tenantA = "tenant_expiry-a";
const tenantB = "tenant_expiry-b";
const contractFor = (tenant, cteId, expiry = { status: "EXPIRES_ON", date: "2026-12-31" }) => ({ ...structuredClone(syntheticElectricityCte), tenantId: tenant, cteId, recordId: cteId,
  offer: { ...syntheticElectricityCte.offer, name: "Offerta QA PUN per fasce", code: cteId }, validity: { periodStart: "2026-10-01", periodEnd: "2026-12-31" }, expiry });
const archive = (contract, commercialStatus = "ACTIVE") => ({
  archiveId: contract.cteId, tenantId: contract.tenantId, cteId: contract.cteId, vector: contract.vector, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-01T00:00:00.000Z",
  currentWorkingVersionId: `${contract.cteId}-v1`, currentApprovedVersionId: `${contract.cteId}-v1`,
  versions: [{ versionId: `${contract.cteId}-v1`, versionNumber: 1, supersedesVersionId: null, status: "APPROVED", contract: { ...contract, approval: { ...contract.approval, status: "APPROVED" } }, createdAt: "2026-10-01T00:00:00.000Z" }],
  approvals: [], history: [], commercialStatus,
});

// 1. The Italian day at the turn of the year (CET = UTC+1): 31/12 until 23:59:59 Rome, expired from 00:00 Rome of 1/1,
// including the hour between midnight and one o'clock that the UTC date used to leave open.
const record = archive(contractFor(tenantA, "CTE_EXPIRY_GATE"));
const version = record.versions[0];
const at = (instant) => romeToday(new Date(instant));
const outcome = (instant) => { try { assertCteUsableToday(record, version, at(instant)); return "USABLE"; } catch (error) { return error.code ?? error.message; } };
assert.equal(outcome("2026-12-30T23:00:00.000Z"), "USABLE"); // 00:00 Rome, 31/12
assert.equal(outcome("2026-12-31T12:00:00.000Z"), "USABLE");
assert.equal(outcome("2026-12-31T22:59:59.999Z"), "USABLE"); // 23:59:59 Rome, 31/12
assert.equal(outcome("2026-12-31T23:00:00.000Z"), "CTE_EXPIRED"); // 00:00 Rome, 1/1
assert.equal(outcome("2026-12-31T23:30:00.000Z"), "CTE_EXPIRED"); // 00:30 Rome, 1/1 (UTC still 31/12)
assert.equal(outcome("2026-12-31T23:59:59.999Z"), "CTE_EXPIRED"); // 00:59:59 Rome, 1/1
assert.equal(outcome("2027-01-01T00:00:00.000Z"), "CTE_EXPIRED"); // 01:00 Rome, 1/1
assert.equal(outcome("2027-01-01T10:00:00.000Z"), "CTE_EXPIRED");
assert.equal(outcome("2026-09-30T21:59:59.000Z"), "CTE_VALIDITY_MISMATCH"); // 23:59 Rome, 30/09: not yet subscribable
assert.throws(() => assertCteUsableToday(archive(contractFor(tenantA, "CTE_REMOVED"), "DELETED"), version, "2026-12-15"), /CTE_NOT_ACTIVE/);
const undeclared = archive(contractFor(tenantA, "CTE_UNDECLARED", { status: "NO_EXPIRY_DECLARED", reason: "NOT_STATED" }));
assert.doesNotThrow(() => assertCteUsableToday(undeclared, undeclared.versions[0], "2026-12-31"));
assert.throws(() => assertCteUsableToday(undeclared, undeclared.versions[0], "2027-01-01"), /CTE_EXPIRED/);

// 2. Direct API request with a forged calculation date: the server day decides, the client date never reopens the CTE.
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
const reasonOn = async (tenant, asOf, today) => (await prepareBillDrivenSimulation(principalFor(tenant), repositories, "bill-expiry", "EXCLUDED", asOf, today)).candidates.map((item) => item.compatibilityReason);
assert.ok(!(await reasonOn(tenantA, "2026-12-31", "2026-12-31")).includes("CTE_EXPIRED"), "31/12: still usable");
assert.deepEqual(await reasonOn(tenantA, "2027-01-01", "2027-01-01"), ["CTE_EXPIRED"]);
// A request carrying 15/12 as calculation date on the Italian 1/1 (00:30 Rome = 23:30 UTC of 31/12) is refused.
assert.deepEqual(await reasonOn(tenantA, "2026-12-15", at("2026-12-31T23:30:00.000Z")), ["CTE_EXPIRED"]);
await assert.rejects(() => resolveBillDrivenExecution(principalFor(tenantA), repositories, { billId: "bill-expiry", billVersionId: "bill-expiry-v1", cteId: "CTE_EXPIRY_GATE", cteVersionId: "CTE_EXPIRY_GATE-v1", taxTreatment: "EXCLUDED", calculationDate: "2026-12-15", today: at("2026-12-31T23:30:00.000Z") }), /CTE_EXPIRED/);
// Tenant separation: the other company only sees its own CTE, still valid in 2027; company A's CTE is not reachable from B.
assert.ok(!(await reasonOn(tenantB, "2027-01-01", "2027-01-01")).includes("CTE_EXPIRED"));
await assert.rejects(() => resolveBillDrivenExecution(principalFor(tenantB), repositories, { billId: "bill-expiry", billVersionId: "bill-expiry-v1", cteId: "CTE_EXPIRY_GATE", cteVersionId: "CTE_EXPIRY_GATE-v1", taxTreatment: "EXCLUDED", calculationDate: "2026-12-15", today: "2026-12-15" }), /CTE_NOT_COMPATIBLE/);

console.log("CTE_EXPIRY_SERVER_GATE=PASS");
