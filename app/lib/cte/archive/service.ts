// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { parseCommercialAdjustment } from "../commercial-adjustment.ts";
import type { CteCommercialAdjustment } from "./types";
import { randomUUID } from "node:crypto";
import type { CteContract } from "../types";
import type { CteApprovedSnapshot } from "../approved-snapshot";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertCalculationReadyFees, toCalculationReadyOffer } from "../calculation-ready.ts";
import type { CteArchiveApproval, CteArchiveRecord, CteArchiveStatus, CteArchiveVersion, CteCommercialStatus, CorrectCteArchiveInput, CreateCteArchiveInput, CteArchiveRepository } from "./types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { CTE_ARCHIVE_APPROVAL_CAPABILITY } from "./types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertApprovalReady, assertArchiveContract, assertNotExpiredAt, assertTenantId, intervalsOverlap } from "./validation.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cteLastSaleDay, cteSaleState } from "../sale-window.ts";

export interface PublicCteApprovedArchiveSummary {
  readonly archiveId: string;
  readonly vector: "EE" | "GAS";
  readonly offerName: string;
  readonly supplierName: string;
  readonly validity: { readonly periodStart: string; readonly periodEnd: string };
  readonly status: "APPROVED";
  readonly commercialStatus: Exclude<CteCommercialStatus, "DELETED">;
  /** Present only when the company set correttivi on this CTE. */
  readonly commercialAdjustment?: CteCommercialAdjustment;
  /** Last day the CTE can be sold: its expiry date, or the end of validity when none is declared. */
  readonly activeUntil: string;
  /** Tony 17/12/2026: false when the CTE declares no expiry (last day = end of validity, to be checked). */
  readonly expiryVerified: boolean;
  /** Who the offer is for, as read from the CTE: Consumer (domestic), Business (non-domestic) or both. */
  readonly segment: "Consumer" | "Business" | "Consumer e Business" | null;
  /** Spread applied (CTE spread plus the company's ricarico on the energy price), €/kWh or €/Smc; null for a fixed price. */
  readonly appliedSpread: number | null;
  /** The fixed energy price, for a fixed-price CTE. */
  readonly fixedPrice: number | null;
}

export interface PublicCteApprovedArchiveDetail {
  readonly archiveId: string;
  readonly status: "APPROVED";
  readonly commercialStatus: Exclude<CteCommercialStatus, "DELETED">;
  readonly blockedAt: string | null;
  readonly blockedBy: string | null;
  readonly blockReason: string | null;
  readonly contract: Record<string, unknown>;
}

export interface CteApprovalAuditContext {
  readonly tenantId: string;
  readonly archiveId: string;
  readonly cteId: string;
  readonly versionId: string;
  readonly actor: string;
  readonly timestamp: string;
  readonly previousState: CteArchiveStatus;
  readonly newState: "APPROVED";
}

export type CteApprovalAuditWriter = (context: CteApprovalAuditContext) => Promise<void>;

const nowValue = (value?: string): string => {
  const result = value ?? new Date().toISOString();
  if (!Number.isFinite(Date.parse(result))) throw new Error("DATE_TIME_INVALID");
  const date = result.slice(0, 10);
  const parsedDate = Date.parse(`${date}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}/.test(result) || !Number.isFinite(parsedDate) || new Date(parsedDate).toISOString().slice(0, 10) !== date) throw new Error("DATE_TIME_INVALID");
  return result;
};
const actorValue = (value?: string): string => {
  if (typeof value !== "string" || value.trim().length === 0) throw new Error("ACTOR_REQUIRED");
  return value.trim();
};
const statusForContract = (contract: CteContract): CteArchiveStatus => contract.approval.status === "APPROVED" ? "APPROVED" : contract.approval.status === "NEEDS_REVIEW" ? "REVIEWED" : contract.approval.status;

function contractWithApproval(contract: CteContract, approval: CteContract["approval"]): CteContract {
  return { ...contract, approval } as CteContract;
}

function versionFor(record: CteArchiveRecord, versionId: string): CteArchiveVersion {
  const version = record.versions.find((candidate) => candidate.versionId === versionId);
  if (!version) throw new Error("CTE_VERSION_NOT_FOUND");
  return version;
}

function sortVersions(versions: readonly CteArchiveVersion[]): readonly CteArchiveVersion[] {
  return [...versions].sort((left, right) => left.versionNumber - right.versionNumber || left.versionId.localeCompare(right.versionId));
}

function currentApproved(record: CteArchiveRecord): CteArchiveVersion | null {
  const candidates = record.versions.filter((version) => version.status === "APPROVED");
  return [...candidates].sort((left, right) => right.versionNumber - left.versionNumber || right.versionId.localeCompare(left.versionId))[0] ?? null;
}

function approvedVersionForPublic(record: CteArchiveRecord): CteArchiveVersion | null {
  if (!record.currentApprovedVersionId) return null;
  const version = record.versions.find((candidate) => candidate.versionId === record.currentApprovedVersionId) ?? null;
  return version?.status === "APPROVED" && version.contract.approval.status === "APPROVED" ? version : null;
}

export function commercialStatusOf(record: CteArchiveRecord): CteCommercialStatus { return record.commercialStatus ?? "ACTIVE"; }
function isSyntheticQaContract(contract: CteContract): boolean { return contract.sourceProvenance === "SYNTHETIC_QA"; }
function approvedLifecycleVersion(record: CteArchiveRecord): CteArchiveVersion {
  const version = approvedVersionForPublic(record);
  if (!version) throw new Error("CTE_NOT_APPROVED");
  return version;
}
function commercialReason(value: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("COMMERCIAL_REASON_REQUIRED");
  return value.trim();
}

function publicPrice(value: { readonly amount: number; readonly currency: "EUR"; readonly unit: string; readonly taxTreatment: string; readonly lossTreatment?: string }): Record<string, unknown> {
  return { amount: value.amount, currency: value.currency, unit: value.unit, taxTreatment: value.taxTreatment, ...(value.lossTreatment === undefined ? {} : { lossTreatment: value.lossTreatment }) };
}

function publicFee(value: { readonly label: string; readonly amount: number; readonly currency: "EUR"; readonly unit: string; readonly taxTreatment: string; readonly period?: string; readonly monthlyEquivalent?: number; readonly lossTreatment?: string }): Record<string, unknown> {
  return { label: value.label, ...publicPrice(value), ...(value.period === undefined ? {} : { period: value.period }), ...(value.monthlyEquivalent === undefined ? {} : { monthlyEquivalent: value.monthlyEquivalent }) };
}

function publicDeclared(value: CteContract["commercialTerms"]["imbalance"]): Record<string, unknown> {
  return value.status === "DECLARED" ? { status: value.status, component: publicFee(value.component) } : { status: value.status, reason: value.reason };
}

function publicPassThrough(value: NonNullable<CteContract["commercialTerms"]["passThroughComponents"]>[number]): Record<string, unknown> {
  return { ...value, ...(value.declarationState === "EXPLICIT_COMPONENT" ? { fee: publicFee(value.fee) } : {}) };
}

function publicExitFee(value: NonNullable<CteContract["commercialTerms"]["exitFee"]>): Record<string, unknown> {
  return { amount: value.amount, currency: value.currency, condition: value.condition, durationReference: value.durationReference, sourceText: value.sourceText };
}

function publicContract(contract: CteContract, snapshot?: CteApprovedSnapshot): Record<string, unknown> {
  const pricing = contract.pricing.mode === "INDEXED"
    ? { mode: contract.pricing.mode, reference: contract.pricing.reference, spread: publicPrice(contract.pricing.spread) }
    : { mode: contract.pricing.mode, reference: contract.pricing.reference, fixedPrice: publicPrice(contract.pricing.fixedPrice), spread: publicDeclared(contract.pricing.spread) };
  return {
    vector: contract.vector,
    supplier: { name: contract.supplier.name, supplierId: contract.supplier.supplierId },
    offer: { name: contract.offer.name, code: contract.offer.code },
    validity: { periodStart: contract.validity.periodStart, periodEnd: contract.validity.periodEnd },
    expiry: contract.expiry,
    currency: contract.currency,
    taxTreatment: contract.taxTreatment,
    eligibility: contract.vector === "EE"
      ? { customerTypes: contract.eligibility.customerTypes, ...(contract.eligibility.customerScopes ? { customerScopes: contract.eligibility.customerScopes } : {}), voltageLevels: contract.eligibility.voltageLevels }
      : { customerTypes: contract.eligibility.customerTypes, ...(contract.eligibility.customerScopes ? { customerScopes: contract.eligibility.customerScopes } : {}) },
    pricing,
    commercialTerms: {
      fixedFees: contract.commercialTerms.fixedFees.map(publicFee),
      variableFees: contract.commercialTerms.variableFees.map(publicFee),
      imbalance: publicDeclared(contract.commercialTerms.imbalance),
      oneOffFees: contract.commercialTerms.oneOffFees.map(publicFee),
      commercialDiscounts: contract.commercialTerms.commercialDiscounts.map(publicFee),
      ...(contract.commercialTerms.passThroughComponents === undefined ? {} : { passThroughComponents: contract.commercialTerms.passThroughComponents.map(publicPassThrough) }),
      ...(contract.commercialTerms.economicDuration === undefined ? {} : { economicDuration: contract.commercialTerms.economicDuration }),
      ...(contract.commercialTerms.lossSemantics === undefined ? {} : { lossSemantics: contract.commercialTerms.lossSemantics }),
      ...(contract.commercialTerms.exitFee === undefined ? {} : { exitFee: publicExitFee(contract.commercialTerms.exitFee) }),
      ...(contract.commercialTerms.punRule === undefined ? {} : { punRule: contract.commercialTerms.punRule }),
      ...(contract.commercialTerms.capacityMarketSchedule === undefined ? {} : { capacityMarketSchedule: contract.commercialTerms.capacityMarketSchedule }),
      ...(contract.commercialTerms.dispatchingReference === undefined ? {} : { dispatchingReference: contract.commercialTerms.dispatchingReference }),
      ...(contract.commercialTerms.lossReference === undefined ? {} : { lossReference: contract.commercialTerms.lossReference }),
    },
    ...(snapshot ? { reviewFields: snapshot.reviewFields, notFoundFields: snapshot.notFoundFields, sources: snapshot.sources, approvedAt: snapshot.approvedAt, approvedVersion: snapshot.approvedVersion } : {}),
    ...(snapshot ? { documentType: snapshot.documentType, documentSize: snapshot.documentSize } : {}),
  };
}

function segmentOf(types: readonly string[]): PublicCteApprovedArchiveSummary["segment"] {
  const consumer = types.includes("RESIDENTIAL");
  const business = types.includes("NON_RESIDENTIAL");
  return consumer && business ? "Consumer e Business" : consumer ? "Consumer" : business ? "Business" : null;
}

export function toPublicCteApprovedArchiveSummary(record: CteArchiveRecord): PublicCteApprovedArchiveSummary | null {
  const approved = approvedVersionForPublic(record);
  if (!approved) return null;
  const commercialStatus = commercialStatusOf(record);
  if (commercialStatus === "DELETED") return null;
  return { archiveId: record.archiveId, vector: record.vector, offerName: approved.contract.offer.name, supplierName: approved.contract.supplier.name, validity: approved.contract.validity, activeUntil: cteLastSaleDay(approved.contract).date, expiryVerified: cteLastSaleDay(approved.contract).verified, segment: segmentOf(approved.contract.eligibility.customerTypes), appliedSpread: approved.contract.pricing.mode === "INDEXED" ? Math.round((approved.contract.pricing.spread.amount + (record.commercialAdjustment?.energyPriceDelta ?? 0)) * 1e6) / 1e6 : null, fixedPrice: approved.contract.pricing.mode === "FIXED" ? Math.round((approved.contract.pricing.fixedPrice.amount + (record.commercialAdjustment?.energyPriceDelta ?? 0)) * 1e6) / 1e6 : null, status: "APPROVED", commercialStatus, ...(record.commercialAdjustment ? { commercialAdjustment: record.commercialAdjustment } : {}) };
}

export function toPublicCteApprovedArchiveDetail(record: CteArchiveRecord, snapshot?: CteApprovedSnapshot): PublicCteApprovedArchiveDetail | null {
  const approved = approvedVersionForPublic(record);
  const commercialStatus = commercialStatusOf(record);
  return approved && commercialStatus !== "DELETED" ? { archiveId: record.archiveId, status: "APPROVED", commercialStatus, blockedAt: record.blockedAt ?? null, blockedBy: record.blockedBy ?? null, blockReason: record.blockReason ?? null, contract: publicContract(approved.contract, snapshot) } : null;
}

function sameOffer(left: CteContract, right: CteContract): boolean {
  return left.vector === right.vector && left.supplier.supplierId === right.supplier.supplierId && left.offer.code === right.offer.code;
}

function ensureNoApprovedOverlap(record: CteArchiveRecord, candidate: CteArchiveVersion): void {
  for (const version of record.versions) {
    if (version.versionId === candidate.versionId || version.status !== "APPROVED") continue;
    if (intervalsOverlap(version.contract.validity.periodStart, version.contract.validity.periodEnd, candidate.contract.validity.periodStart, candidate.contract.validity.periodEnd)) {
      throw new Error("CTE_APPROVED_VALIDITY_OVERLAP");
    }
  }
}

function event(record: CteArchiveRecord, type: CteArchiveRecord["history"][number]["type"], version: CteArchiveVersion, at: string, actor: string, reason: string | null, sourceVersionId: string | null) {
  return { eventId: randomUUID(), type, tenantId: record.tenantId, cteId: record.cteId, versionId: version.versionId, versionNumber: version.versionNumber, at, actor, reason, sourceVersionId };
}

export async function createCteArchive(repository: CteArchiveRepository, input: CreateCteArchiveInput): Promise<CteArchiveRecord> {
  assertTenantId(input.tenantId);
  assertArchiveContract(input.contract, input.tenantId);
  const now = nowValue(input.now);
  const actor = actorValue(input.actor ?? "LOCAL_IMPORT");
  const archiveId = input.archiveId ?? input.contract.cteId;
  const existing = await repository.get(input.tenantId, archiveId);
  if (existing) throw new Error("CTE_ARCHIVE_ALREADY_EXISTS");
  const versionId = randomUUID();
  const version: CteArchiveVersion = { versionId, versionNumber: 1, supersedesVersionId: null, status: statusForContract(input.contract), contract: input.contract, createdAt: now };
  if (version.status === "APPROVED") {
    ensureCalculationReady(input.contract, undefined, now);
    const overlap = (await repository.list(input.tenantId)).filter((candidate) => commercialStatusOf(candidate) !== "DELETED").some((candidate) => { const approved = candidate.currentApprovedVersionId ? candidate.versions.find((item) => item.versionId === candidate.currentApprovedVersionId) : null; return approved !== null && approved !== undefined && sameOffer(approved.contract, input.contract) && intervalsOverlap(approved.contract.validity.periodStart, approved.contract.validity.periodEnd, input.contract.validity.periodStart, input.contract.validity.periodEnd); });
    if (overlap) throw new Error("CTE_APPROVED_VALIDITY_OVERLAP");
  }
  const record: CteArchiveRecord = {
    archiveId, tenantId: input.tenantId, cteId: input.contract.cteId, vector: input.contract.vector,
    createdAt: now, updatedAt: now, currentWorkingVersionId: versionId,
    currentApprovedVersionId: version.status === "APPROVED" ? versionId : null,
    versions: [version], approvals: version.status === "APPROVED" ? [approvalFor(version, actor, now, "APPROVED", null)] : [],
    history: [event({ archiveId, tenantId: input.tenantId, cteId: input.contract.cteId, vector: input.contract.vector, createdAt: now, updatedAt: now, currentWorkingVersionId: versionId, currentApprovedVersionId: version.status === "APPROVED" ? versionId : null, versions: [version], approvals: [], history: [] }, "CREATED", version, now, actor, null, null)],
    commercialStatus: "ACTIVE", blockedAt: null, blockedBy: null, blockReason: null, reactivatedAt: null, reactivatedBy: null, deletedAt: null, deletedBy: null,
  };
  await repository.save(record, version.status === "APPROVED" ? CTE_ARCHIVE_APPROVAL_CAPABILITY : undefined);
  return structuredClone(record);
}

function ensureCalculationReady(contract: CteContract, approval?: CteContract["approval"], asOf?: string): void {
  const candidate = approval ? contractWithApproval(contract, approval) : contract;
  assertApprovalReady(candidate);
  if (asOf) assertNotExpiredAt(candidate, asOf);
  const ready = toCalculationReadyOffer(candidate);
  assertCalculationReadyFees([...ready.fixedFees, ...ready.variableFees, ...ready.oneOffFees, ...ready.commercialDiscounts]);
  if (ready.imbalance.status === "DECLARED") assertCalculationReadyFees([ready.imbalance.component]);
}

function approvalFor(version: CteArchiveVersion, actor: string, at: string, decision: "APPROVED" | "REJECTED", supersedesApprovalId: string | null): CteArchiveApproval {
  return { approvalId: randomUUID(), versionId: version.versionId, versionNumber: version.versionNumber, decision, reviewer: actor, decisionId: `${decision.toLowerCase()}-${version.versionId}`, decidedAt: at, supersedesApprovalId };
}

export async function createCteCorrection(repository: CteArchiveRepository, input: CorrectCteArchiveInput): Promise<CteArchiveRecord> {
  assertTenantId(input.tenantId);
  const record = await repository.get(input.tenantId, input.archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  if (record.currentWorkingVersionId !== input.expectedVersionId) throw new Error("CTE_VERSION_STALE");
  const source = versionFor(record, input.expectedVersionId);
  if (input.contract.vector !== record.vector) throw new Error("VECTOR_MISMATCH");
  assertArchiveContract(input.contract, input.tenantId, record.cteId);
  const now = nowValue(input.now);
  const actor = actorValue(input.actor ?? "LOCAL_CORRECTION");
  const version: CteArchiveVersion = { versionId: randomUUID(), versionNumber: Math.max(...record.versions.map((candidate) => candidate.versionNumber)) + 1, supersedesVersionId: source.versionId, status: "DRAFT", contract: contractWithApproval(input.contract, { status: "DRAFT", reason: "CORRECTION_PENDING_REVIEW" }), createdAt: now };
  const next: CteArchiveRecord = { ...record, updatedAt: now, currentWorkingVersionId: version.versionId, versions: sortVersions([...record.versions, version]), history: [...record.history, event(record, "CORRECTED", version, now, actor, input.reason ?? null, source.versionId)] };
  await repository.save(next);
  return structuredClone(next);
}

export async function reviewCteArchive(repository: CteArchiveRepository, tenantId: string, archiveId: string, versionId: string, reviewer: string, at?: string): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  if (record.currentWorkingVersionId !== versionId) throw new Error("CTE_VERSION_NOT_CURRENT");
  const source = versionFor(record, versionId);
  if (source.status !== "DRAFT" && source.status !== "REJECTED") throw new Error("CTE_VERSION_NOT_REVIEWABLE");
  const when = nowValue(at); const actor = actorValue(reviewer);
  const reviewed: CteArchiveVersion = { ...source, status: "REVIEWED", contract: contractWithApproval(source.contract, { status: "NEEDS_REVIEW", reason: "READY_FOR_APPROVAL" }) };
  const next: CteArchiveRecord = { ...record, updatedAt: when, versions: sortVersions(record.versions.map((version) => version.versionId === versionId ? reviewed : version)), history: [...record.history, event(record, "REVIEWED", reviewed, when, actor, null, source.supersedesVersionId)] };
  await repository.save(next); return structuredClone(next);
}

export async function approveCteArchive(repository: CteArchiveRepository, tenantId: string, archiveId: string, versionId: string, reviewer: string, decisionId: string, at?: string, audit?: CteApprovalAuditWriter): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  if (record.currentWorkingVersionId !== versionId) throw new Error("CTE_VERSION_NOT_CURRENT");
  const source = versionFor(record, versionId);
  if (source.status === "APPROVED") throw new Error("CTE_VERSION_ALREADY_APPROVED");
  if (source.status !== "REVIEWED" || source.contract.approval.status !== "NEEDS_REVIEW") throw new Error("CTE_VERSION_NOT_APPROVABLE");
  if (!audit) throw new Error("APPROVAL_AUDIT_REQUIRED");
  const when = nowValue(at);
  const actor = actorValue(reviewer);
  const approvedMetadata = { status: "APPROVED" as const, reviewer: actor, reviewedAt: when, decisionId: actorValue(decisionId) };
  ensureCalculationReady(source.contract, approvedMetadata, when);
  const previous = currentApproved(record);
  const versions = record.versions.map((version) => version.versionId === source.versionId
    ? { ...version, status: "APPROVED" as const, contract: contractWithApproval(version.contract, approvedMetadata) }
    : previous && version.versionId === previous.versionId ? { ...version, status: "EXPIRED" as const } : version);
  const approvedVersion = versions.find((version) => version.versionId === source.versionId) as CteArchiveVersion;
  ensureNoApprovedOverlap({ ...record, versions }, approvedVersion);
  const overlap = (await repository.list(tenantId)).filter((candidate) => candidate.archiveId !== archiveId && candidate.currentApprovedVersionId !== null && commercialStatusOf(candidate) !== "DELETED").some((candidate) => { const approved = candidate.versions.find((item) => item.versionId === candidate.currentApprovedVersionId); return approved ? sameOffer(approved.contract, approvedVersion.contract) && intervalsOverlap(approved.contract.validity.periodStart, approved.contract.validity.periodEnd, approvedVersion.contract.validity.periodStart, approvedVersion.contract.validity.periodEnd) : false; });
  if (overlap) throw new Error("CTE_APPROVED_VALIDITY_OVERLAP");
  const approval = approvalFor(approvedVersion, actor, when, "APPROVED", record.approvals.at(-1)?.approvalId ?? null);
  const next: CteArchiveRecord = { ...record, updatedAt: when, currentApprovedVersionId: approvedVersion.versionId, versions: sortVersions(versions), approvals: [...record.approvals, approval], history: [...record.history, ...(previous ? [event(record, "EXPIRED", previous, when, actor, "SUPERSEDED_BY_APPROVAL", null)] : []), event(record, "APPROVED", approvedVersion, when, actor, null, source.supersedesVersionId)] };
  await audit({ tenantId, archiveId, cteId: record.cteId, versionId: approvedVersion.versionId, actor, timestamp: when, previousState: source.status, newState: "APPROVED" });
  await repository.save(next, CTE_ARCHIVE_APPROVAL_CAPABILITY);
  return structuredClone(next);
}

export async function blockCteArchive(repository: CteArchiveRepository, tenantId: string, archiveId: string, actorValueInput: string, reason: string, at?: string): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  const currentStatus = commercialStatusOf(record);
  if (currentStatus === "DELETED") throw new Error("CTE_COMMERCIAL_DELETED_IMMUTABLE");
  if (currentStatus === "BLOCKED") return structuredClone(record);
  const approved = approvedLifecycleVersion(record);
  const actor = actorValue(actorValueInput);
  const blockReason = commercialReason(reason);
  const when = nowValue(at);
  const next: CteArchiveRecord = { ...record, updatedAt: when, commercialStatus: "BLOCKED", blockedAt: when, blockedBy: actor, blockReason, history: [...record.history, event(record, "COMMERCIAL_BLOCKED", approved, when, actor, blockReason, null)] };
  await repository.save(next);
  return structuredClone(next);
}

export async function reactivateCteArchive(repository: CteArchiveRepository, tenantId: string, archiveId: string, actorValueInput: string, at?: string): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  const currentStatus = commercialStatusOf(record);
  if (currentStatus === "DELETED") throw new Error("CTE_COMMERCIAL_DELETED_IMMUTABLE");
  if (currentStatus === "ACTIVE") return structuredClone(record);
  const approved = approvedLifecycleVersion(record);
  const actor = actorValue(actorValueInput);
  const when = nowValue(at);
  const next: CteArchiveRecord = { ...record, updatedAt: when, commercialStatus: "ACTIVE", reactivatedAt: when, reactivatedBy: actor, history: [...record.history, event(record, "COMMERCIAL_REACTIVATED", approved, when, actor, record.blockReason ?? null, null)] };
  await repository.save(next);
  return structuredClone(next);
}

export async function setCteCommercialAdjustment(repository: CteArchiveRepository, tenantId: string, archiveId: string, actorValueInput: string, input: Record<string, unknown>, at?: string): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  if (commercialStatusOf(record) === "DELETED") throw new Error("CTE_COMMERCIAL_DELETED_IMMUTABLE");
  const approved = approvedLifecycleVersion(record);
  const actor = actorValue(actorValueInput);
  const when = nowValue(at);
  const commercialAdjustment = parseCommercialAdjustment(input, actor, when);
  const summary = commercialAdjustment ? `prezzo energia ${commercialAdjustment.energyPriceDelta}, quota fissa ${commercialAdjustment.monthlyFeeDelta} €/mese` : "correttivi azzerati";
  const next: CteArchiveRecord = { ...record, updatedAt: when, commercialAdjustment, history: [...record.history, event(record, "COMMERCIAL_ADJUSTED", approved, when, actor, summary, null)] };
  await repository.save(next);
  return structuredClone(next);
}

/**
 * Changes only the expiry date of an approved CTE. The new date becomes a new approved version
 * (correction, review and approval by the same administrator), so history keeps the previous one.
 */
export async function changeCteExpiry(repository: CteArchiveRepository, input: { readonly tenantId: string; readonly archiveId: string; readonly date: string; readonly actor: string; readonly audit: CteApprovalAuditWriter; readonly now?: string }): Promise<CteArchiveRecord> {
  assertTenantId(input.tenantId);
  const record = await repository.get(input.tenantId, input.archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  const approved = currentApproved(record);
  if (!approved) throw new Error("CTE_ARCHIVE_NOT_APPROVED");
  const italian = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input.date.trim());
  const date = italian ? `${italian[3]}-${italian[2]}-${italian[1]}` : input.date.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new Error("CTE_EXPIRY_DATE_INVALID");
  const when = nowValue(input.now);
  if (date < when.slice(0, 10) || date < approved.contract.validity.periodStart) throw new Error("CTE_EXPIRY_DATE_INVALID");
  // A later expiry extends validity too, because a CTE cannot expire after its validity ends.
  const validity = date > approved.contract.validity.periodEnd ? { ...approved.contract.validity, periodEnd: date } : approved.contract.validity;
  const contract = { ...approved.contract, validity, expiry: { status: "EXPIRES_ON" as const, date } } as CteContract;
  const corrected = await createCteCorrection(repository, { tenantId: input.tenantId, archiveId: input.archiveId, expectedVersionId: record.currentWorkingVersionId, contract, actor: input.actor, reason: `Scadenza modificata al ${date}`, now: when });
  const reviewed = await reviewCteArchive(repository, input.tenantId, input.archiveId, corrected.currentWorkingVersionId, input.actor, when);
  return approveCteArchive(repository, input.tenantId, input.archiveId, reviewed.currentWorkingVersionId, input.actor, `expiry-${randomUUID()}`, when, input.audit);
}

export async function deleteCteArchive(repository: CteArchiveRepository, tenantId: string, archiveId: string, actorValueInput: string, at?: string): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  const currentStatus = commercialStatusOf(record);
  if (currentStatus === "DELETED") return structuredClone(record);
  const approved = approvedLifecycleVersion(record);
  const actor = actorValue(actorValueInput);
  const when = nowValue(at);
  // Tony (28/10, "non cancella e non ricarica la nuova"): an administrator can take an active CTE out of the archive, e.g.
  // to load it again. The removal is soft: the contract, its versions and its history stay readable.
  const next: CteArchiveRecord = { ...record, updatedAt: when, commercialStatus: "DELETED", deletedAt: when, deletedBy: actor, history: [...record.history, event(record, "COMMERCIAL_DELETED", approved, when, actor, record.blockReason ?? null, null)] };
  await repository.save(next);
  return structuredClone(next);
}

export interface CteExpiryRunResult {
  readonly tenantId: string;
  readonly scanned: number;
  readonly expired: number;
  readonly deleted: number;
  readonly unchanged: number;
  /** Tony 17/12/2026: CTE past their validity with no declared expiry: never removed automatically, reported for a check. */
  readonly expiryUnverifiable: readonly string[];
}

/**
 * Marks expired CTE versions as historical and removes the authoritative pointer.
 * The contract and approval history remain readable; no physical archive deletion occurs.
 */
export async function expireCteArchive(repository: CteArchiveRepository, tenantId: string, archiveId: string, actorValueInput: string, at?: string): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  const when = nowValue(at);
  const actor = actorValue(actorValueInput);
  const approvedId = record.currentApprovedVersionId;
  const approved = approvedId ? record.versions.find((version) => version.versionId === approvedId) ?? null : null;
  const working = record.versions.find((version) => version.versionId === record.currentWorkingVersionId) ?? null;
  // Tony 17/12/2026: only a documented expiry that is past removes a CTE from the operational archive; an uncertain one stays.
  const documentedExpired = (contract: CteContract) => contract.expiry.status === "EXPIRES_ON" && cteSaleState(contract, when) === "EXPIRED";
  const target = approved && documentedExpired(approved.contract) ? approved : !approved && working && documentedExpired(working.contract) ? working : null;
  if (!target || (target.status === "EXPIRED" && (record.currentApprovedVersionId === null || record.currentApprovedVersionId !== target.versionId))) return structuredClone(record);
  const versions = record.versions.map((version) => version.versionId === target.versionId ? { ...version, status: "EXPIRED" as const } : version);
  const next: CteArchiveRecord = {
    ...record,
    updatedAt: when,
    currentApprovedVersionId: approved?.versionId === target.versionId ? null : record.currentApprovedVersionId,
    versions: sortVersions(versions),
    history: [...record.history, event(record, "EXPIRED", target, when, actor, "VALIDITY_EXPIRED", null)],
  };
  await repository.save(next, approved?.versionId === target.versionId ? CTE_ARCHIVE_APPROVAL_CAPABILITY : undefined);
  return structuredClone(next);
}

export async function expireCteArchives(repository: CteArchiveRepository, tenantId: string, actor: string, at?: string): Promise<CteExpiryRunResult> {
  assertTenantId(tenantId);
  const records = await repository.list(tenantId);
  const when = nowValue(at);
  let expired = 0;
  let deleted = 0;
  const expiryUnverifiable: string[] = [];
  for (const record of records) {
    // Once its documented expiry is past a CTE can no longer be sold, so it also leaves the commercial archive; versions and
    // history stay readable for the simulations, proposals and audits already produced. No physical deletion.
    const approved = approvedVersionForPublic(record);
    const state = approved ? cteSaleState(approved.contract, when) : null;
    if (state === "EXPIRY_UNVERIFIABLE") { if (commercialStatusOf(record) !== "DELETED") expiryUnverifiable.push(record.archiveId); continue; }
    if (approved && commercialStatusOf(record) !== "DELETED" && state === "EXPIRED" && approved.contract.expiry.status === "EXPIRES_ON") { await deleteCteArchive(repository, tenantId, record.archiveId, actor, when); deleted += 1; }
    const next = await expireCteArchive(repository, tenantId, record.archiveId, actor, when);
    if (next.history.length !== record.history.length) expired += 1;
  }
  return { tenantId, scanned: records.length, expired, deleted, unchanged: records.length - expired, expiryUnverifiable };
}

export async function rejectCteArchive(repository: CteArchiveRepository, tenantId: string, archiveId: string, versionId: string, reviewer: string, reason: string, at?: string): Promise<CteArchiveRecord> {
  assertTenantId(tenantId);
  if (typeof reason !== "string" || !reason.trim()) throw new Error("REJECTION_REASON_REQUIRED");
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  if (record.currentWorkingVersionId !== versionId) throw new Error("CTE_VERSION_NOT_CURRENT");
  const source = versionFor(record, versionId);
  if (source.status === "APPROVED") throw new Error("CTE_VERSION_ALREADY_APPROVED");
  const when = nowValue(at); const actor = actorValue(reviewer);
  const rejectedMetadata = { status: "REJECTED" as const, reason: reason.trim() };
  const versions = record.versions.map((version) => version.versionId === source.versionId ? { ...version, status: "REJECTED" as const, contract: contractWithApproval(version.contract, rejectedMetadata) } : version);
  const rejected = versions.find((version) => version.versionId === source.versionId) as CteArchiveVersion;
  const approval = approvalFor(rejected, actor, when, "REJECTED", record.approvals.at(-1)?.approvalId ?? null);
  const next: CteArchiveRecord = { ...record, updatedAt: when, versions: sortVersions(versions), approvals: [...record.approvals, approval], history: [...record.history, event(record, "REJECTED", rejected, when, actor, reason.trim(), source.supersedesVersionId)] };
  await repository.save(next);
  return structuredClone(next);
}

export async function getCteArchiveHistory(repository: CteArchiveRepository, tenantId: string, archiveId: string): Promise<ReadonlyArray<CteArchiveRecord["history"][number]>> {
  const record = await repository.get(tenantId, archiveId);
  if (!record) throw new Error("CTE_ARCHIVE_NOT_FOUND");
  return structuredClone([...record.history].sort((left, right) => left.at.localeCompare(right.at) || left.eventId.localeCompare(right.eventId)));
}

export function currentWorkingCteVersion(record: CteArchiveRecord): CteArchiveVersion { return versionFor(record, record.currentWorkingVersionId); }
export function currentApprovedCteVersion(record: CteArchiveRecord): CteArchiveVersion | null { return record.currentApprovedVersionId ? versionFor(record, record.currentApprovedVersionId) : null; }

export const importCteArchive = createCteArchive;

export class CteArchiveService {
  private readonly repository: CteArchiveRepository;
  constructor(repository: CteArchiveRepository) { this.repository = repository; }
  create(input: CreateCteArchiveInput): Promise<CteArchiveRecord> { return createCteArchive(this.repository, input); }
  import(input: CreateCteArchiveInput): Promise<CteArchiveRecord> { return createCteArchive(this.repository, input); }
  correct(input: CorrectCteArchiveInput): Promise<CteArchiveRecord> { return createCteCorrection(this.repository, input); }
  review(tenantId: string, archiveId: string, versionId: string, reviewer: string, at?: string): Promise<CteArchiveRecord> { return reviewCteArchive(this.repository, tenantId, archiveId, versionId, reviewer, at); }
  approve(tenantId: string, archiveId: string, versionId: string, reviewer: string, decisionId: string, at?: string, audit?: CteApprovalAuditWriter): Promise<CteArchiveRecord> { return approveCteArchive(this.repository, tenantId, archiveId, versionId, reviewer, decisionId, at, audit); }
  reject(tenantId: string, archiveId: string, versionId: string, reviewer: string, reason: string, at?: string): Promise<CteArchiveRecord> { return rejectCteArchive(this.repository, tenantId, archiveId, versionId, reviewer, reason, at); }
  expire(tenantId: string, archiveId: string, actor: string, at?: string): Promise<CteArchiveRecord> { return expireCteArchive(this.repository, tenantId, archiveId, actor, at); }
  history(tenantId: string, archiveId: string): Promise<ReadonlyArray<CteArchiveRecord["history"][number]>> { return getCteArchiveHistory(this.repository, tenantId, archiveId); }
}
