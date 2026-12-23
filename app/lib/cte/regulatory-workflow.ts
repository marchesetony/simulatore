// Tony (22/12/2026, opzione B): the steps around the regulatory check of a CTE, on the existing upload records.
// - attach the Scheda sintetica, other attachments or the seller's clarification letter (originals kept, SHA-256);
// - record the answer to a «Da chiarire» question as given (the contract is never changed here);
// - run a new validation, keep a verifiable record per company, and suspend an approved CTE with open questions through
//   the existing commercial block; reactivation is allowed only after a new validation without open questions.

import { randomUUID } from "node:crypto";
import type { DocumentStoragePort } from "../foundation/real-bill";
import type { TenantRecord, TenantRecordRepository } from "../persistence/types";
import type { CteArchiveRepository } from "./archive/types";
import type { CteIngestionRecord, CteIngestionRepository } from "./ingestion";
import type { AuthenticatedPrincipal } from "../auth/types";
import type { CteClarification, CteRegulatoryCheckResult, CteReservedApproval, CteSourceDocumentRole, CteValidationRecord, CteValidationStatus } from "./regulatory-check";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { activeReservedApprovals, cteFindingFingerprint, reservedApprovalEligibility } from "./regulatory-check.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { canApproveWithReserve } from "../access/reserved-approval.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { validateCteUpload, withCteIngestionLock } from "./ingestion.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { CTE_VALIDATION_STATUS_LABEL, cteSourceDocument, cteValidationRecord, cteValidationStatus } from "./regulatory-check.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cteSaleState } from "./sale-window.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { blockCteArchive, commercialStatusOf } from "./archive/service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { pdfTextLayer } from "../regulatory-refresh/pdf-text.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cteApprovalGate } from "./review.ts";

export type CteValidationRepository = TenantRecordRepository<CteValidationRecord>;
export const CTE_SUSPENSION_REASON_PREFIX = "Da chiarire (validazione normativa):";
const ATTACHMENT_ROLES: readonly CteSourceDocumentRole[] = ["SCHEDA_SINTETICA", "ALLEGATO", "CHIARIMENTO"];

function fail(code: string): never { throw new Error(code); }
const nowIso = () => new Date().toISOString();

/** The check on the record as stored, through the approval gate: same contract the gate and the archive use. */
export function regulatoryCheckOf(payload: CteIngestionRecord, tenantId: string): CteRegulatoryCheckResult | null {
  return cteApprovalGate({ ...payload, tenantId }).regulatoryCheck ?? null;
}

async function loaded(repository: CteIngestionRepository, tenantId: string, ingestionId: string): Promise<TenantRecord<CteIngestionRecord>> {
  const current = await repository.get(tenantId, ingestionId);
  return current ?? fail("CTE_INGESTION_NOT_FOUND");
}

export async function addCteSourceDocument(input: { readonly tenantId: string; readonly ingestionId: string; readonly role: string; readonly fileName: string; readonly contentType: string; readonly bytes: Uint8Array; readonly actor: string; readonly repository: CteIngestionRepository; readonly storage: DocumentStoragePort }): Promise<TenantRecord<CteIngestionRecord>> {
  const role = (ATTACHMENT_ROLES as readonly string[]).includes(input.role) ? input.role as CteSourceDocumentRole : fail("CTE_DOCUMENT_ROLE_INVALID");
  const contentType = validateCteUpload(input);
  return withCteIngestionLock(`${input.tenantId}:${input.ingestionId}`, async () => {
    const current = await loaded(input.repository, input.tenantId, input.ingestionId);
    const sha = cteSourceDocument({ documentId: "", role, fileName: input.fileName, contentType, bytes: input.bytes, addedAt: "", addedBy: null, textLayer: null }).sha256;
    if ((current.payload.sourceDocuments ?? []).some((document) => document.sha256 === sha)) return current;
    const documentId = `${current.payload.ingestionId}-doc-${randomUUID()}`;
    await input.storage.store(input.tenantId, documentId, input.bytes);
    const at = nowIso();
    const document = cteSourceDocument({ documentId, role, fileName: input.fileName, contentType, bytes: input.bytes, addedAt: at, addedBy: input.actor, textLayer: pdfTextLayer });
    return input.repository.put({ tenantId: input.tenantId, recordId: current.recordId, expectedVersion: current.version, payload: { ...current.payload, sourceDocuments: [...(current.payload.sourceDocuments ?? []), document] }, now: at });
  });
}

/** Records an answer as given (append-only). It neither approves nor reactivates the CTE: a new validation judges it. */
export async function recordCteClarification(input: { readonly tenantId: string; readonly ingestionId: string; readonly findingKey: string; readonly answer: string; readonly sourceDocumentId?: string | null; readonly actor: string; readonly repository: CteIngestionRepository }): Promise<TenantRecord<CteIngestionRecord>> {
  const answer = typeof input.answer === "string" ? input.answer.trim() : "";
  if (!answer || answer.length > 2000) fail("CTE_CLARIFICATION_ANSWER_INVALID");
  return withCteIngestionLock(`${input.tenantId}:${input.ingestionId}`, async () => {
    const current = await loaded(input.repository, input.tenantId, input.ingestionId);
    const check = regulatoryCheckOf(current.payload, input.tenantId) ?? fail("CTE_REVIEW_CANDIDATE_UNAVAILABLE");
    // Any point raised for clarification can receive an answer, also one that a seller document attached meanwhile already
    // closes: the upload of the document comes first and must not make the answer that cites it impossible.
    const finding = check.findings.find((candidate) => candidate.key === input.findingKey && candidate.severity === "DA_CHIARIRE")
      ?? (current.payload.regulatoryFindings ?? []).find((candidate) => candidate.key === input.findingKey)
      ?? fail("CTE_CLARIFICATION_FINDING_NOT_FOUND");
    if (input.sourceDocumentId && !(current.payload.sourceDocuments ?? []).some((document) => document.documentId === input.sourceDocumentId)) fail("CTE_CLARIFICATION_DOCUMENT_NOT_FOUND");
    const at = nowIso();
    const clarification: CteClarification = { clarificationId: `cte-clarification-${randomUUID()}`, findingKey: finding.key, question: finding.question ?? finding.label, answer, sourceDocumentId: input.sourceDocumentId ?? null, answeredBy: input.actor, answeredAt: at };
    // Append-only: a later answer to the same question supersedes the earlier one in the check, both stay in the history.
    return input.repository.put({ tenantId: input.tenantId, recordId: current.recordId, expectedVersion: current.version, payload: { ...current.payload, clarifications: [...(current.payload.clarifications ?? []), clarification] }, now: at });
  });
}

/** Tony 23/12/2026 11:39Z, punto 3: the motivation is mandatory; 256 characters, as for the other reasoned decisions. */
export const RESERVED_APPROVAL_MOTIVATION_MIN = 10;
export const RESERVED_APPROVAL_MOTIVATION_MAX = 256;
function motivationOf(value: unknown): string {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  if (text.length < RESERVED_APPROVAL_MOTIVATION_MIN || text.length > RESERVED_APPROVAL_MOTIVATION_MAX) fail("CTE_RESERVED_APPROVAL_MOTIVATION_INVALID");
  return text;
}

/**
 * Tony 23/12/2026 11:39Z, «Approva con riserva»: the owning company's administrator approves one open finding that is an
 * interpretative or commercial question. The event is appended to the reading with the finding fingerprint and the document
 * version; the contract is never changed, and only a new validation (run by the caller) makes the CTE usable.
 */
export async function approveCteFindingWithReserve(input: { readonly principal: AuthenticatedPrincipal; readonly ingestionId: string; readonly findingKey: string; readonly motivation: unknown; readonly expectedDocumentVersion?: string | null; readonly repository: CteIngestionRepository; readonly beforeWrite?: (approval: CteReservedApproval) => Promise<void> }): Promise<{ readonly record: TenantRecord<CteIngestionRecord>; readonly approval: CteReservedApproval }> {
  const { principal } = input;
  if (!canApproveWithReserve(principal, principal.tenantId)) fail("CTE_RESERVED_APPROVAL_FORBIDDEN");
  const motivation = motivationOf(input.motivation);
  return withCteIngestionLock(`${principal.tenantId}:${input.ingestionId}`, async () => {
    const current = await loaded(input.repository, principal.tenantId, input.ingestionId);
    const check = regulatoryCheckOf(current.payload, principal.tenantId) ?? fail("CTE_REVIEW_CANDIDATE_UNAVAILABLE");
    // The screen confirmed a given version: if the documents or the reading changed meanwhile, the evaluation is redone.
    if (input.expectedDocumentVersion && check.documentVersion !== input.expectedDocumentVersion) fail("CTE_RESERVED_APPROVAL_VERSION_CHANGED");
    const finding = check.openFindings.find((candidate) => candidate.key === input.findingKey) ?? fail("CTE_RESERVED_APPROVAL_FINDING_NOT_OPEN");
    if (!reservedApprovalEligibility(finding).eligible) fail("CTE_RESERVED_APPROVAL_NOT_ALLOWED");
    const approval: CteReservedApproval = { approvalId: `cte-reserved-approval-${randomUUID()}`, action: "APPROVE", findingKey: finding.key, findingCode: finding.code, findingLabel: finding.label, findingFingerprint: cteFindingFingerprint(finding), clause: finding.clause, documentVersion: check.documentVersion ?? "", motivation, actorId: principal.userId, actorRole: principal.role, tenantId: principal.tenantId, at: nowIso() };
    // The audit is written before the approval: an approval that cannot be audited is never stored.
    if (input.beforeWrite) await input.beforeWrite(approval);
    const record = await input.repository.put({ tenantId: principal.tenantId, recordId: current.recordId, expectedVersion: current.version, payload: { ...current.payload, reservedApprovals: [...(current.payload.reservedApprovals ?? []), approval] }, now: approval.at });
    return { record, approval };
  });
}

/** Revocation of an approval in force (punto 5): appended, never deleted; the caller revalidates, which suspends an active CTE. */
export async function revokeCteReservedApproval(input: { readonly principal: AuthenticatedPrincipal; readonly ingestionId: string; readonly approvalId: string; readonly motivation: unknown; readonly repository: CteIngestionRepository; readonly beforeWrite?: (revocation: CteReservedApproval) => Promise<void> }): Promise<{ readonly record: TenantRecord<CteIngestionRecord>; readonly revocation: CteReservedApproval }> {
  const { principal } = input;
  if (!canApproveWithReserve(principal, principal.tenantId)) fail("CTE_RESERVED_APPROVAL_FORBIDDEN");
  const motivation = motivationOf(input.motivation);
  return withCteIngestionLock(`${principal.tenantId}:${input.ingestionId}`, async () => {
    const current = await loaded(input.repository, principal.tenantId, input.ingestionId);
    const approved = activeReservedApprovals(current.payload.reservedApprovals).find((item) => item.approvalId === input.approvalId) ?? fail("CTE_RESERVED_APPROVAL_NOT_FOUND");
    const revocation: CteReservedApproval = { ...approved, approvalId: `cte-reserved-revocation-${randomUUID()}`, action: "REVOKE", revokes: approved.approvalId, motivation, actorId: principal.userId, actorRole: principal.role, tenantId: principal.tenantId, at: nowIso() };
    if (input.beforeWrite) await input.beforeWrite(revocation);
    const record = await input.repository.put({ tenantId: principal.tenantId, recordId: current.recordId, expectedVersion: current.version, payload: { ...current.payload, reservedApprovals: [...(current.payload.reservedApprovals ?? []), revocation] }, now: revocation.at });
    return { record, revocation };
  });
}

export interface CteValidationOutcome {
  readonly result: CteRegulatoryCheckResult;
  readonly validation: CteValidationRecord;
  readonly suspended: boolean;
}

/**
 * A new validation of the stored CTE. Kept as a record of its own (collection `cte-validations`, per company). An
 * approved and active CTE with open questions is suspended with the existing commercial block.
 */
export async function validateCteIngestion(input: { readonly tenantId: string; readonly ingestionId: string; readonly trigger: CteValidationRecord["trigger"]; readonly actor: string; readonly repository: CteIngestionRepository; readonly validations: CteValidationRepository; readonly archiveRepository?: CteArchiveRepository }): Promise<CteValidationOutcome> {
  const { current, result } = await withCteIngestionLock(`${input.tenantId}:${input.ingestionId}`, async () => {
    const before = await loaded(input.repository, input.tenantId, input.ingestionId);
    const checked = regulatoryCheckOf(before.payload, input.tenantId) ?? fail("CTE_REVIEW_CANDIDATE_UNAVAILABLE");
    const recorded = [...(before.payload.regulatoryFindings ?? [])];
    const fresh = checked.findings.filter((finding) => finding.severity === "DA_CHIARIRE" && !recorded.some((item) => item.key === finding.key)).map(({ clarifications: _answers, resolutionNote: _note, ...finding }) => { void _answers; void _note; return { ...finding, state: "APERTO" as const }; });
    const saved = fresh.length ? await input.repository.put({ tenantId: input.tenantId, recordId: before.recordId, expectedVersion: before.version, payload: { ...before.payload, regulatoryFindings: [...recorded, ...fresh] }, now: nowIso() }) : before;
    return { current: saved, result: checked };
  });
  const archiveId = current.payload.approvedArchiveId;
  let suspended = false;
  let archiveVersionId: string | null = null;
  if (archiveId && input.archiveRepository) {
    const archive = await input.archiveRepository.get(input.tenantId, archiveId);
    archiveVersionId = archive?.currentApprovedVersionId ?? null;
    if (archive && result.outcome === "DA_CHIARIRE" && commercialStatusOf(archive) === "ACTIVE") {
      const reason = `${CTE_SUSPENSION_REASON_PREFIX} ${result.openFindings.map((finding) => finding.kind === "DIFFORMITA" ? `difformità sostanziale: ${finding.label}` : finding.label).join("; ")}`.slice(0, 500);
      await blockCteArchive(input.archiveRepository, input.tenantId, archiveId, input.actor, reason);
      suspended = true;
    } else if (archive && result.outcome === "DA_CHIARIRE") suspended = commercialStatusOf(archive) === "BLOCKED";
  }
  const at = nowIso();
  const validation = cteValidationRecord({ validationId: `cte-validation-${randomUUID()}`, tenantId: input.tenantId, ingestionId: current.payload.ingestionId, archiveId: archiveId ?? null, archiveVersionId, trigger: input.trigger, actor: input.actor, at, result, suspended });
  await input.validations.append({ tenantId: input.tenantId, recordId: validation.validationId, payload: validation, now: at });
  return { result, validation, suspended };
}

/** Reactivation of an approved CTE: only after a new validation, recorded now, with no open question. */
export async function assertCteReactivationAllowed(input: { readonly tenantId: string; readonly archiveId: string; readonly actor: string; readonly repository: CteIngestionRepository; readonly validations: CteValidationRepository; readonly archiveRepository: CteArchiveRepository }): Promise<CteValidationOutcome | null> {
  const ingestion = (await input.repository.list(input.tenantId)).find((record) => record.payload.approvedArchiveId === input.archiveId);
  if (!ingestion) return null;
  const outcome = await validateCteIngestion({ tenantId: input.tenantId, ingestionId: ingestion.payload.ingestionId, trigger: "REVALIDATION", actor: input.actor, repository: input.repository, validations: input.validations });
  if (outcome.result.outcome !== "VALIDATA") fail("CTE_COMMERCIAL_CLARIFICATION_OPEN");
  return outcome;
}

export async function listCteValidations(validations: CteValidationRepository, tenantId: string, ingestionId: string): Promise<readonly CteValidationRecord[]> {
  return (await validations.list(tenantId)).map((record) => record.payload).filter((record) => record.tenantId === tenantId && record.ingestionId === ingestionId).sort((left, right) => left.at.localeCompare(right.at));
}

/** The ingestion behind an id the screen holds: the reading itself, or the approved archive it produced (same company only). */
export async function resolveCteIngestionId(repository: CteIngestionRepository, tenantId: string, id: string): Promise<string> {
  if (await repository.get(tenantId, id)) return id;
  const linked = (await repository.list(tenantId)).find((record) => record.payload.approvedArchiveId === id);
  return linked?.payload.ingestionId ?? fail("CTE_INGESTION_NOT_FOUND");
}

export interface CteValidationView {
  readonly ingestionId: string;
  readonly archiveId: string | null;
  readonly status: CteValidationStatus;
  readonly statusLabel: string;
  readonly result: CteRegulatoryCheckResult | null;
  readonly documents: readonly { readonly documentId: string; readonly role: CteSourceDocumentRole; readonly fileName: string; readonly sha256: string; readonly size: number; readonly addedAt: string; readonly addedBy: string | null; readonly textStatus: string }[];
  readonly clarifications: readonly CteClarification[];
  /** Tony 23/12/2026 11:39Z: every «Approva con riserva» and revocation, and whether the requester may approve. */
  readonly reservedApprovals: readonly CteReservedApproval[];
  readonly canApproveWithReserve: boolean;
  readonly history: readonly Pick<CteValidationRecord, "validationId" | "trigger" | "actor" | "at" | "decision" | "resultSha256">[];
}

/** «Stato validazione» of one CTE, without the documents' text: what the screen shows. */
export async function cteValidationView(input: { readonly tenantId: string; readonly ingestionId: string; readonly repository: CteIngestionRepository; readonly validations: CteValidationRepository; readonly now?: string; readonly principal?: Pick<AuthenticatedPrincipal, "role" | "tenantId"> }): Promise<CteValidationView> {
  const current = await loaded(input.repository, input.tenantId, input.ingestionId);
  const payload = current.payload;
  const result = regulatoryCheckOf(payload, input.tenantId);
  const contract = payload.reviewedCandidate ?? payload.candidate;
  const sale = contract ? cteSaleState(contract, input.now ?? nowIso()) : "ACTIVE";
  const status = result ? cteValidationStatus(result, sale === "EXPIRED" || sale === "EXPIRY_UNVERIFIABLE") : sale === "EXPIRED" ? "SCADUTA" : "DA_CHIARIRE";
  const history = (await listCteValidations(input.validations, input.tenantId, payload.ingestionId)).map(({ validationId, trigger, actor, at, decision, resultSha256 }) => ({ validationId, trigger, actor, at, decision, resultSha256 }));
  return {
    ingestionId: payload.ingestionId,
    archiveId: payload.approvedArchiveId,
    status,
    statusLabel: CTE_VALIDATION_STATUS_LABEL[status],
    result,
    documents: (payload.sourceDocuments ?? []).map(({ documentId, role, fileName, sha256, size, addedAt, addedBy, textStatus }) => ({ documentId, role, fileName, sha256, size, addedAt, addedBy, textStatus })),
    clarifications: payload.clarifications ?? [],
    reservedApprovals: payload.reservedApprovals ?? [],
    canApproveWithReserve: input.principal ? canApproveWithReserve(input.principal, input.tenantId) : false,
    history,
  };
}
