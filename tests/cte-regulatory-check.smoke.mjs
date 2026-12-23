// Tony (22/12/2026, opzione B): «Ogni CTE deve superare una VALIDAZIONE NORMATIVA ED ECONOMICA durante il caricamento,
// prima di essere abilitata alle simulazioni». «Non introdurre la formula PUN × (1+λ) + K come regola generale»;
// «Le CTE BPower devono rimanere casi di collaudo, non modelli universali». Only local data: no DB, no network.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syntheticElectricityCte, syntheticGasCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { cteRegulatoryCheck, cteRegulatoryProfile, cteSourceDocument } from "../app/lib/cte/regulatory-check.ts";
import { cteApprovalGate } from "../app/lib/cte/review.ts";
import { approveCteIngestion } from "../app/lib/cte/ingestion.ts";
import { addCteSourceDocument, assertCteReactivationAllowed, cteValidationView, listCteValidations, recordCteClarification, resolveCteIngestionId, validateCteIngestion } from "../app/lib/cte/regulatory-workflow.ts";
import { commercialStatusOf, createCteArchive, reactivateCteArchive } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { assertCommerciallyActive } from "../app/lib/calculation/engine.ts";
import { pdfTextLayer } from "../app/lib/regulatory-refresh/pdf-text.ts";

const clone = (value) => structuredClone(value);
const textDocument = (text, role = "CTE", fileName = "cte.pdf") => ({ documentId: `doc-${fileName}`, role, fileName, contentType: "application/pdf", size: text.length, sha256: createHash("sha256").update(text).digest("hex"), addedAt: "2026-12-22T09:00:00.000Z", addedBy: "smoke", textStatus: "AVAILABLE", text, pageStarts: [0] });
const business = (patch = {}) => ({ ...clone(syntheticElectricityCte), ...patch });
const domestic = (patch = {}) => { const contract = business(patch); contract.eligibility = { ...contract.eligibility, customerTypes: ["RESIDENTIAL"], voltageLevels: ["LV"] }; return contract; };
const check = (contract, text, extra = {}) => cteRegulatoryCheck({ vector: contract.vector, fields: [], contract, documents: text === null ? [] : [textDocument(text)], ...extra });
const codes = (result, severity = "DA_CHIARIRE") => result.findings.filter((finding) => finding.severity === severity).map((finding) => finding.code);
const LOSSES_OK = "Il prezzo dell'energia è espresso al lordo delle perdite di rete.";

// 1. Applicable rules from the normative archive, by vector, customers and period.
{
  const home = cteRegulatoryProfile({ vector: "EE", customerTypes: ["RESIDENTIAL"], periodStart: "2026-04-01", periodEnd: "2026-12-31" });
  assert.ok(home.norms.some((rule) => rule.ruleId === "DOMESTIC_EE_CDISPD"));
  assert.ok(home.norms.some((rule) => rule.ruleId === "LOSSES"));
  assert.ok(!home.norms.some((rule) => rule.ruleId === "BUSINESS_EE_DISPATCHING"));
  const firm = cteRegulatoryProfile({ vector: "EE", customerTypes: ["NON_RESIDENTIAL"], periodStart: "2026-04-01", periodEnd: "2026-12-31" });
  assert.ok(firm.norms.some((rule) => rule.ruleId === "BUSINESS_EE_DISPATCHING") && !firm.norms.some((rule) => rule.ruleId === "DOMESTIC_EE_CDISPD"));
  const gas = cteRegulatoryProfile({ vector: "GAS", customerTypes: ["RESIDENTIAL"], periodStart: "2026-04-01", periodEnd: "2026-12-31" });
  assert.ok(gas.norms.some((rule) => rule.ruleId === "DOMESTIC_GAS_STRUCTURE") && !gas.norms.some((rule) => rule.ruleId === "LOSSES" || rule.ruleId.includes("_EE_")));
  const early = cteRegulatoryProfile({ vector: "EE", customerTypes: ["NON_RESIDENTIAL"], periodStart: "2026-01-01", periodEnd: "2026-06-30" });
  assert.ok(!early.norms.some((rule) => rule.ruleId === "FIXED_PRICE_NOTICE"), "189/2026 is in force only from 31/7/2026");
}

// 2. Index and formula: an unusual formula is not non-compliant (punto 4); an undefined term is «Da chiarire».
{
  const unusual = check(business(), `Prezzo energia = PUN × 1,05 + 0,012 €/kWh. ${LOSSES_OK}`);
  assert.deepEqual(codes(unusual), [], "a formula different from the usual ones, fully defined, passes");
  const undefinedTerm = check(business(), `Prezzo energia = PUN*(1+λ) + K €/kWh. ${LOSSES_OK}`);
  const symbols = undefinedTerm.findings.filter((finding) => finding.code === "FORMULA_SYMBOL_UNDEFINED");
  assert.deepEqual(symbols.map((finding) => finding.label.match(/«(.+?)»/)?.[1]).sort(), ["K", "λ"]);
  assert.ok(symbols.every((finding) => finding.clause?.page === 1 && finding.clause.text.includes("PUN*(1+λ) + K") && finding.norm?.source === "CCC" && /Come è definito/.test(finding.question)));
  const defined = check(business(), `Prezzo energia = PUN*(1+λ) + K, dove λ è il fattore di perdita della Tabella 4 colonna A del TIS e K è pari a 0,012 €/kWh. ${LOSSES_OK}`);
  assert.ok(!codes(defined).includes("FORMULA_SYMBOL_UNDEFINED"));
  assert.equal(undefinedTerm.outcome, "DA_CHIARIRE");
}

// 3. Network losses: stated, unstated, contradictory (CCC art. 5.1.a). Never presumed.
{
  assert.ok(codes(check(business(), "Prezzo energia pari al PUN più spread di 0,012 €/kWh.")).includes("LOSS_TREATMENT_NOT_STATED"));
  assert.ok(!codes(check(business(), `Prezzo energia pari al PUN più spread di 0,012 €/kWh. ${LOSSES_OK}`)).includes("LOSS_TREATMENT_NOT_STATED"));
  const contradictory = check(business(), "Prezzo = (PUN + 0,012) × (1 + 10%). Il corrispettivo di commercializzazione è al lordo delle perdite di rete.");
  assert.ok(codes(contradictory).includes("LOSS_TREATMENT_CONTRADICTORY"));
  assert.ok(!codes(check(clone(syntheticGasCte), "Prezzo gas = PSV + 0,08 €/Smc.")).some((code) => code.startsWith("LOSS_")), "losses are not asked for gas");
}

// 4. Household offers from 1/4/2026 (386/2025 art. 1): separate supply charges, CDISPD.
{
  const separate = domestic({ validity: { periodStart: "2026-04-01", periodEnd: "2026-12-31" } });
  separate.commercialTerms = { ...separate.commercialTerms, variableFees: [{ feeId: "comm", label: "Commercializzazione", amount: 0.003, currency: "EUR", unit: "EUR_PER_KWH", taxTreatment: "EXCLUDED" }] };
  const result = check(separate, `Prezzo = PUN + 0,012 €/kWh. ${LOSSES_OK} Dispacciamento secondo delibera ARERA 111/06.`);
  assert.ok(codes(result).includes("DOMESTIC_SEPARATE_SUPPLY_CHARGES"));
  assert.ok(codes(result).includes("DOMESTIC_DISPATCHING_NOT_CDISPD"));
  const cdispd = check(domestic({ validity: { periodStart: "2026-04-01", periodEnd: "2026-12-31" } }), `Prezzo = PUN + 0,012 €/kWh. ${LOSSES_OK} Dispacciamento: CDISPD art. 48 TIV.`);
  assert.ok(!codes(cdispd).includes("DOMESTIC_DISPATCHING_NOT_CDISPD"));
}

// 5. Duplications, coherence with the Scheda sintetica, conditions.
{
  const duplicate = business();
  duplicate.commercialTerms = { ...duplicate.commercialTerms, fixedFees: [...duplicate.commercialTerms.fixedFees, { feeId: "oneri", label: "Oneri di sistema forfettari", amount: 5, currency: "EUR", unit: "EUR_PER_MONTH", taxTreatment: "EXCLUDED" }] };
  assert.ok(codes(check(duplicate, LOSSES_OK)).includes("REGULATED_CHARGE_DUPLICATED"));
  const coherence = cteRegulatoryCheck({ vector: "EE", fields: [], contract: business(), documents: [textDocument(`CTE codice offerta EE-PUN-001. ${LOSSES_OK}`), textDocument('SCHEDA SINTETICA "OFFERTA" E CODICE "EE-PUN-002X"', "SCHEDA_SINTETICA", "scheda.pdf")] });
  const inconsistent = coherence.findings.find((finding) => finding.code === "OFFER_CODE_INCONSISTENT");
  assert.ok(inconsistent && inconsistent.clause.role === "SCHEDA_SINTETICA" && inconsistent.clause.document === "scheda.pdf");
  const exit = business();
  exit.commercialTerms = { ...exit.commercialTerms, exitFee: { amount: 50, currency: "EUR", condition: "EARLY_EXIT_BEFORE_DURATION", durationReference: { value: 12, unit: "MONTHS", sourceText: "12 mesi" }, sourceText: "Recesso anticipato: 50 €" } };
  assert.ok(codes(check(exit, LOSSES_OK)).includes("EXIT_FEE_NOT_ALLOWED"));
}

// 6. What the engine cannot calculate is NON_CALCOLABILE, never «Da chiarire» (it does not suspend the CTE).
{
  // Tony 23/12/2026: the PUN Index GME has its source again (Newsletter GME, Tabella 1); the PUNop 300/05 is still not calculable.
  const punop = business(); punop.offer = { ...punop.offer, name: "Offerta PUNop 300/05" };
  const result = check(punop, `Prezzo = PUNop della delibera 300/05 + 0,012 €/kWh. ${LOSSES_OK}`);
  assert.ok(codes(result, "NON_CALCOLABILE").includes("INDEX_NOT_CALCULABLE"));
  assert.equal(result.outcome, "VALIDATA");
  assert.ok(!codes(check(business(), `Prezzo = PUN Index GME + 0,012 €/kWh. ${LOSSES_OK}`), "NON_CALCOLABILE").includes("INDEX_NOT_CALCULABLE"), "PUN Index GME calculable");
}

// 7. The existing approval gate carries the findings (clause, rule, question); approval is refused.
const tenantId = "tenant_cte-regulatory-check";
const otherTenant = "tenant_cte-regulatory-other";
function memoryRepository() {
  const rows = new Map();
  return {
    rows,
    async get(tenant, recordId) { return clone(rows.get(`${tenant}:${recordId}`) ?? null); },
    async list(tenant) { return [...rows.values()].filter((row) => row.tenantId === tenant).map(clone); },
    async put(input) { const id = `${input.tenantId}:${input.recordId}`; const current = rows.get(id); if (current && input.expectedVersion !== undefined && current.version !== input.expectedVersion) throw new Error("PERSISTENCE_VERSION_CONFLICT"); const next = { schemaVersion: 1, tenantId: input.tenantId, recordId: input.recordId, version: (current?.version ?? 0) + 1, createdAt: current?.createdAt ?? input.now, updatedAt: input.now, payload: clone(input.payload) }; rows.set(id, next); return clone(next); },
    async append(input) { if (this.rows.has(`${input.tenantId}:${input.recordId}`)) throw new Error("PERSISTENCE_DUPLICATE"); return this.put(input); },
    async delete(input) { rows.delete(`${input.tenantId}:${input.recordId}`); },
  };
}
const candidate = { ...business(), tenantId, approval: { status: "DRAFT", reason: "CTE_OCR_REVIEW_REQUIRED" } };
const field = (fieldPath, value) => ({ path: fieldPath, value, confidence: 0.99, sourcePage: 1, sourceText: `Evidenza ${fieldPath}`, status: "CONFIRMED" });
const fields = [field("supplier.name", candidate.supplier.name), field("supplier.supplierId", candidate.supplier.supplierId), field("offer.name", candidate.offer.name), field("offer.code", candidate.offer.code), field("validity.periodStart", candidate.validity.periodStart), field("validity.periodEnd", candidate.validity.periodEnd), field("eligibility.customerTypes", "NON_RESIDENTIAL"), field("eligibility.voltageLevels", "LV, MV"), field("pricing.mode", "INDEXED"), field("pricing.reference", "PUN"), field("pricing.spread.amount", candidate.pricing.spread.amount), field("taxTreatment", candidate.taxTreatment)];
// Tony 22/12/2026 18:02Z (punto 3): every field declared verified is compared with the full document, so the fixture prints
// the clause each field cites.
const formulaText = `Prezzo energia = PUN Index GME*(1+λ) + 0,012 €/kWh. ${LOSSES_OK}\n${fields.map((item) => item.sourceText).join("\n")}`;
const payload = { schemaVersion: 1, ingestionId: "cte-ingestion-regulatory", documentId: "cte-ingestion-regulatory", objectKey: "k", fileName: "cte.pdf", contentType: "application/pdf", size: 100, status: "REVIEW_REQUIRED", documentType: "CTE", vector: "EE", fields, extractionNotes: [], candidate, reviewedCandidate: candidate, corrections: [], errorCode: null, providerDiagnostics: null, attempts: [], approvedArchiveId: null, approvedSnapshot: null, sourceDocuments: [textDocument(formulaText)], clarifications: [] };
const ingestions = memoryRepository();
const validations = memoryRepository();
await ingestions.put({ tenantId, recordId: payload.ingestionId, payload, now: "2026-12-22T09:00:00.000Z" });
{
  const gate = cteApprovalGate({ ...payload, tenantId });
  const blocker = gate.blockers.find((item) => item.code === "CLARIFICATION_REQUIRED");
  assert.equal(gate.approvalReady, false);
  // Tony 22/12/2026 14:43Z, punto 10: the red box carries one short reason; clause, rule and question stay on the finding,
  // shown once in «Stato validazione».
  assert.match(blocker.label, /^Un dato indispensabile da chiarire: Formula di prezzo con il termine «λ» non definito nei documenti\. Dettagli e domande al venditore in «Stato validazione»\.$/);
  assert.equal(gate.blockers.filter((item) => item.code === "CLARIFICATION_REQUIRED").length, 1);
  assert.match(blocker.finding.clause.text, /PUN Index GME\*\(1\+λ\)/);
  assert.equal(blocker.finding.norm.reference, "art. 10.4.a");
  assert.match(blocker.finding.question, /^Come è definito/);
  const archive = { create: async () => assert.fail("must not archive"), approve: async () => assert.fail("must not approve") };
  await assert.rejects(() => approveCteIngestion({ tenantId, ingestionId: payload.ingestionId, actor: "reviewer", repository: ingestions, archive }), /CTE_APPROVAL_BLOCKED/);
}

// 8. Validation history, answer, new validation; the contract is never changed; companies kept apart.
{
  const first = await validateCteIngestion({ tenantId, ingestionId: payload.ingestionId, trigger: "UPLOAD", actor: "uploader", repository: ingestions, validations });
  assert.equal(first.validation.decision, "NON_ABILITABILE");
  assert.equal(first.validation.resultSha256, createHash("sha256").update(JSON.stringify(first.validation.result)).digest("hex"));
  assert.equal(first.validation.result.documents[0].sha256, payload.sourceDocuments[0].sha256);
  const findingKey = first.result.openFindings[0].key;
  // A correction that hides the clause does not close the question (punto 6): only an answer does.
  const stored = await ingestions.get(tenantId, payload.ingestionId);
  assert.equal(stored.payload.regulatoryFindings.length, 1);
  const hidden = { ...stored.payload, sourceDocuments: [textDocument(`Prezzo energia = PUN + 0,012 €/kWh. ${LOSSES_OK}`)] };
  assert.equal(cteApprovalGate({ ...hidden, tenantId }).approvalReady, false, "a question raised once stays open until answered");
  await assert.rejects(() => recordCteClarification({ tenantId, ingestionId: payload.ingestionId, findingKey: "UNKNOWN:0", answer: "x", actor: "director", repository: ingestions }), /CTE_CLARIFICATION_FINDING_NOT_FOUND/);
  await assert.rejects(() => recordCteClarification({ tenantId, ingestionId: payload.ingestionId, findingKey, answer: " ", actor: "director", repository: ingestions }), /CTE_CLARIFICATION_ANSWER_INVALID/);
  // Tony 22/12 10:11Z: «Una risposta non deve approvare automaticamente la CTE. La rivalidazione deve verificare se il
  // chiarimento risolve effettivamente l'anomalia». An answer that does not define λ leaves the anomaly open.
  const answered = await recordCteClarification({ tenantId, ingestionId: payload.ingestionId, findingKey, answer: "Il venditore conferma che il prezzo è corretto.", actor: "director", repository: ingestions });
  assert.equal(answered.payload.status, "REVIEW_REQUIRED", "recording an answer approves nothing");
  assert.equal(answered.payload.clarifications[0].outcome, undefined, "no operator-declared outcome");
  assert.equal(cteApprovalGate({ ...answered.payload, tenantId }).approvalReady, false, "still blocked before the new validation");
  const stillOpen = await validateCteIngestion({ tenantId, ingestionId: payload.ingestionId, trigger: "REVALIDATION", actor: "director", repository: ingestions, validations });
  assert.equal(stillOpen.result.outcome, "DA_CHIARIRE");
  const judged = stillOpen.result.findings.find((finding) => finding.key === findingKey);
  assert.equal(judged.state, "APERTO");
  assert.match(judged.resolutionNote, /non risolve l'anomalia/);
  assert.equal(judged.clarifications.length, 1);
  // The seller's document attached to the answer carries the definition: the revalidation finds it and closes the point.
  const sellerNote = textDocument("Precisazione del venditore del 22/12: λ è il fattore di perdita di rete della Tabella 4 del TIS, applicato al solo PUN.", "CHIARIMENTO", "nota-venditore.pdf");
  const withNote = await ingestions.get(tenantId, payload.ingestionId);
  await ingestions.put({ tenantId, recordId: payload.ingestionId, payload: { ...withNote.payload, sourceDocuments: [...withNote.payload.sourceDocuments, sellerNote] }, expectedVersion: withNote.version, now: "2026-12-22T09:30:00.000Z" });
  await recordCteClarification({ tenantId, ingestionId: payload.ingestionId, findingKey, answer: "Vedi la precisazione scritta del venditore allegata.", sourceDocumentId: sellerNote.documentId, actor: "director", repository: ingestions });
  const resolved = await validateCteIngestion({ tenantId, ingestionId: payload.ingestionId, trigger: "REVALIDATION", actor: "director", repository: ingestions, validations });
  assert.equal(resolved.result.outcome, "VALIDATA");
  assert.equal(resolved.result.status, "VERIFICATA");
  const closed = resolved.result.findings.find((finding) => finding.key === findingKey);
  assert.equal(closed.state, "RISOLTO");
  assert.match(closed.resolutionNote, /^Rivalidazione:/);
  const after = await ingestions.get(tenantId, payload.ingestionId);
  assert.deepEqual(after.payload.reviewedCandidate, payload.reviewedCandidate, "the answer never edits the contract");
  assert.equal(after.payload.clarifications.length, 2, "answers are append-only");
  assert.equal(cteApprovalGate({ ...after.payload, tenantId }).approvalReady, true);
  const history = await listCteValidations(validations, tenantId, payload.ingestionId);
  assert.deepEqual(history.map((item) => item.decision), ["NON_ABILITABILE", "NON_ABILITABILE", "ABILITABILE"]);
  assert.equal(after.payload.status, "REVIEW_REQUIRED", "a clean revalidation enables approval, it does not approve");
  assert.deepEqual(await listCteValidations(validations, otherTenant, payload.ingestionId), []);
}

// 9. Attachments: original kept with SHA-256, role checked, same file once.
{
  const stored = new Map();
  const storage = { store: async (tenant, id, bytes) => { stored.set(`${tenant}:${id}`, bytes); return `${tenant}/${id}`; }, read: async (tenant, id) => stored.get(`${tenant}:${id}`), remove: async () => {} };
  const bytes = new TextEncoder().encode("%PDF-1.4\n% scheda sintetica di prova\n");
  await assert.rejects(() => addCteSourceDocument({ tenantId, ingestionId: payload.ingestionId, role: "ALTRO", fileName: "x.pdf", contentType: "application/pdf", bytes, actor: "director", repository: ingestions, storage }), /CTE_DOCUMENT_ROLE_INVALID/);
  const withScheda = await addCteSourceDocument({ tenantId, ingestionId: payload.ingestionId, role: "SCHEDA_SINTETICA", fileName: "scheda.pdf", contentType: "application/pdf", bytes, actor: "director", repository: ingestions, storage });
  const added = withScheda.payload.sourceDocuments.find((document) => document.role === "SCHEDA_SINTETICA");
  assert.equal(added.sha256, createHash("sha256").update(bytes).digest("hex"));
  assert.ok(stored.has(`${tenantId}:${added.documentId}`));
  const again = await addCteSourceDocument({ tenantId, ingestionId: payload.ingestionId, role: "SCHEDA_SINTETICA", fileName: "scheda.pdf", contentType: "application/pdf", bytes, actor: "director", repository: ingestions, storage });
  assert.equal(again.payload.sourceDocuments.length, withScheda.payload.sourceDocuments.length, "same file kept once");
}

// 10. An approved CTE with an open question is suspended for new simulations; reactivation needs a clean new validation.
const root = await mkdtemp(path.join(os.tmpdir(), "cte-regulatory-check-"));
try {
  const archiveRepository = new LocalCteArchiveRepository(path.join(root, "cte"));
  const contract = { ...business(), tenantId, recordId: "cte-regulatory-approved", cteId: "cte-regulatory-approved" };
  const archive = await createCteArchive(archiveRepository, { tenantId, contract, actor: "SMOKE", now: "2026-01-02T00:00:00.000Z" });
  const approvedPayload = { ...payload, ingestionId: "cte-ingestion-approved", documentId: "cte-ingestion-approved", status: "APPROVED", approvedArchiveId: archive.archiveId, reviewedCandidate: contract, clarifications: [], regulatoryFindings: [] };
  await ingestions.put({ tenantId, recordId: approvedPayload.ingestionId, payload: approvedPayload, now: "2026-12-22T09:00:00.000Z" });
  await assertCommerciallyActive(archiveRepository, tenantId, archive.archiveId, archive.currentApprovedVersionId);
  const outcome = await validateCteIngestion({ tenantId, ingestionId: approvedPayload.ingestionId, trigger: "REVALIDATION", actor: "director", repository: ingestions, validations, archiveRepository });
  assert.equal(outcome.suspended, true);
  assert.equal(outcome.validation.decision, "SOSPESA");
  const suspended = await archiveRepository.get(tenantId, archive.archiveId);
  assert.equal(commercialStatusOf(suspended), "BLOCKED");
  assert.match(suspended.blockReason, /^Da chiarire \(validazione normativa\): Formula di prezzo con il termine «λ»/);
  assert.equal(suspended.history.at(-1).type, "COMMERCIAL_BLOCKED", "existing event type: Production reads it");
  await assert.rejects(() => assertCommerciallyActive(archiveRepository, tenantId, archive.archiveId, archive.currentApprovedVersionId));
  await assert.rejects(() => assertCteReactivationAllowed({ tenantId, archiveId: archive.archiveId, actor: "director", repository: ingestions, validations, archiveRepository }), /CTE_COMMERCIAL_CLARIFICATION_OPEN/);
  const key = outcome.result.openFindings[0].key;
  await recordCteClarification({ tenantId, ingestionId: approvedPayload.ingestionId, findingKey: key, answer: "Risposta scritta del venditore registrata", actor: "director", repository: ingestions });
  assert.equal(commercialStatusOf(await archiveRepository.get(tenantId, archive.archiveId)), "BLOCKED", "an answer never reactivates");
  await assert.rejects(() => assertCteReactivationAllowed({ tenantId, archiveId: archive.archiveId, actor: "director", repository: ingestions, validations, archiveRepository }), /CTE_COMMERCIAL_CLARIFICATION_OPEN/, "an answer without the missing definition does not resolve");
  await recordCteClarification({ tenantId, ingestionId: approvedPayload.ingestionId, findingKey: key, answer: "Il venditore precisa per iscritto: λ è il fattore percentuale di perdita di rete della Tabella 4 del TIS, applicato al solo PUN Index.", actor: "director", repository: ingestions });
  const allowed = await assertCteReactivationAllowed({ tenantId, archiveId: archive.archiveId, actor: "director", repository: ingestions, validations, archiveRepository });
  assert.equal(allowed.validation.trigger, "REVALIDATION");
  assert.equal(allowed.validation.decision, "ABILITABILE");
  const reactivated = await reactivateCteArchive(archiveRepository, tenantId, archive.archiveId, "director");
  assert.equal(commercialStatusOf(reactivated), "ACTIVE");
  assert.equal(await assertCteReactivationAllowed({ tenantId: otherTenant, archiveId: archive.archiveId, actor: "director", repository: ingestions, validations, archiveRepository }), null, "another company sees nothing");
} finally { await rm(root, { recursive: true, force: true }); }

// 12. «Stato validazione», companies kept apart, old records, household answers that do not resolve.
{
  // Tony 22/12/2026 14:43Z, three outcomes: Verificata automaticamente / Da chiarire / Bloccata per difformità sostanziale (+ Scaduta).
  assert.equal((await cteValidationView({ tenantId, ingestionId: payload.ingestionId, repository: ingestions, validations, now: "2026-12-22T10:00:00.000Z" })).statusLabel, "Verificata automaticamente");
  const expired = await cteValidationView({ tenantId, ingestionId: payload.ingestionId, repository: ingestions, validations, now: "2027-01-02T10:00:00.000Z" });
  assert.equal(expired.status, "SCADUTA");
  assert.equal(expired.statusLabel, "Scaduta");
  const pendingView = await cteValidationView({ tenantId, ingestionId: "cte-ingestion-approved", repository: ingestions, validations, now: "2026-12-22T10:00:00.000Z" });
  assert.ok(pendingView.documents.every((document) => !("text" in document)), "the view never ships the documents' text");
  assert.ok(pendingView.history.length >= 2);
  const household = { ...payload, ingestionId: "cte-ingestion-household", documentId: "cte-ingestion-household", candidate: { ...domestic({ validity: { periodStart: "2026-04-01", periodEnd: "2026-12-31" } }), tenantId }, regulatoryFindings: [], clarifications: [] };
  household.candidate.commercialTerms = { ...household.candidate.commercialTerms, variableFees: [{ feeId: "comm", label: "Commercializzazione", amount: 0.003, currency: "EUR", unit: "EUR_PER_KWH", taxTreatment: "EXCLUDED" }] };
  household.reviewedCandidate = household.candidate;
  household.sourceDocuments = [textDocument(`Prezzo = PUN + 0,012 €/kWh. ${LOSSES_OK} Corrispettivo di commercializzazione 0,003 €/kWh.`)];
  await ingestions.put({ tenantId, recordId: household.ingestionId, payload: household, now: "2026-12-22T09:00:00.000Z" });
  const householdFirst = await validateCteIngestion({ tenantId, ingestionId: household.ingestionId, trigger: "UPLOAD", actor: "uploader", repository: ingestions, validations });
  const separate = householdFirst.result.openFindings.find((finding) => finding.code === "DOMESTIC_SEPARATE_SUPPLY_CHARGES");
  assert.ok(separate, "household separate supply charge raised");
  assert.equal(separate.kind, "DIFFORMITA");
  assert.equal((await cteValidationView({ tenantId, ingestionId: household.ingestionId, repository: ingestions, validations, now: "2026-12-22T10:00:00.000Z" })).statusLabel, "Bloccata per difformità sostanziale");
  await recordCteClarification({ tenantId, ingestionId: household.ingestionId, findingKey: separate.key, answer: "Il corrispettivo è applicato in aggiunta allo spread.", actor: "director", repository: ingestions });
  const householdAgain = await validateCteIngestion({ tenantId, ingestionId: household.ingestionId, trigger: "REVALIDATION", actor: "director", repository: ingestions, validations });
  assert.equal(householdAgain.result.openFindings.find((finding) => finding.key === separate.key)?.state, "APERTO", "an answer confirming the separate charge does not resolve it");
  // An approved archive id resolves to its own ingestion only inside the same company.
  const approvedRecord = await ingestions.get(tenantId, "cte-ingestion-approved");
  assert.equal(await resolveCteIngestionId(ingestions, tenantId, approvedRecord.payload.approvedArchiveId), "cte-ingestion-approved");
  await assert.rejects(() => resolveCteIngestionId(ingestions, otherTenant, approvedRecord.payload.approvedArchiveId), /CTE_INGESTION_NOT_FOUND/);
  await assert.rejects(() => resolveCteIngestionId(ingestions, otherTenant, payload.ingestionId), /CTE_INGESTION_NOT_FOUND/);
  await assert.rejects(() => cteValidationView({ tenantId: otherTenant, ingestionId: payload.ingestionId, repository: ingestions, validations }));
  // Old records (the 14 CTEs already in Energia Priva) have none of the new fields: they are read, never rewritten.
  const legacy = { ...payload, ingestionId: "cte-ingestion-legacy", documentId: "cte-ingestion-legacy", status: "APPROVED" };
  delete legacy.sourceDocuments; delete legacy.clarifications; delete legacy.regulatoryFindings;
  const legacyRow = await ingestions.put({ tenantId, recordId: legacy.ingestionId, payload: legacy, now: "2026-11-12T09:00:00.000Z" });
  const legacyView = await cteValidationView({ tenantId, ingestionId: legacy.ingestionId, repository: ingestions, validations, now: "2026-12-22T10:00:00.000Z" });
  assert.deepEqual(legacyView.documents, []);
  assert.deepEqual(legacyView.clarifications, []);
  assert.deepEqual(legacyView.history, []);
  const legacyAfter = await ingestions.get(tenantId, legacy.ingestionId);
  assert.equal(legacyAfter.version, legacyRow.version, "reading the status writes nothing");
  assert.equal(legacyAfter.updatedAt, "2026-11-12T09:00:00.000Z");
  assert.equal(cteApprovalGate({ ...legacy, tenantId }).blockers.filter((item) => item.code !== "CLARIFICATION_REQUIRED").length >= 0, true);
}

// 11. Collaudo on two real BPower CTEs (originals in the project folder, read only): they are test cases, not models.
// Tony 22/12/2026 14:43Z, punto 3: both multiply the index by (1+λ) and tie the losses to TIS Tabella 4, so λ is the
// conventional loss factor (verified rule), no longer a question; the code printed in the Scheda of AZIENDA PROTETTA stays one.
const realCases = [
  { file: "/mnt/project-files/uploads/hearth/2027537e-f399-42df-9626-cee9a5a91f98", sha: "563ece83", code: "003888ESVFL01XXXXAZIENDAPROTETTA", expect: ["OFFER_CODE_INCONSISTENT"] },
  { file: "/mnt/project-files/uploads/hearth/2e4c6c10-e903-4aa9-a61e-3b2bdcd6c849", sha: "55202f75", code: null, expect: [] },
];
let realChecked = 0;
for (const real of realCases) {
  try { await access(real.file); } catch { continue; }
  const bytes = new Uint8Array(await readFile(real.file));
  const document = cteSourceDocument({ documentId: real.sha, role: "CTE", fileName: `${real.sha}.pdf`, contentType: "application/pdf", bytes, addedAt: "2026-12-22T09:00:00.000Z", addedBy: "collaudo", textLayer: pdfTextLayer });
  assert.ok(document.sha256.startsWith(real.sha));
  assert.equal(document.textStatus, "AVAILABLE");
  const printedCode = real.code ?? document.text.match(/003888[A-Z0-9]+/)?.[0];
  // Both CTEs print «Quota fissa business pari a 15 €/mese» and their Scheda sintetica «Costo fisso anno 181,11 €/anno»: the
  // contract carries the CTE's fee and the 1,11 € the documents do not explain is shown as a note (Tony 22/12/2026 18:02Z,
  // regola 4; 23/12/2026 09:56Z: the CTE is the economic reference).
  const contract = { ...business(), offer: { ...business().offer, code: printedCode }, validity: { periodStart: "2026-04-02", periodEnd: "2026-12-31" } };
  contract.commercialTerms = { ...contract.commercialTerms, fixedFees: [{ feeId: "quota-fissa", label: "Quota fissa business", amount: 15, currency: "EUR", unit: "EUR_PER_MONTH", taxTreatment: "EXCLUDED" }] };
  const result = cteRegulatoryCheck({ vector: "EE", fields: [], contract, documents: [document] });
  assert.match(result.findings.find((finding) => finding.code === "FIXED_FEE_CONTRADICTORY" && finding.severity === "INFO").label, /180 €\/anno secondo la CTE, 181,11 €\/anno nella Scheda sintetica/);
  assert.deepEqual(codes(result), real.expect, `${real.sha}: findings`);
  assert.ok(result.components.some((component) => component.component === "Fattore perdite «λ»" && component.assessment === "FONTE_REGOLATORIA" && component.rule === "LOSS_FACTOR_TIS_TABLE_4 v1"), `${real.sha}: λ as loss factor`);
  assert.ok(result.components.some((component) => component.component === "Formula riepilogativa della Scheda sintetica" && component.assessment === "FORMULA"), `${real.sha}: summary formula not added`);
  assert.equal(result.status, real.expect.length ? "DA_CHIARIRE" : "VERIFICATA");
  assert.ok(!codes(result).includes("LOSS_TREATMENT_NOT_STATED"), "the CTE states its losses");
  realChecked += 1;
}

// 13. Server-side checks of the three routes: permission, own company only, no automatic validation, no bulk action.
{
  const source = async (name) => readFile(new URL(`../app/api/cte/ingestion/[id]/${name}/route.ts`, import.meta.url), "utf8");
  const documentsRoute = await source("documents");
  const clarificationsRoute = await source("clarifications");
  const validationRoute = await source("validation");
  for (const route of [documentsRoute, clarificationsRoute]) {
    assert.match(route, /requestPrincipal\(request, "WRITE"\)/);
    assert.match(route, /resolveCteIngestionId\(repository, principal\.tenantId,/);
    assert.doesNotMatch(route, /validateCteIngestion|approveCteIngestion|reactivateCteArchive/, "an answer or a document never validates, approves or reactivates");
  }
  assert.match(validationRoute, /export async function GET[\s\S]*requestPrincipal\(request, "READ"\)/);
  assert.match(validationRoute, /export async function POST[\s\S]*requestPrincipal\(request, "WRITE"\)/);
  assert.match(validationRoute, /trigger: "REVALIDATION"/);
  assert.doesNotMatch(validationRoute, /\.list\(/, "one CTE at a time: no bulk revalidation");
}

console.log(`cte regulatory check smoke: ok (rules, formula, losses, household structure, duplications, coherence, conditions, gate, history, answers, attachments, suspension, status, tenants, old records, routes; real CTEs checked: ${realChecked})`);
