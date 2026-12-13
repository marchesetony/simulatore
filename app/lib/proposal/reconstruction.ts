// Tony (13/12/2026, piano di conservazione v3, decisione D5 «priorità assoluta»): every commercial proposal keeps its own
// photograph of the data actually used — bill readings, CTE version, economic components, official values applied with their
// sources, versions and calculation engine, company data and logo of that moment — so that it stays consultable and
// reproducible after the operational documents it came from are deleted. The photograph has an id, a date, a version and an
// integrity hash; it is written once (append-only) and never rewritten. Historical proposals are analysed without inventing
// missing data: what cannot be found is listed and the photograph says «Ricostruzione incompleta».
import { createHash } from "node:crypto";
import type { CalculationResult } from "../calculation/types";
import type { ComparisonResult } from "../comparison/types";
import type { CompanyProfile } from "../company/profile";
import type { BillDocument } from "../foundation/real-bill";
import type { CteArchiveRecord, CteArchiveVersion } from "../cte/archive/types";
import type { MarketArchiveRecord } from "../market/types";
import type { TenantRecord, TenantRecordRepository } from "../persistence/types";
import type { ProposalPresentation } from "./presentation";
import type { ProposalCanonicalSnapshot } from "./types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { canonical, fingerprint } from "./integrity.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertProposalSnapshot } from "./service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { COMPANY_PROFILE_RECORD_ID } from "../company/profile.ts";

export const PROPOSAL_RECONSTRUCTION_SCHEMA_VERSION = 1 as const;
/** Version of the photograph's content rules; a new rule set gets a new version, old photographs keep theirs. */
export const PROPOSAL_RECONSTRUCTION_POLICY = "PROPOSAL_RECONSTRUCTION_V1" as const;
export const PROPOSAL_RECONSTRUCTION_INCOMPLETE_LABEL = "Ricostruzione incompleta" as const;

export type ProposalReconstructionKind = "AT_GENERATION" | "HISTORICAL_RECOVERY";
export type ProposalReconstructionStatus = "COMPLETE" | "INCOMPLETE";

/** A piece of evidence that could not be found: a code, the record it concerns and a plain description. Never a guessed value. */
export interface ProposalReconstructionGap {
  readonly code:
    | "SOURCE_BILL_NOT_FOUND"
    | "SOURCE_BILL_VERSION_NOT_FOUND"
    | "CALCULATION_NOT_FOUND"
    | "CALCULATION_FINGERPRINT_MISMATCH"
    | "CTE_ARCHIVE_NOT_FOUND"
    | "CTE_VERSION_NOT_FOUND"
    | "MARKET_RECORD_NOT_FOUND"
    | "MARKET_RECORD_VERSION_CHANGED"
    | "REGULATORY_VALUE_NOT_FOUND"
    | "REGULATORY_VALUE_CHECKSUM_CHANGED"
    | "COMPANY_PROFILE_NOT_PROVEN";
  readonly reference: string;
  readonly detail: string;
}

export interface ProposalReconstructionBill {
  readonly billId: string;
  readonly versionId: string;
  readonly fileName: string;
  readonly uploadedAt: string;
  /** The bill version as read and approved (fields, structured bill, energy contract), without the PDF. */
  readonly version: BillDocument["versions"][number];
  readonly detailDocument: BillDocument["detailDocument"] | null;
}

export interface ProposalReconstructionCte {
  readonly archiveId: string;
  readonly cteId: string;
  readonly versionId: string;
  /** The CTE version used: the whole approved contract (prices, formulas, validity, pass-through rules). */
  readonly version: CteArchiveVersion;
}

export interface ProposalReconstructionMarketValue {
  readonly recordId: string;
  readonly version: string;
  readonly month: string;
  readonly index: "PUN" | "PSV";
  /** The official monthly record applied (values, F1/F2/F3, source, publication date). */
  readonly record: MarketArchiveRecord["record"];
}

export interface ProposalReconstructionRegulatoryValue {
  readonly regulatoryRecordId: string;
  readonly checksum: string;
  /** The ARERA/Terna value record applied (value, unit, validity, official identifier, source and its SHA-256). */
  readonly record: Record<string, unknown>;
}

export interface ProposalReconstructionCompany {
  readonly profile: Omit<CompanyProfile, "logo">;
  readonly logo: string | null;
  readonly logoSha256: string | null;
}

export interface ProposalReconstructionSnapshot {
  readonly schemaVersion: typeof PROPOSAL_RECONSTRUCTION_SCHEMA_VERSION;
  readonly policyVersion: typeof PROPOSAL_RECONSTRUCTION_POLICY;
  readonly snapshotId: string;
  readonly kind: ProposalReconstructionKind;
  readonly createdAt: string;
  readonly tenantId: string;
  readonly proposalId: string;
  readonly proposalFingerprint: string;
  readonly status: ProposalReconstructionStatus;
  readonly statusLabel: "Ricostruzione completa" | typeof PROPOSAL_RECONSTRUCTION_INCOMPLETE_LABEL;
  readonly gaps: readonly ProposalReconstructionGap[];
  /** The canonical proposal as issued (customer, supply, offer, components, totals, savings, notes, disclaimer). */
  readonly proposal: ProposalCanonicalSnapshot;
  /** The engine result the proposal rests on, with its components, formula inputs and regulatory references. */
  readonly calculation: CalculationResult | null;
  readonly sourceComparison: { readonly comparisonId: string; readonly fingerprint: string } | null;
  readonly bill: ProposalReconstructionBill | null;
  readonly cte: ProposalReconstructionCte | null;
  readonly marketValues: readonly ProposalReconstructionMarketValue[];
  readonly regulatoryValues: readonly ProposalReconstructionRegulatoryValue[];
  readonly company: ProposalReconstructionCompany | null;
  readonly engine: { readonly engineVersion: string | null; readonly calculationSchemaVersion: number | null; readonly proposalSchemaVersion: number };
  readonly integrity: { readonly algorithm: "SHA-256"; readonly contentSha256: string };
}

/** What the customer was shown (scontrino) the first time and every time it changed: kept beside the photograph, never overwritten. */
export interface ProposalPresentationEvidence {
  readonly schemaVersion: typeof PROPOSAL_RECONSTRUCTION_SCHEMA_VERSION;
  readonly kind: "PRESENTATION";
  readonly tenantId: string;
  readonly proposalId: string;
  readonly snapshotId: string;
  readonly recordedAt: string;
  readonly presentation: ProposalPresentation;
  readonly integrity: { readonly algorithm: "SHA-256"; readonly contentSha256: string };
}

export type ProposalSnapshotRecord = ProposalReconstructionSnapshot | ProposalPresentationEvidence;

export interface ProposalReconstructionSources {
  readonly billRepository: { get(tenantId: string, id: string): Promise<BillDocument | null> };
  readonly cteArchiveRepository: { get(tenantId: string, archiveId: string): Promise<CteArchiveRecord | null> };
  readonly marketArchiveRepository: { get(tenantId: string, archiveId: string): Promise<MarketArchiveRecord | null> };
  readonly regulatoryValues: { get(tenantId: string, recordId: string): Promise<TenantRecord<unknown> | null> };
  readonly companyProfiles: { get(tenantId: string, recordId: string): Promise<TenantRecord<CompanyProfile> | null> };
  readonly calculationResults?: { get(tenantId: string, recordId: string): Promise<TenantRecord<{ readonly result?: unknown; readonly fingerprint?: string }> | null> };
  readonly comparisonResults?: { get(tenantId: string, recordId: string): Promise<TenantRecord<{ readonly result?: unknown; readonly fingerprint?: string }> | null> };
  readonly proposalPresentations?: { get(tenantId: string, recordId: string): Promise<TenantRecord<ProposalPresentation> | null> };
}

export type ProposalSnapshotRepository = TenantRecordRepository<ProposalSnapshotRecord>;

function sha256(value: string): string { return createHash("sha256").update(value, "utf8").digest("hex"); }
function withoutIntegrity<T extends { readonly integrity?: unknown; readonly snapshotId?: unknown }>(value: T, dropId: boolean): Record<string, unknown> {
  const copy = { ...value } as Record<string, unknown>;
  delete copy.integrity;
  if (dropId) delete copy.snapshotId;
  return copy;
}
function missing<T>(): T | null { return null; }
async function safely<T>(read: () => Promise<T | null>): Promise<T | null> { try { return await read(); } catch { return missing<T>(); } }

/** The record id of a proposal's photograph: one per proposal. */
export function proposalSnapshotRecordId(proposalId: string): string { return `snapshot_${proposalId}`; }
function presentationEvidenceRecordId(proposalId: string, contentSha256: string): string { return `presentation_${proposalId}_${contentSha256.slice(0, 16)}`; }

async function readCalculation(sources: ProposalReconstructionSources, proposal: ProposalCanonicalSnapshot, provided: CalculationResult | null): Promise<CalculationResult | null> {
  if (provided) return provided;
  const calculationId = proposal.selectedResult.calculationId;
  const stored = sources.calculationResults ? await safely(() => sources.calculationResults!.get(proposal.tenantId, calculationId)) : null;
  const direct = stored?.payload?.result as CalculationResult | undefined;
  if (direct && direct.calculationId === calculationId) return direct;
  if (!proposal.sourceComparison || !sources.comparisonResults) return null;
  const comparison = await safely(() => sources.comparisonResults!.get(proposal.tenantId, proposal.sourceComparison!.comparisonId));
  const result = comparison?.payload?.result as ComparisonResult | undefined;
  if (!result || result.fingerprint !== proposal.sourceComparison.fingerprint || !Array.isArray(result.results)) return null;
  return result.results.find((candidate) => candidate.calculationId === calculationId) ?? null;
}

/**
 * Builds the photograph of a proposal from the records that exist now. Nothing is written and nothing is guessed: every
 * record that is missing, or that changed since the proposal (other version or checksum), becomes a gap.
 */
export async function buildProposalReconstruction(input: {
  readonly sources: ProposalReconstructionSources;
  readonly proposal: ProposalCanonicalSnapshot;
  readonly kind: ProposalReconstructionKind;
  readonly now: string;
  /** The engine result just used to generate the proposal (at generation); historical recovery reads it from the archive. */
  readonly calculation?: CalculationResult | null;
}): Promise<ProposalReconstructionSnapshot> {
  const { sources, kind, now } = input;
  const proposal = assertProposalSnapshot(input.proposal, input.proposal.tenantId);
  const tenantId = proposal.tenantId;
  const gaps: ProposalReconstructionGap[] = [];

  let calculation = await readCalculation(sources, proposal, input.calculation ?? null);
  if (!calculation) gaps.push({ code: "CALCULATION_NOT_FOUND", reference: proposal.selectedResult.calculationId, detail: "Il calcolo del motore usato dalla proposta non è più presente in archivio." });
  else if (calculation.fingerprint !== proposal.calculationFingerprint || calculation.calculationId !== proposal.selectedResult.calculationId || calculation.tenantId !== tenantId) {
    gaps.push({ code: "CALCULATION_FINGERPRINT_MISMATCH", reference: calculation.calculationId, detail: "Il calcolo trovato non corrisponde all'impronta registrata nella proposta: non viene usato." });
    calculation = null;
  }

  let bill: ProposalReconstructionBill | null = null;
  if (proposal.sourceBill) {
    const document = await safely(() => sources.billRepository.get(tenantId, proposal.sourceBill!.billId));
    const version = document && document.tenantId === tenantId ? document.versions.find((item) => item.versionId === proposal.sourceBill!.version) : undefined;
    if (!document || document.tenantId !== tenantId) gaps.push({ code: "SOURCE_BILL_NOT_FOUND", reference: proposal.sourceBill.billId, detail: "La bolletta d'origine non è più presente: i dati letti non sono disponibili." });
    else if (!version) gaps.push({ code: "SOURCE_BILL_VERSION_NOT_FOUND", reference: `${proposal.sourceBill.billId}@${proposal.sourceBill.version}`, detail: "La versione della bolletta usata dalla proposta non è più presente." });
    else bill = { billId: document.id, versionId: version.versionId, fileName: document.fileName, uploadedAt: document.createdAt, version: structuredClone(version), detailDocument: document.detailDocument ? structuredClone(document.detailDocument) : null };
  }

  let cte: ProposalReconstructionCte | null = null;
  const archive = await safely(() => sources.cteArchiveRepository.get(tenantId, proposal.cte.archiveId));
  if (!archive || archive.tenantId !== tenantId) gaps.push({ code: "CTE_ARCHIVE_NOT_FOUND", reference: proposal.cte.archiveId, detail: "La CTE usata non è più presente in archivio." });
  else {
    const version = archive.versions.find((item) => item.versionId === proposal.cte.versionId);
    if (!version) gaps.push({ code: "CTE_VERSION_NOT_FOUND", reference: `${proposal.cte.archiveId}@${proposal.cte.versionId}`, detail: "La versione della CTE usata non è più presente." });
    else cte = { archiveId: archive.archiveId, cteId: archive.cteId, versionId: version.versionId, version: structuredClone(version) };
  }

  const marketValues: ProposalReconstructionMarketValue[] = [];
  for (const reference of proposal.marketData) {
    const record = await safely(() => sources.marketArchiveRepository.get(tenantId, reference.recordId));
    const stored = record && record.tenantId === tenantId ? record.record as unknown as { readonly version?: unknown } : null;
    if (!record || !stored) gaps.push({ code: "MARKET_RECORD_NOT_FOUND", reference: `${reference.recordId}@${reference.version}`, detail: `Il valore ${reference.index} di ${reference.month} usato non è più presente.` });
    else if (String(stored.version) !== reference.version) gaps.push({ code: "MARKET_RECORD_VERSION_CHANGED", reference: `${reference.recordId}@${reference.version}`, detail: `Il valore ${reference.index} di ${reference.month} in archivio è ora la versione ${String(stored.version)}: la versione usata non è più disponibile.` });
    else marketValues.push({ recordId: reference.recordId, version: reference.version, month: reference.month, index: reference.index, record: structuredClone(record.record) });
  }

  const regulatoryValues: ProposalReconstructionRegulatoryValue[] = [];
  for (const reference of calculation?.regulatoryData?.references ?? []) {
    if (regulatoryValues.some((item) => item.regulatoryRecordId === reference.regulatoryRecordId)) continue;
    const stored = await safely(() => sources.regulatoryValues.get(tenantId, reference.regulatoryRecordId));
    const payload = stored?.payload as Record<string, unknown> | undefined;
    if (!payload) gaps.push({ code: "REGULATORY_VALUE_NOT_FOUND", reference: reference.regulatoryRecordId, detail: `Il valore ufficiale ${reference.componentCode} usato non è più presente in archivio (resta il valore registrato nel calcolo).` });
    else if (payload.checksum !== reference.checksum) gaps.push({ code: "REGULATORY_VALUE_CHECKSUM_CHANGED", reference: reference.regulatoryRecordId, detail: `Il valore ufficiale ${reference.componentCode} in archivio è cambiato dopo la proposta (resta il valore registrato nel calcolo).` });
    else regulatoryValues.push({ regulatoryRecordId: reference.regulatoryRecordId, checksum: reference.checksum, record: structuredClone(payload) });
  }

  // The company data and logo are photographed at generation. Afterwards (historical recovery) the current profile proves
  // what was used only if it has not changed since the proposal day; otherwise it is kept as evidence but marked unproven.
  let company: ProposalReconstructionCompany | null = null;
  const profile = (await safely(() => sources.companyProfiles.get(tenantId, COMPANY_PROFILE_RECORD_ID)))?.payload ?? null;
  if (profile) {
    const { logo, ...rest } = profile;
    company = { profile: structuredClone(rest), logo: logo ?? null, logoSha256: logo ? sha256(logo) : null };
    if (kind === "HISTORICAL_RECOVERY" && profile.updatedAt.slice(0, 10) >= proposal.generatedAt.slice(0, 10)) {
      gaps.push({ code: "COMPANY_PROFILE_NOT_PROVEN", reference: COMPANY_PROFILE_RECORD_ID, detail: `I dati aziendali e il logo sono stati modificati il ${profile.updatedAt.slice(0, 10)}, non prima della proposta: non è dimostrabile che siano quelli usati. Sono conservati come evidenza.` });
    }
  }

  const status: ProposalReconstructionStatus = gaps.length === 0 ? "COMPLETE" : "INCOMPLETE";
  const body = {
    schemaVersion: PROPOSAL_RECONSTRUCTION_SCHEMA_VERSION,
    policyVersion: PROPOSAL_RECONSTRUCTION_POLICY,
    kind,
    createdAt: now,
    tenantId,
    proposalId: proposal.proposalId,
    proposalFingerprint: proposal.proposalFingerprint,
    status,
    statusLabel: status === "COMPLETE" ? "Ricostruzione completa" as const : PROPOSAL_RECONSTRUCTION_INCOMPLETE_LABEL,
    gaps,
    proposal: structuredClone(proposal),
    calculation: calculation ? structuredClone(calculation) : null,
    sourceComparison: proposal.sourceComparison ? { ...proposal.sourceComparison } : null,
    bill,
    cte,
    marketValues,
    regulatoryValues,
    company,
    engine: { engineVersion: calculation ? String(calculation.engineVersion) : null, calculationSchemaVersion: calculation ? calculation.schemaVersion : null, proposalSchemaVersion: proposal.schemaVersion },
  };
  const contentSha256 = sha256(canonical(body));
  return { ...body, snapshotId: `snapshot_${contentSha256.slice(0, 32)}`, integrity: { algorithm: "SHA-256", contentSha256 } };
}

export interface ProposalReconstructionCheck {
  readonly integrity: "VALID" | "ALTERED";
  readonly reproducible: boolean;
  readonly issues: readonly string[];
}

/**
 * Checks a stored photograph: the hash over its content, the proposal's own fingerprint, and that the proposal can be
 * rebuilt from the photograph alone (engine result with the same fingerprint and components, totals equal to the sum of the
 * components, every PUN/PSV and ARERA/Terna value cited present with the same version and checksum).
 */
export function verifyProposalReconstruction(snapshot: ProposalReconstructionSnapshot): ProposalReconstructionCheck {
  const issues: string[] = [];
  const expected = sha256(canonical(withoutIntegrity(snapshot, true)));
  const altered = snapshot.integrity?.algorithm !== "SHA-256" || snapshot.integrity.contentSha256 !== expected || snapshot.snapshotId !== `snapshot_${expected.slice(0, 32)}`;
  if (altered) issues.push("SNAPSHOT_HASH_MISMATCH");
  try { assertProposalSnapshot(snapshot.proposal, snapshot.tenantId); } catch (error) { issues.push(error instanceof Error ? error.message : "PROPOSAL_SNAPSHOT_INVALID"); }
  if (snapshot.proposal.proposalId !== snapshot.proposalId || snapshot.proposal.proposalFingerprint !== snapshot.proposalFingerprint) issues.push("PROPOSAL_IDENTITY_MISMATCH");
  const calculation = snapshot.calculation;
  if (!calculation) issues.push("CALCULATION_MISSING");
  else {
    if (calculation.fingerprint !== snapshot.proposal.calculationFingerprint) issues.push("CALCULATION_FINGERPRINT_MISMATCH");
    if (canonical(calculation.components) !== canonical(snapshot.proposal.components)) issues.push("COMPONENTS_MISMATCH");
    for (const reference of calculation.regulatoryData?.references ?? []) {
      const stored = snapshot.regulatoryValues.find((item) => item.regulatoryRecordId === reference.regulatoryRecordId);
      if (!stored || stored.checksum !== reference.checksum || stored.record.checksum !== reference.checksum) issues.push(`REGULATORY_VALUE_MISSING:${reference.regulatoryRecordId}`);
    }
  }
  const total = snapshot.proposal.components.reduce((sum, component) => sum + (component.sign === "DISCOUNT" ? -component.amount.minorUnits : component.amount.minorUnits), 0);
  if (total !== snapshot.proposal.comparisonCost.minorUnits) issues.push("TOTAL_MISMATCH");
  for (const reference of snapshot.proposal.marketData) {
    const stored = snapshot.marketValues.find((item) => item.recordId === reference.recordId && item.version === reference.version);
    if (!stored) issues.push(`MARKET_VALUE_MISSING:${reference.recordId}@${reference.version}`);
  }
  if (snapshot.proposal.sourceBill && !snapshot.bill) issues.push("SOURCE_BILL_DATA_MISSING");
  if (!snapshot.cte) issues.push("CTE_VERSION_MISSING");
  if (snapshot.status === "COMPLETE" && snapshot.gaps.length > 0) issues.push("STATUS_INCONSISTENT");
  return { integrity: altered ? "ALTERED" : "VALID", reproducible: issues.length === 0, issues };
}

/** Reads and checks a stored record as a photograph; anything else is refused. */
export function parseProposalReconstruction(value: unknown, tenantId: string): ProposalReconstructionSnapshot {
  const item = value as ProposalReconstructionSnapshot | null;
  if (!item || typeof item !== "object" || item.schemaVersion !== PROPOSAL_RECONSTRUCTION_SCHEMA_VERSION || item.tenantId !== tenantId || typeof item.proposalId !== "string" || !item.integrity) throw new Error("PROPOSAL_RECONSTRUCTION_INVALID");
  return item;
}

/**
 * Writes the photograph once. If the proposal already has one, the stored one is kept and returned unchanged (never a
 * silent rewrite), whatever the new content: a regenerated identical proposal reuses it.
 */
export async function storeProposalReconstruction(repository: ProposalSnapshotRepository, snapshot: ProposalReconstructionSnapshot): Promise<{ readonly snapshot: ProposalReconstructionSnapshot; readonly created: boolean }> {
  const recordId = proposalSnapshotRecordId(snapshot.proposalId);
  const existing = await repository.get(snapshot.tenantId, recordId);
  if (existing) return { snapshot: parseProposalReconstruction(existing.payload, snapshot.tenantId), created: false };
  try {
    await repository.append({ tenantId: snapshot.tenantId, recordId, payload: snapshot, idempotencyKey: snapshot.integrity.contentSha256, now: snapshot.createdAt });
    return { snapshot, created: true };
  } catch (error) {
    const raced = await repository.get(snapshot.tenantId, recordId).catch(() => null);
    if (raced) return { snapshot: parseProposalReconstruction(raced.payload, snapshot.tenantId), created: false };
    throw error;
  }
}

export async function readProposalReconstruction(repository: ProposalSnapshotRepository, tenantId: string, proposalId: string): Promise<ProposalReconstructionSnapshot | null> {
  const record = await repository.get(tenantId, proposalSnapshotRecordId(proposalId));
  return record ? parseProposalReconstruction(record.payload, tenantId) : null;
}

/**
 * Keeps what the customer was shown (scontrino) beside the photograph: each different presentation is a new record, an
 * identical one is not repeated, none is ever overwritten.
 */
export async function recordPresentationEvidence(repository: ProposalSnapshotRepository, input: { readonly tenantId: string; readonly proposalId: string; readonly presentation: ProposalPresentation; readonly now: string }): Promise<ProposalPresentationEvidence | null> {
  const snapshot = await readProposalReconstruction(repository, input.tenantId, input.proposalId);
  if (!snapshot) return null;
  const body = { schemaVersion: PROPOSAL_RECONSTRUCTION_SCHEMA_VERSION, kind: "PRESENTATION" as const, tenantId: input.tenantId, proposalId: input.proposalId, snapshotId: snapshot.snapshotId, presentation: structuredClone(input.presentation) };
  const contentSha256 = fingerprint(body);
  const recordId = presentationEvidenceRecordId(input.proposalId, contentSha256);
  const existing = await repository.get(input.tenantId, recordId);
  if (existing) return existing.payload as ProposalPresentationEvidence;
  const evidence: ProposalPresentationEvidence = { ...body, recordedAt: input.now, integrity: { algorithm: "SHA-256", contentSha256 } };
  try { await repository.append({ tenantId: input.tenantId, recordId, payload: evidence, idempotencyKey: contentSha256, now: input.now }); } catch (error) {
    const raced = await repository.get(input.tenantId, recordId).catch(() => null);
    if (!raced) throw error;
  }
  return evidence;
}

/** The company data to print on a proposal: the photographed ones when the proposal has a photograph, else the current ones. */
export function companyProfileForProposal(snapshot: ProposalReconstructionSnapshot | null, current: CompanyProfile | null): CompanyProfile | null {
  if (!snapshot?.company) return current;
  return { ...snapshot.company.profile, logo: snapshot.company.logo };
}

export interface RetentionHold {
  readonly collection: "bills" | "cte-archives" | "market-archives" | "regulatory-values" | "comparisons" | "calculations" | "proposals" | "proposal-snapshots";
  readonly recordId: string;
  readonly reason: string;
}

/**
 * Tony (13/12/2026, D4 + D5): records that a future cleanup must never delete because of proposals. Proposals and their
 * photographs are always held (no retention period defined yet). The records a proposal cites stay held while the
 * proposal has no photograph, or only an incomplete one; a complete photograph releases them.
 */
export function proposalRetentionHolds(proposals: readonly ProposalCanonicalSnapshot[], snapshots: ReadonlyMap<string, ProposalReconstructionSnapshot>): readonly RetentionHold[] {
  const holds: RetentionHold[] = [];
  for (const proposal of proposals) {
    holds.push({ collection: "proposals", recordId: proposal.proposalId, reason: "PROPOSAL_RETENTION_PERIOD_NOT_DEFINED" });
    const snapshot = snapshots.get(proposal.proposalId) ?? null;
    if (snapshot) holds.push({ collection: "proposal-snapshots", recordId: proposalSnapshotRecordId(proposal.proposalId), reason: "PROPOSAL_RETENTION_PERIOD_NOT_DEFINED" });
    const complete = snapshot !== null && snapshot.status === "COMPLETE" && verifyProposalReconstruction(snapshot).reproducible;
    if (complete) continue;
    const reason = snapshot ? `CITED_BY_INCOMPLETE_PROPOSAL_RECONSTRUCTION:${proposal.proposalId}` : `CITED_BY_PROPOSAL_WITHOUT_RECONSTRUCTION:${proposal.proposalId}`;
    if (proposal.sourceBill) holds.push({ collection: "bills", recordId: proposal.sourceBill.billId, reason });
    holds.push({ collection: "cte-archives", recordId: proposal.cte.archiveId, reason });
    if (proposal.sourceComparison) holds.push({ collection: "comparisons", recordId: proposal.sourceComparison.comparisonId, reason });
    holds.push({ collection: "calculations", recordId: proposal.selectedResult.calculationId, reason });
    for (const market of proposal.marketData) holds.push({ collection: "market-archives", recordId: market.recordId, reason });
    for (const reference of snapshot?.calculation?.regulatoryData?.references ?? []) holds.push({ collection: "regulatory-values", recordId: reference.regulatoryRecordId, reason });
  }
  return holds;
}
