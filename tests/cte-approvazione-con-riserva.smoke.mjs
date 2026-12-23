// Tony 23/12/2026 11:39Z, «Approva con riserva»: an administrative approval, by the administrator of the company that owns
// the CTE only, of the contractual anomalies the validator could not settle, for interpretative or commercial questions only.
// Kept separate from the automatic regulatory verification, recorded in the audit, revocable, tied to the document version;
// the economic checks indispensable before a simulation still apply. Only local data: no DB, no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { syntheticElectricityCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { activeReservedApprovals, cteRegulatoryCheck, reservedApprovalEligibility, CTE_VALIDATION_STATUS_LABEL } from "../app/lib/cte/regulatory-check.ts";
import { cteApprovalGate } from "../app/lib/cte/review.ts";
import { approveCteFindingWithReserve, cteValidationView, revokeCteReservedApproval, validateCteIngestion } from "../app/lib/cte/regulatory-workflow.ts";
import { autoApproveVerifiedCte } from "../app/lib/cte/approval-service.ts";
import { canApproveWithReserve } from "../app/lib/access/reserved-approval.ts";
import { PLATFORM_TENANT_ID } from "../app/lib/access/types.ts";
import { cteError } from "../app/lib/cte/ingestion-api.ts";

const clone = (value) => structuredClone(value);
const doc = (pages, fileName = "cte.pdf", role = "CTE") => {
  let text = ""; const pageStarts = [];
  for (const page of pages) { pageStarts.push(text.length); text += `${page}\n`; }
  return { documentId: `doc-${fileName}`, role, fileName, contentType: "application/pdf", size: text.length, sha256: createHash("sha256").update(text).digest("hex"), addedAt: "2026-12-23T09:00:00.000Z", addedBy: "smoke", textStatus: "AVAILABLE", text, pageStarts };
};
const business = () => ({ ...clone(syntheticElectricityCte), validity: { periodStart: "2026-04-01", periodEnd: "2026-12-31" } });
const household = () => { const contract = business(); contract.eligibility = { ...contract.eligibility, customerTypes: ["RESIDENTIAL"], voltageLevels: ["LV"] }; contract.commercialTerms = { ...contract.commercialTerms, variableFees: [], imbalance: { status: "NOT_DECLARED", reason: "NOT_PROVIDED" } }; return contract; };
const open = (result) => result.openFindings.map((finding) => finding.code);

// CASA PROTETTA (Area di Prova), pages 4–5: the policy is included in the offer, the 69 € is due leaving before 12 months.
const CASA_FEE = "In caso di recesso anticipato prima dei 12 mesi di fornitura il cliente avrà una penale per l'opzione copertura polizza CASA PROTETTA di € 69,00.";
const casaPages = ["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete. Non sono previsti prodotti e/o servizi aggiuntivi.", "x", "x", "INCLUSA nell'offerta la polizza CASA PROTETTA in omaggio. Oneri di recesso anticipato di € 69,00 come da scheda.", CASA_FEE];
const exitField = [{ path: "commercialTerms.exitFee", value: { amount: 69, currency: "EUR", sourceText: CASA_FEE }, sourcePage: 5, sourceText: CASA_FEE }];

// Punto 8: the 69 € is an anomaly to evaluate. Clauses and the norm to consider are shown; no verdict either way.
{
  const casa = cteRegulatoryCheck({ vector: "EE", fields: exitField, contract: household(), documents: [doc(casaPages)] });
  assert.deepEqual(open(casa), ["EXIT_FEE_NOT_ALLOWED"]);
  const finding = casa.openFindings[0];
  assert.equal(casa.status, "DA_CHIARIRE", "not BLOCCATA: unlawfulness is not presumed");
  assert.equal(casa.outcome, "DA_CHIARIRE", "not VALIDATA: lawfulness is not presumed either");
  assert.equal(finding.kind, "AMBIGUITA");
  assert.match(finding.label, /da valutare rispetto alla norma, ammissibilità non presunta$/);
  assert.doesNotMatch(finding.label, /non ammess|vietat|illecit|lecit[oa]\b/i, "no verdict in the wording");
  assert.deepEqual(finding.sources.map((source) => source.page), [4, 5]);
  assert.ok(finding.norm?.source && finding.norm.reference, "the norm to evaluate against is named");
  const eligibility = reservedApprovalEligibility(finding);
  assert.equal(eligibility.eligible, true);
  assert.equal(eligibility.category, "INTERPRETATIVA");
  assert.match(eligibility.consequences, /né lecito né illecito|non dichiara/i);
  assert.deepEqual(finding.reservedApproval?.eligible, true, "the check annotates the finding for the screen");
}

// Punto 2: only interpretative or commercial questions. Never math errors, missing essential economic data, ascertained violations.
{
  const restriction = cteRegulatoryCheck({ vector: "EE", fields: [], contract: business(), documents: [doc(["Prezzo: PUN + 0,012 €/kWh, al lordo delle perdite di rete. L'offerta è riservata ai siti di clienti finali non domestici alimentati in bassa o in media tensione.", "Offerta riservata ai clienti altri usi in BT del mercato libero.", "Offerta riservata ai clienti già in fornitura con il venditore."])] });
  assert.deepEqual(open(restriction), ["COMMERCIAL_RESTRICTION_CONTRADICTORY"]);
  assert.equal(reservedApprovalEligibility(restriction.openFindings[0]).category, "COMMERCIALE");

  const lambda = cteRegulatoryCheck({ vector: "EE", fields: [], contract: business(), documents: [doc(["Prezzo energia: PUN*(1+λ) + K €/kWh. Il prezzo è al lordo delle perdite di rete."])] });
  assert.ok(lambda.openFindings.length && lambda.openFindings.every((finding) => finding.code === "FORMULA_SYMBOL_UNDEFINED"));
  for (const finding of lambda.openFindings) {
    const state = reservedApprovalEligibility(finding);
    assert.equal(state.eligible, false, "an undefined term of the price formula is essential economic data");
    assert.match(state.reason, /dato economico essenziale/i);
  }
  const losses = cteRegulatoryCheck({ vector: "EE", fields: [], contract: business(), documents: [doc(["Prezzo energia pari al PUN più spread di 0,012 €/kWh."])] });
  assert.ok(open(losses).includes("LOSS_TREATMENT_NOT_STATED"));
  assert.equal(reservedApprovalEligibility(losses.openFindings.find((finding) => finding.code === "LOSS_TREATMENT_NOT_STATED")).eligible, false);

  const duplicated = business();
  duplicated.commercialTerms = { ...duplicated.commercialTerms, fixedFees: [...duplicated.commercialTerms.fixedFees, { feeId: "oneri", label: "Oneri di sistema forfettari", amount: 5, currency: "EUR", unit: "EUR_PER_MONTH", taxTreatment: "EXCLUDED" }] };
  const math = cteRegulatoryCheck({ vector: "EE", fields: [], contract: duplicated, documents: [doc(["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete."])] });
  const dup = math.findings.find((finding) => finding.code === "REGULATED_CHARGE_DUPLICATED");
  assert.ok(dup);
  assert.equal(reservedApprovalEligibility(dup).eligible, false, "a duplicated charge is a calculation error");
  assert.match(reservedApprovalEligibility(dup).reason, /errore di calcolo/i);

  const separate = household(); separate.eligibility = { ...separate.eligibility, customerTypes: ["RESIDENTIAL"] };
  separate.commercialTerms = { ...separate.commercialTerms, variableFees: [{ feeId: "comm", label: "Commercializzazione", amount: 0.003, currency: "EUR", unit: "EUR_PER_KWH", taxTreatment: "EXCLUDED" }] };
  const violation = cteRegulatoryCheck({ vector: "EE", fields: [], contract: separate, documents: [doc(["Prezzo = PUN + 0,012 €/kWh, al lordo delle perdite di rete. Dispacciamento secondo delibera ARERA 111/06."])] });
  const domestic = violation.openFindings.find((finding) => finding.code === "DOMESTIC_SEPARATE_SUPPLY_CHARGES");
  assert.equal(domestic.kind, "DIFFORMITA");
  assert.equal(reservedApprovalEligibility(domestic).eligible, false, "an ascertained violation is never approvable");
  assert.match(reservedApprovalEligibility(domestic).reason, /violazione accertata/i);
  assert.equal(violation.status, "BLOCCATA");
}

// Punti 1 e 6: the company's administrator only. Directors (ANALYST), agents and subagents (VIEWER), the platform owner and
// another company's administrator are refused, by the server too.
const tenantId = "tenant_reserve-a";
const principal = (role, tenant = tenantId, userId = `user_${role.toLowerCase()}`) => ({ userId, tenantId: tenant, role, sessionId: "session_local-dev", issuedAt: "2026-12-23T00:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z", source: "LOCAL_SYNTHETIC" });
assert.equal(canApproveWithReserve(principal("ADMIN"), tenantId), true);
assert.equal(canApproveWithReserve(principal("ANALYST"), tenantId), false, "Direttore");
assert.equal(canApproveWithReserve(principal("VIEWER"), tenantId), false, "Agente e Subagente");
assert.equal(canApproveWithReserve(principal("ADMIN", PLATFORM_TENANT_ID), tenantId), false, "the NEX owner sees, does not approve");
assert.equal(canApproveWithReserve(principal("ADMIN", PLATFORM_TENANT_ID), PLATFORM_TENANT_ID), false, "not even on the platform's own tenant");
assert.equal(canApproveWithReserve(principal("ADMIN", "tenant_reserve-b"), tenantId), false, "another company's administrator");

function memoryRepository() {
  const rows = new Map();
  return {
    rows,
    async get(tenant, recordId) { return clone(rows.get(`${tenant}:${recordId}`) ?? null); },
    async list(tenant) { return [...rows.values()].filter((row) => row.tenantId === tenant).map(clone); },
    async put(input) { const id = `${input.tenantId}:${input.recordId}`; const current = rows.get(id); if (current && input.expectedVersion !== undefined && current.version !== input.expectedVersion) throw new Error("PERSISTENCE_VERSION_CONFLICT"); const next = { schemaVersion: 1, tenantId: input.tenantId, recordId: input.recordId, version: (current?.version ?? 0) + 1, createdAt: current?.createdAt ?? input.now, updatedAt: input.now, payload: clone(input.payload) }; rows.set(id, next); return clone(next); },
    async append(input) { if (this.rows.has(`${input.tenantId}:${input.recordId}`)) throw new Error("PERSISTENCE_DUPLICATE"); return this.put(input); },
  };
}
const casaContract = household();
casaContract.commercialTerms = { ...casaContract.commercialTerms, exitFee: { amount: 69, currency: "EUR", condition: "EARLY_EXIT_BEFORE_DURATION", durationReference: { value: 12, unit: "MONTHS", sourceText: "12 mesi" }, sourceText: CASA_FEE } };
const candidate = { ...casaContract, tenantId, approval: { status: "DRAFT", reason: "CTE_OCR_REVIEW_REQUIRED" } };
const field = (fieldPath, value) => ({ path: fieldPath, value, confidence: 0.99, sourcePage: 1, sourceText: `Evidenza ${fieldPath}`, status: "CONFIRMED" });
const fields = [field("supplier.name", candidate.supplier.name), field("supplier.supplierId", candidate.supplier.supplierId), field("offer.name", candidate.offer.name), field("offer.code", candidate.offer.code), field("validity.periodStart", candidate.validity.periodStart), field("validity.periodEnd", candidate.validity.periodEnd), field("eligibility.customerTypes", "RESIDENTIAL"), field("eligibility.voltageLevels", "LV"), field("pricing.mode", "INDEXED"), field("pricing.reference", "PUN"), field("pricing.spread.amount", candidate.pricing.spread.amount), field("taxTreatment", candidate.taxTreatment), { ...exitField[0], confidence: 0.99, status: "CONFIRMED" }];
const pages = [...casaPages.slice(0, 4), `${CASA_FEE}\n${fields.map((item) => item.sourceText).join("\n")}`];
const payload = { schemaVersion: 1, ingestionId: "cte-reserve", documentId: "cte-reserve", objectKey: "k", fileName: "casa.pdf", contentType: "application/pdf", size: 100, status: "REVIEW_REQUIRED", documentType: "CTE", vector: "EE", fields, extractionNotes: [], candidate, reviewedCandidate: candidate, corrections: [], errorCode: null, providerDiagnostics: null, attempts: [], approvedArchiveId: null, approvedSnapshot: null, sourceDocuments: [doc(pages, "casa.pdf")], clarifications: [] };
const ingestions = memoryRepository();
const validations = memoryRepository();
await ingestions.put({ tenantId, recordId: payload.ingestionId, payload, now: "2026-12-23T09:00:00.000Z" });

const before = cteApprovalGate({ ...payload, tenantId });
assert.deepEqual(before.regulatoryCheck.openFindings.map((finding) => finding.code), ["EXIT_FEE_NOT_ALLOWED"], "the fixture isolates the 69 € question");
assert.equal(before.approvalReady, false, "an open anomaly blocks the archive approval");
const findingKey = before.regulatoryCheck.openFindings[0].key;
const documentVersion = before.regulatoryCheck.documentVersion;
assert.match(documentVersion, /^[0-9a-f]{64}$/);
const motivation = "Penale legata alla polizza: valutata dall'amministratore con il venditore.";

// Server-side refusals, before anything is written.
for (const role of ["ANALYST", "VIEWER"]) await assert.rejects(() => approveCteFindingWithReserve({ principal: principal(role), ingestionId: payload.ingestionId, findingKey, motivation, repository: ingestions }), /CTE_RESERVED_APPROVAL_FORBIDDEN/, role);
await assert.rejects(() => approveCteFindingWithReserve({ principal: principal("ADMIN", PLATFORM_TENANT_ID), ingestionId: payload.ingestionId, findingKey, motivation, repository: ingestions }), /CTE_RESERVED_APPROVAL_FORBIDDEN/);
await assert.rejects(() => approveCteFindingWithReserve({ principal: principal("ADMIN", "tenant_reserve-b"), ingestionId: payload.ingestionId, findingKey, motivation, repository: ingestions }), /CTE_INGESTION_NOT_FOUND/, "another company does not even see the CTE");
// Punto 3: mandatory motivation.
for (const bad of [undefined, "", "   ", "troppo", "x".repeat(257)]) await assert.rejects(() => approveCteFindingWithReserve({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, findingKey, motivation: bad, repository: ingestions }), /CTE_RESERVED_APPROVAL_MOTIVATION_INVALID/);
await assert.rejects(() => approveCteFindingWithReserve({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, findingKey: "UNKNOWN:0", motivation, repository: ingestions }), /CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN/);
await assert.rejects(() => approveCteFindingWithReserve({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, findingKey, motivation, expectedDocumentVersion: "0".repeat(64), repository: ingestions }), /CTE_RESERVED_APPROVAL_VERSION_CHANGED/, "the screen confirmed another version");
// The audit comes first: if it fails, the approval is not stored (found in the local browser run).
await assert.rejects(() => approveCteFindingWithReserve({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, findingKey, motivation, repository: ingestions, beforeWrite: async () => { throw new Error("AUDIT_REDACTION_REQUIRED"); } }), /AUDIT_REDACTION_REQUIRED/);
assert.equal((await ingestions.get(tenantId, payload.ingestionId)).version, 1, "no refused attempt wrote anything");
// Errors reach the screen with their HTTP status.
assert.equal(cteError(new Error("CTE_RESERVED_APPROVAL_FORBIDDEN")).status, 403);
assert.equal(cteError(new Error("CTE_RESERVED_APPROVAL_NOT_ALLOWED")).status, 409);
assert.equal(cteError(new Error("CTE_RESERVED_APPROVAL_VERSION_CHANGED")).status, 409);
assert.equal(cteError(new Error("CTE_RESERVED_APPROVAL_MOTIVATION_INVALID")).status, 400);

// The view tells the screen who may see the button.
assert.equal((await cteValidationView({ tenantId, ingestionId: payload.ingestionId, repository: ingestions, validations, principal: principal("ADMIN") })).canApproveWithReserve, true);
for (const who of [principal("ANALYST"), principal("VIEWER"), principal("ADMIN", PLATFORM_TENANT_ID)]) assert.equal((await cteValidationView({ tenantId, ingestionId: payload.ingestionId, repository: ingestions, validations, principal: who })).canApproveWithReserve, false);
assert.equal((await cteValidationView({ tenantId, ingestionId: payload.ingestionId, repository: ingestions, validations })).canApproveWithReserve, false, "no principal, no button");

// Punto 4 e 7: the approval records who, company, when, why, document version and the anomaly; the status says it is
// an administrative decision, never «Verificata automaticamente».
const { approval } = await approveCteFindingWithReserve({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, findingKey, motivation, expectedDocumentVersion: documentVersion, repository: ingestions });
assert.equal(approval.action, "APPROVE");
assert.equal(approval.actorId, "user_admin");
assert.equal(approval.actorRole, "ADMIN");
assert.equal(approval.tenantId, tenantId);
assert.equal(approval.motivation, motivation);
assert.equal(approval.documentVersion, documentVersion);
assert.equal(approval.findingCode, "EXIT_FEE_NOT_ALLOWED");
assert.match(approval.findingFingerprint, /^[0-9a-f]{64}$/);
assert.ok(approval.at && approval.clause?.page);
const stored = await ingestions.get(tenantId, payload.ingestionId);
assert.deepEqual(stored.payload.reviewedCandidate, candidate, "the contract is never changed");
assert.equal(stored.payload.status, "REVIEW_REQUIRED", "an approval with reserve does not approve the CTE in the archive");
await assert.rejects(() => approveCteFindingWithReserve({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, findingKey, motivation, repository: ingestions }), /CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN/, "no second approval of the same point");

const afterApproval = await validateCteIngestion({ tenantId, ingestionId: payload.ingestionId, trigger: "RESERVED_APPROVAL", actor: "user_admin", repository: ingestions, validations });
assert.equal(afterApproval.result.status, "APPROVATA_CON_RISERVA");
assert.equal(afterApproval.result.outcome, "VALIDATA");
assert.equal(afterApproval.validation.trigger, "RESERVED_APPROVAL");
assert.equal(CTE_VALIDATION_STATUS_LABEL.APPROVATA_CON_RISERVA, "Approvata con riserva dall'amministratore");
const reservedFinding = afterApproval.result.findings.find((finding) => finding.key === findingKey);
assert.equal(reservedFinding.state, "APPROVATO_CON_RISERVA");
assert.equal(reservedFinding.kind, "AMBIGUITA", "the regulatory reading itself is unchanged");
assert.match(reservedFinding.resolutionNote, /non è una verifica automatica/);
assert.equal(reservedFinding.reservedApproval.approvalId, approval.approvalId);
assert.match(afterApproval.result.reason, /riserva/i);
// Auto-approval stays reserved to «Verificata automaticamente».
assert.equal(await autoApproveVerifiedCte({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, repositories: { cteArchives: ingestions }, result: afterApproval.result }), false);
// The archive approval («Approva CTE») is now possible, after the indispensable checks of the gate.
const gateAfter = cteApprovalGate({ ...(await ingestions.get(tenantId, payload.ingestionId)).payload, tenantId });
assert.equal(gateAfter.approvalReady, true, gateAfter.blockers.map((item) => item.label).join());

// Punto 5: a new version of the documents or of the reading requires a new evaluation.
{
  const current = await ingestions.get(tenantId, payload.ingestionId);
  const withScheda = { ...current.payload, sourceDocuments: [...current.payload.sourceDocuments, doc(["SCHEDA SINTETICA. Oneri di recesso anticipato di € 69,00."], "scheda.pdf", "SCHEDA_SINTETICA")] };
  const newDocs = cteApprovalGate({ ...withScheda, tenantId }).regulatoryCheck;
  assert.notEqual(newDocs.documentVersion, documentVersion);
  assert.ok(newDocs.openFindings.some((finding) => finding.code === "EXIT_FEE_NOT_ALLOWED" && finding.state === "APERTO"), "a new document version reopens the point");
  assert.equal(newDocs.outcome, "DA_CHIARIRE");
  const reread = { ...current.payload, reviewedCandidate: { ...candidate, pricing: { ...candidate.pricing, spread: { ...candidate.pricing.spread, amount: 0.013 } } } };
  const newReading = cteApprovalGate({ ...reread, tenantId }).regulatoryCheck;
  assert.notEqual(newReading.documentVersion, documentVersion);
  assert.ok(newReading.openFindings.some((finding) => finding.code === "EXIT_FEE_NOT_ALLOWED"), "a new reading of the CTE reopens the point");
  // A different anomaly under the same key (changed clause) is not covered by the approval of the old one.
  const changed = [...current.payload.sourceDocuments]; changed[0] = doc([...casaPages.slice(0, 4), `${CASA_FEE.replace("69,00", "89,00")}\n${fields.map((item) => item.sourceText).join("\n")}`], "casa.pdf");
  const otherFee = cteApprovalGate({ ...current.payload, sourceDocuments: changed, tenantId }).regulatoryCheck;
  assert.equal(otherFee.outcome, "DA_CHIARIRE");
}

// Punto 5: revocation. Only the company's administrator; mandatory motivation; the point reopens; an active CTE is suspended.
{
  await assert.rejects(() => revokeCteReservedApproval({ principal: principal("ANALYST"), ingestionId: payload.ingestionId, approvalId: approval.approvalId, motivation, repository: ingestions }), /CTE_RESERVED_APPROVAL_FORBIDDEN/);
  await assert.rejects(() => revokeCteReservedApproval({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, approvalId: approval.approvalId, motivation: "", repository: ingestions }), /CTE_RESERVED_APPROVAL_MOTIVATION_INVALID/);
  await assert.rejects(() => revokeCteReservedApproval({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, approvalId: "cte-reserved-approval-unknown", motivation, repository: ingestions }), /CTE_RESERVED_APPROVAL_NOT_FOUND/);
  // Simulate an approved, active CTE: the revocation must take it out of new simulations.
  const current = await ingestions.get(tenantId, payload.ingestionId);
  await ingestions.put({ tenantId, recordId: payload.ingestionId, expectedVersion: current.version, payload: { ...current.payload, approvedArchiveId: "archive-reserve" }, now: "2026-12-23T10:00:00.000Z" });
  let blocked = null;
  const archive = { commercialStatus: "ACTIVE", archiveId: "archive-reserve", tenantId, cteId: "archive-reserve", currentApprovedVersionId: "archive-reserve-v1", currentWorkingVersionId: "archive-reserve-v1", versions: [{ versionId: "archive-reserve-v1", versionNumber: 1, supersedesVersionId: null, status: "APPROVED", contract: { ...candidate, approval: { ...candidate.approval, status: "APPROVED" } }, createdAt: "2026-12-23T10:00:00.000Z" }], approvals: [], history: [], createdAt: "2026-12-23T10:00:00.000Z", updatedAt: "2026-12-23T10:00:00.000Z" };
  const archiveRepository = { async get() { return clone(archive); }, async list() { return [clone(archive)]; }, async save(next) { blocked = next; archive.commercialStatus = next.commercialStatus; archive.history = next.history; return next; } };
  const versionBefore = (await ingestions.get(tenantId, payload.ingestionId)).version;
  await assert.rejects(() => revokeCteReservedApproval({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, approvalId: approval.approvalId, motivation: "Il venditore ha confermato una penale diversa.", repository: ingestions, beforeWrite: async () => { throw new Error("AUDIT_REDACTION_REQUIRED"); } }), /AUDIT_REDACTION_REQUIRED/);
  assert.equal((await ingestions.get(tenantId, payload.ingestionId)).version, versionBefore, "an unaudited revocation is not stored");
  const audited = [];
  const { revocation } = await revokeCteReservedApproval({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, approvalId: approval.approvalId, motivation: "Il venditore ha confermato una penale diversa.", repository: ingestions, beforeWrite: async (event) => { audited.push(event.approvalId); } });
  assert.deepEqual(audited, [revocation.approvalId]);
  assert.equal(revocation.action, "REVOKE");
  assert.equal(revocation.revokes, approval.approvalId);
  assert.equal(revocation.actorId, "user_admin");
  const events = (await ingestions.get(tenantId, payload.ingestionId)).payload.reservedApprovals;
  assert.equal(events.length, 2, "append-only: the approval stays in the history");
  assert.deepEqual(activeReservedApprovals(events), []);
  const afterRevoke = await validateCteIngestion({ tenantId, ingestionId: payload.ingestionId, trigger: "RESERVED_APPROVAL_REVOKED", actor: "user_admin", repository: ingestions, validations, archiveRepository });
  assert.equal(afterRevoke.result.status, "DA_CHIARIRE");
  assert.equal(afterRevoke.result.outcome, "DA_CHIARIRE");
  assert.equal(afterRevoke.suspended, true, "an active CTE is suspended for new simulations");
  assert.ok(blocked && blocked.commercialStatus === "BLOCKED");
  await assert.rejects(() => revokeCteReservedApproval({ principal: principal("ADMIN"), ingestionId: payload.ingestionId, approvalId: approval.approvalId, motivation, repository: ingestions }), /CTE_RESERVED_APPROVAL_NOT_FOUND/, "an approval is revoked once");
}

// Punto 9: approved with reserve, the CTE still meets the indispensable economic checks before any simulation.
{
  // A gate blocker (here a missing price spread) is never covered by a reserved approval.
  const noSpread = { ...candidate, pricing: { ...candidate.pricing, spread: undefined } };
  const blockedGate = cteApprovalGate({ ...(await ingestions.get(tenantId, payload.ingestionId)).payload, reviewedCandidate: noSpread, candidate: noSpread, tenantId });
  assert.equal(blockedGate.approvalReady, false);
  // The engine uses a CTE only with the latest validation VALIDATA for the approved version, and re-checks the official data.
  const engine = await readFile(new URL("../app/lib/calculation/bill-driven.ts", import.meta.url), "utf8");
  assert.match(engine, /validation\.result\.outcome === "VALIDATA" && validation\.archiveVersionId/);
  const approvalService = await readFile(new URL("../app/lib/cte/approval-service.ts", import.meta.url), "utf8");
  assert.match(approvalService, /input\.result\.status !== "VERIFICATA"/, "auto-approval only for automatic verification");
}

// Routes: server-side permission check with a DENIED audit, ALLOWED audit with the required metadata, new validation.
{
  const source = async (name) => readFile(new URL(name, import.meta.url), "utf8");
  const approve = await source("../app/api/cte/ingestion/[id]/reserved-approvals/route.ts");
  const revoke = await source("../app/api/cte/ingestion/[id]/reserved-approvals/revoke/route.ts");
  for (const route of [approve, revoke]) {
    // Tony 23/12/2026 12:49Z (audit accessi negati): the role check (canApproveWithReserve) and the DENIED audit moved to the
    // shared server check, which records the reason (ruolo, azienda, permesso, risorsa); tests/cte-approval-history.smoke.mjs.
    assert.match(route, /authorizeCteApproval\(\{ principal, operation: "(APPROVA_CON_RISERVA|REVOCA_RISERVA)"/);
    assert.match(route, /validateCteIngestion\(/);
  }
  for (const key of ["approvalId", "findingKey", "findingCode", "versioneCte", "motivation", "approvedAt"]) assert.match(approve, new RegExp(`${key}:`), key);
  // Found in the local browser run: the audit refuses metadata keys naming «document» (AUDIT_REDACTION_REQUIRED). Every key the
  // two routes send must pass the audit's own filter, and the audit must come before the event is stored.
  const audit = await source("../app/lib/persistence/audit.ts");
  const unsafeKey = new RegExp(audit.match(/const unsafeKey = \/(.+)\/i;/)[1], "i");
  for (const route of [approve, revoke]) for (const block of route.matchAll(/metadata: \{([^}]*)\}/g)) for (const key of block[1].matchAll(/(\w+):/g)) assert.ok(!unsafeKey.test(key[1]), `audit key ${key[1]}`);
  for (const route of [approve, revoke]) assert.match(route, /beforeWrite: async/);
  assert.match(approve, /action: "CTE_RESERVED_APPROVAL"/);
  assert.match(revoke, /action: "CTE_RESERVED_APPROVAL_REVOKED"/);
  const panel = await source("../app/components/CteIngestionPanel.tsx");
  assert.match(panel, /canApproveWithReserve && finding\.reservedApproval\?\.eligible/, "the button only for the administrator and eligible points");
  for (const text of ["Clausola originale", "Anomalia:", "Conseguenze:", "Motivazione (obbligatoria"]) assert.ok(panel.includes(text), text);
  assert.ok(!panel.includes("<textarea"), "single-line input, as the other CTE fields");
}

console.log("cte-approvazione-con-riserva: ok");
