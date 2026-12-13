import type { CalculationResult } from "../calculation/types";
import type { ComparisonResult } from "../comparison/types";
import type { RuntimeRepositories } from "../persistence/adapter";
import type { ProposalCanonicalSnapshot } from "./types";
import type { ProposalReconstructionCheck, ProposalReconstructionSnapshot, ProposalReconstructionSources, ProposalSnapshotRepository } from "./reconstruction";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { buildProposalReconstruction, readProposalReconstruction, recordPresentationEvidence, storeProposalReconstruction, verifyProposalReconstruction } from "./reconstruction.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertProposalSnapshot } from "./service.ts";

type ReconstructionRepositories = Pick<RuntimeRepositories, "billRepository" | "cteArchiveRepository" | "marketArchiveRepository" | "regulatoryValues" | "companyProfiles" | "calculationResults" | "comparisonResults" | "proposals"> & Partial<Pick<RuntimeRepositories, "proposalPresentations">> & { readonly proposalSnapshots: ProposalSnapshotRepository };

function sourcesOf(repositories: ReconstructionRepositories): ProposalReconstructionSources {
  return repositories as unknown as ProposalReconstructionSources;
}

/** The engine result the new proposal was generated from: the trusted calculation, or the selected one of the trusted comparison. */
export function generationCalculation(trustedInput: Record<string, unknown>, proposal: ProposalCanonicalSnapshot): CalculationResult | null {
  const calculation = trustedInput.calculation as CalculationResult | undefined;
  if (calculation && calculation.calculationId === proposal.selectedResult.calculationId) return calculation;
  const comparison = trustedInput.comparison as ComparisonResult | undefined;
  return comparison?.results?.find((candidate) => candidate.calculationId === proposal.selectedResult.calculationId) ?? null;
}

/**
 * Tony (13/12/2026, D5): a new proposal is stored only with its complete photograph. The photograph is written first; if
 * any piece of the data used cannot be photographed the proposal is refused (PROPOSAL_RECONSTRUCTION_INCOMPLETE), so no new
 * proposal is ever issued that could not be rebuilt later.
 */
export async function photographNewProposal(repositories: ReconstructionRepositories, proposal: ProposalCanonicalSnapshot, trustedInput: Record<string, unknown>, now: string = new Date().toISOString()): Promise<ProposalReconstructionSnapshot> {
  const snapshot = await buildProposalReconstruction({ sources: sourcesOf(repositories), proposal, kind: "AT_GENERATION", now, calculation: generationCalculation(trustedInput, proposal) });
  if (snapshot.status !== "COMPLETE" || !verifyProposalReconstruction(snapshot).reproducible) throw new Error("PROPOSAL_RECONSTRUCTION_INCOMPLETE");
  return (await storeProposalReconstruction(repositories.proposalSnapshots, snapshot)).snapshot;
}

export interface HistoricalReconstructionOutcome {
  readonly proposalId: string;
  readonly alreadyPhotographed: boolean;
  readonly written: boolean;
  readonly snapshot: ProposalReconstructionSnapshot;
  readonly check: ProposalReconstructionCheck;
  /** The scontrino found in the archive for this proposal (kept as evidence beside the photograph when written). */
  readonly presentationFound: boolean;
}

/**
 * Tony (13/12/2026, punto 7–8): photographs a proposal issued before this rule from what still exists. With `write: false`
 * (the default) nothing is written: it only reports what the photograph would hold and what is missing. A proposal that
 * already has a photograph keeps it.
 */
export async function recoverHistoricalProposalReconstruction(repositories: ReconstructionRepositories, tenantId: string, proposalId: string, options: { readonly write?: boolean; readonly now?: string } = {}): Promise<HistoricalReconstructionOutcome> {
  const presentation = repositories.proposalPresentations ? (await repositories.proposalPresentations.get(tenantId, proposalId).catch(() => null))?.payload ?? null : null;
  const existing = await readProposalReconstruction(repositories.proposalSnapshots, tenantId, proposalId);
  if (existing) return { proposalId, alreadyPhotographed: true, written: false, snapshot: existing, check: verifyProposalReconstruction(existing), presentationFound: presentation !== null };
  const record = await repositories.proposals.get(tenantId, proposalId);
  if (!record) throw new Error("PROPOSAL_NOT_FOUND");
  const proposal = assertProposalSnapshot((record.payload as { readonly proposal?: unknown }).proposal, tenantId);
  const snapshot = await buildProposalReconstruction({ sources: sourcesOf(repositories), proposal, kind: "HISTORICAL_RECOVERY", now: options.now ?? new Date().toISOString() });
  if (!options.write) return { proposalId, alreadyPhotographed: false, written: false, snapshot, check: verifyProposalReconstruction(snapshot), presentationFound: presentation !== null };
  const stored = await storeProposalReconstruction(repositories.proposalSnapshots, snapshot);
  // The stored scontrino may have been rewritten at each export before 13/12/2026: it is kept as evidence found, with its own date.
  if (presentation) await recordPresentationEvidence(repositories.proposalSnapshots, { tenantId, proposalId, presentation, now: stored.snapshot.createdAt });
  return { proposalId, alreadyPhotographed: !stored.created, written: stored.created, snapshot: stored.snapshot, check: verifyProposalReconstruction(stored.snapshot), presentationFound: presentation !== null };
}
