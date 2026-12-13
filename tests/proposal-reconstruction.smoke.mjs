// Tony (13/12/2026, piano di conservazione v3, D5 «priorità assoluta»): each commercial proposal keeps an autonomous,
// append-only photograph of the data used (bill readings, CTE version, components, official values with sources and
// versions, engine, company data and logo), with id, date, version and SHA-256; historical proposals are photographed
// without inventing anything («Ricostruzione incompleta» with the evidence found); records cited stay held.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { syntheticGasCte } from "../app/lib/cte/synthetic-fixtures.ts";
import { createCteArchive } from "../app/lib/cte/archive/service.ts";
import { LocalCteArchiveRepository } from "../app/lib/cte/archive/repository.ts";
import { parseSimulationRequest } from "../app/lib/calculation/input.ts";
import { compareApprovedOffers } from "../app/lib/comparison/service.ts";
import { syntheticGasPsv } from "../app/lib/energy/synthetic-fixtures.ts";
import { createMarketArchive } from "../app/lib/market/service.ts";
import { LocalMarketArchiveRepository } from "../app/lib/market/repository.ts";
import { LocalFilesystemAdapter } from "../app/lib/persistence/local.ts";
import { generateProposal } from "../app/lib/proposal/service.ts";
import { resolveAuthoritativeProposalInput } from "../app/lib/proposal/server.ts";
import { fingerprint } from "../app/lib/proposal/integrity.ts";
import {
  buildProposalReconstruction, companyProfileForProposal, proposalRetentionHolds, proposalSnapshotRecordId, readProposalReconstruction,
  recordPresentationEvidence, storeProposalReconstruction, verifyProposalReconstruction, PROPOSAL_RECONSTRUCTION_INCOMPLETE_LABEL,
} from "../app/lib/proposal/reconstruction.ts";
import { photographNewProposal, recoverHistoricalProposalReconstruction } from "../app/lib/proposal/reconstruction-server.ts";

const tenant = "tenant_proposal-reconstruction";
const otherTenant = "tenant_proposal-reconstruction-other";
const TODAY = "2026-02-10";
const NOW = "2026-02-10T09:00:00.000Z";
const approval = { status: "APPROVED", reviewer: "reconstruction-smoke", reviewedAt: "2026-01-02T00:00:00.000Z", decisionId: "reconstruction-smoke-approval" };
const LOGO_A = "data:image/jpeg;base64,QUFBQQ==";
const LOGO_B = "data:image/jpeg;base64,QkJCQg==";

function gasRequest() {
  return parseSimulationRequest({
    schemaVersion: 1, tenantId: tenant, vector: "GAS", calculationDate: "2026-01-15",
    supplyPeriod: { periodStart: "2026-01-01", periodEnd: "2026-02-01" }, customerCategory: "NON_RESIDENTIAL", currency: "EUR", taxTreatment: "EXCLUDED",
    consumption: { basis: "PERIOD", unit: "SMC", smc: 100, correctionCoefficient: { required: true, value: 1.02 } },
  }, tenant);
}
function offerOf(calculation) {
  const { archiveId, cteId, versionId, version, supplier, offerCode } = calculation.sourceCte;
  return { archiveId, cteId, versionId, version, supplier, offerCode };
}
function profile(logo, updatedAt) {
  return { name: "Azienda Prova Srl", address: "Via Roma 1, Milano", vatNumber: "IT00000000000", phone: "0200000000", email: "info@example.invalid", website: "example.invalid", logo, updatedAt };
}
function withPayloadChange(proposal, change) {
  const payload = { ...structuredClone(proposal), ...change };
  delete payload.proposalId; delete payload.proposalFingerprint;
  const proposalFingerprint = fingerprint(payload);
  return { ...payload, proposalId: `proposal_${proposalFingerprint.slice(0, 32)}`, proposalFingerprint };
}

const root = await mkdtemp(path.join(os.tmpdir(), "proposal-reconstruction-"));
try {
  const cteArchiveRepository = new LocalCteArchiveRepository(path.join(root, "cte"));
  const marketArchiveRepository = new LocalMarketArchiveRepository(path.join(root, "market"));
  const local = new LocalFilesystemAdapter(path.join(root, "records"));
  const repositories = {
    cteArchiveRepository, marketArchiveRepository,
    billRepository: { get: async () => null },
    regulatoryValues: local.collection("regulatory-values"), approvalDomains: {}, regulatoryRefreshState: {},
    calculationResults: local.collection("calculations"), comparisonResults: local.collection("comparisons"),
    companyProfiles: local.collection("company-profiles"), proposals: local.collection("proposals"),
    proposalSnapshots: local.collection("proposal-snapshots"),
  };
  await repositories.companyProfiles.put({ tenantId: tenant, recordId: "profile", payload: profile(LOGO_A, "2026-01-05T10:00:00.000Z"), now: "2026-01-05T10:00:00.000Z" });

  const archive = await createCteArchive(cteArchiveRepository, { tenantId: tenant, contract: { ...structuredClone(syntheticGasCte), tenantId: tenant, approval }, now: "2026-01-02T00:00:00.000Z", actor: "RECONSTRUCTION_SMOKE" });
  await createMarketArchive(marketArchiveRepository, { tenantId: tenant, record: { ...structuredClone(syntheticGasPsv), tenantId: tenant, recordId: "psv-reconstruction-2026-01", month: "2026-01", effectiveFrom: "2026-01-01", effectiveTo: "2026-02-01", publicationDate: "2026-02-01", approval }, now: "2026-01-02T00:00:00.000Z", actor: "RECONSTRUCTION_SMOKE" });
  const comparison = await compareApprovedOffers(cteArchiveRepository, marketArchiveRepository, gasRequest());
  await repositories.comparisonResults.put({ tenantId: tenant, recordId: comparison.comparisonId, payload: { comparisonId: comparison.comparisonId, fingerprint: comparison.fingerprint, result: comparison }, idempotencyKey: comparison.fingerprint });
  const selected = comparison.results[0];
  assert.ok(selected);
  assert.equal(selected.sourceCte.archiveId, archive.archiveId);
  const trusted = await resolveAuthoritativeProposalInput(repositories, {
    schemaVersion: 1, tenantId: tenant, sourceType: "COMPARISON", comparisonId: comparison.comparisonId, comparisonFingerprint: comparison.fingerprint,
    selectedCalculationId: selected.calculationId, selectedOffer: offerOf(selected),
    customer: { customerId: "customer-reconstruction", category: "NON_RESIDENTIAL" }, supply: { supplyId: "supply-reconstruction", pdr: "PDR-RECONSTRUCTION" },
    proposalIssueDate: "2026-01-16", offerValidity: { periodStart: "2026-01-01", periodEnd: "2026-12-31" }, requestedExportFormat: "PDF",
  }, tenant, "COMPARISON", undefined, TODAY);
  const proposal = generateProposal(trusted, tenant, "COMPARISON");
  assert.ok(proposal.marketData.length > 0, "the GAS offer uses the PSV of the month");

  // 1–5. New proposal: complete photograph with id, date, version, hash; CTE version, components, official values, engine, company and logo.
  const snapshot = await photographNewProposal(repositories, proposal, trusted, NOW);
  assert.equal(snapshot.status, "COMPLETE");
  assert.equal(snapshot.statusLabel, "Ricostruzione completa");
  assert.deepEqual(snapshot.gaps, []);
  assert.equal(snapshot.kind, "AT_GENERATION");
  assert.equal(snapshot.createdAt, NOW);
  assert.equal(snapshot.policyVersion, "PROPOSAL_RECONSTRUCTION_V1");
  assert.match(snapshot.integrity.contentSha256, /^[a-f0-9]{64}$/);
  assert.equal(snapshot.snapshotId, `snapshot_${snapshot.integrity.contentSha256.slice(0, 32)}`);
  assert.equal(snapshot.proposalFingerprint, proposal.proposalFingerprint);
  assert.equal(snapshot.calculation.fingerprint, proposal.calculationFingerprint);
  assert.deepEqual(snapshot.calculation.components, proposal.components);
  assert.equal(snapshot.cte.versionId, proposal.cte.versionId);
  assert.ok(snapshot.cte.version.contract, "the whole approved CTE contract is kept");
  assert.equal(snapshot.marketValues.length, proposal.marketData.length);
  assert.equal(snapshot.marketValues[0].recordId, "psv-reconstruction-2026-01");
  assert.equal(snapshot.engine.engineVersion, String(selected.engineVersion));
  assert.equal(snapshot.company.logo, LOGO_A);
  assert.equal(snapshot.company.profile.name, "Azienda Prova Srl");
  assert.equal(snapshot.sourceComparison.comparisonId, comparison.comparisonId);
  assert.deepEqual(verifyProposalReconstruction(snapshot), { integrity: "VALID", reproducible: true, issues: [] });
  const stored = await readProposalReconstruction(repositories.proposalSnapshots, tenant, proposal.proposalId);
  assert.deepEqual(stored, snapshot);

  // 4. Consultable and reproducible after the operational sources are gone: the photograph alone passes the check.
  const sourcesGone = { ...repositories, cteArchiveRepository: { get: async () => null }, marketArchiveRepository: { get: async () => null }, comparisonResults: { get: async () => null } };
  assert.deepEqual(verifyProposalReconstruction(await readProposalReconstruction(sourcesGone.proposalSnapshots, tenant, proposal.proposalId)), { integrity: "VALID", reproducible: true, issues: [] });

  // 3 + 6. The company changes its logo afterwards: the photograph keeps the old one, regenerating does not rewrite it.
  await repositories.companyProfiles.put({ tenantId: tenant, recordId: "profile", payload: profile(LOGO_B, "2026-02-11T10:00:00.000Z"), expectedVersion: 1, now: "2026-02-11T10:00:00.000Z" });
  const again = await photographNewProposal(repositories, proposal, trusted, "2026-02-12T09:00:00.000Z");
  assert.deepEqual(again, snapshot, "an existing photograph is returned unchanged");
  assert.equal(companyProfileForProposal(again, profile(LOGO_B, "2026-02-11T10:00:00.000Z")).logo, LOGO_A, "the PDF prints the photographed logo");
  assert.equal(companyProfileForProposal(null, profile(LOGO_B, "2026-02-11T10:00:00.000Z")).logo, LOGO_B, "without a photograph the current profile is used, as before");
  await assert.rejects(() => repositories.proposalSnapshots.append({ tenantId: tenant, recordId: proposalSnapshotRecordId(proposal.proposalId), payload: { ...snapshot, status: "INCOMPLETE" } }), /PERSISTENCE_APPEND_ONLY_CONFLICT/);

  // 6. Any change to a stored photograph is detected.
  const tampered = structuredClone(snapshot);
  tampered.proposal.components[0].amount.minorUnits += 1;
  assert.equal(verifyProposalReconstruction(tampered).integrity, "ALTERED");
  assert.equal(verifyProposalReconstruction(tampered).reproducible, false);
  const relabelled = { ...structuredClone(snapshot), company: { ...snapshot.company, logo: LOGO_B } };
  assert.equal(verifyProposalReconstruction(relabelled).integrity, "ALTERED");

  // Presentation shown to the customer: kept append-only, identical ones not repeated.
  const presentation = { customerName: "Cliente Prova", supplyLabel: "PDR", billSupplier: "Altro", billOfferName: "", offerSupplier: selected.sourceCte.supplier, offerName: "Offerta", offerCode: selected.sourceCte.offerCode, periodLabel: "Gennaio 2026", consumptionLabel: "100 Smc", taxesIncluded: false, sameOffer: false, currentTotal: null, offerTotal: null, savings: null, savingsPercent: null, annualSaving: null, annualCurrent: null, annualBasisLabel: "", validUntil: null, rows: [], comparison: [], excluded: [] };
  await recordPresentationEvidence(repositories.proposalSnapshots, { tenantId: tenant, proposalId: proposal.proposalId, presentation, now: NOW });
  await recordPresentationEvidence(repositories.proposalSnapshots, { tenantId: tenant, proposalId: proposal.proposalId, presentation, now: "2026-02-11T09:00:00.000Z" });
  await recordPresentationEvidence(repositories.proposalSnapshots, { tenantId: tenant, proposalId: proposal.proposalId, presentation: { ...presentation, customerName: "Cliente Prova Due" }, now: "2026-02-12T09:00:00.000Z" });
  const records = await repositories.proposalSnapshots.list(tenant);
  assert.equal(records.filter((record) => record.payload.kind === "PRESENTATION").length, 2);

  // Tenant isolation: another company cannot read the photograph.
  assert.equal(await readProposalReconstruction(repositories.proposalSnapshots, otherTenant, proposal.proposalId), null);

  // 1. A new proposal whose official value changed version cannot be photographed completely: it is refused.
  const changedMarket = { ...repositories, proposalSnapshots: local.collection("proposal-snapshots-changed"), marketArchiveRepository: { get: async (tenantId, id) => { const record = await marketArchiveRepository.get(tenantId, id); return record ? { ...record, record: { ...record.record, version: "2" } } : null; } } };
  await assert.rejects(() => photographNewProposal(changedMarket, proposal, trusted, NOW), /PROPOSAL_RECONSTRUCTION_INCOMPLETE/);
  assert.deepEqual(await changedMarket.proposalSnapshots.list(tenant), [], "nothing is written for a refused proposal");

  // 7–8. Historical proposal: the bill was deleted and the calculation is not archived any more. Nothing is invented.
  const historical = withPayloadChange(proposal, { sourceBill: { billId: "bill-deleted", version: "v-1" } });
  await repositories.proposals.put({ tenantId: tenant, recordId: historical.proposalId, payload: { proposalId: historical.proposalId, proposalFingerprint: historical.proposalFingerprint, proposal: historical }, idempotencyKey: historical.proposalFingerprint });
  const proposalPresentations = local.collection("proposal-presentations");
  await proposalPresentations.put({ tenantId: tenant, recordId: historical.proposalId, payload: { ...presentation, customerName: "Cliente Storico" } });
  const historicalRepositories = { ...repositories, proposalPresentations, comparisonResults: { get: async () => null } };
  const dryRun = await recoverHistoricalProposalReconstruction(historicalRepositories, tenant, historical.proposalId, { now: NOW });
  assert.equal(dryRun.written, false);
  assert.equal(await readProposalReconstruction(repositories.proposalSnapshots, tenant, historical.proposalId), null, "the dry run writes nothing");
  assert.equal(dryRun.snapshot.status, "INCOMPLETE");
  assert.equal(dryRun.snapshot.statusLabel, PROPOSAL_RECONSTRUCTION_INCOMPLETE_LABEL);
  assert.deepEqual(dryRun.snapshot.gaps.map((gap) => gap.code).sort(), ["CALCULATION_NOT_FOUND", "COMPANY_PROFILE_NOT_PROVEN", "SOURCE_BILL_NOT_FOUND"]);
  assert.equal(dryRun.snapshot.bill, null);
  assert.equal(dryRun.snapshot.calculation, null);
  assert.ok(dryRun.snapshot.cte, "the evidence still available (CTE version) is kept");
  assert.equal(dryRun.snapshot.marketValues.length, 1);
  assert.equal(dryRun.check.integrity, "VALID");
  assert.equal(dryRun.check.reproducible, false);
  assert.ok(dryRun.check.issues.includes("SOURCE_BILL_DATA_MISSING"));
  const written = await recoverHistoricalProposalReconstruction(historicalRepositories, tenant, historical.proposalId, { write: true, now: NOW });
  assert.equal(written.written, true);
  assert.equal(written.presentationFound, true);
  const historicalEvidence = (await repositories.proposalSnapshots.list(tenant)).filter((record) => record.payload.kind === "PRESENTATION" && record.payload.proposalId === historical.proposalId);
  assert.equal(historicalEvidence.length, 1, "the scontrino found is kept as evidence beside the historical photograph");
  assert.equal(historicalEvidence[0].payload.presentation.customerName, "Cliente Storico");
  const rerun = await recoverHistoricalProposalReconstruction(repositories, tenant, historical.proposalId, { write: true, now: "2026-03-01T00:00:00.000Z" });
  assert.equal(rerun.alreadyPhotographed, true);
  assert.deepEqual(rerun.snapshot, written.snapshot, "a historical photograph is never rewritten, even when more evidence appears later");

  // Bill data are photographed when the bill exists (readings only, no PDF).
  const billVersion = { versionId: "v-1", versionNumber: 1, status: "APPROVED", fields: { supplier: { value: "Altro" } }, origin: "INGESTION", createdAt: "2026-01-10T00:00:00.000Z", supersedesVersionId: null };
  const withBill = { ...repositories, billRepository: { get: async (tenantId, id) => (tenantId === tenant && id === "bill-deleted" ? { id, tenantId, fileName: "bolletta.pdf", createdAt: "2026-01-10T00:00:00.000Z", versions: [billVersion] } : null) } };
  const billSnapshot = await buildProposalReconstruction({ sources: withBill, proposal: historical, kind: "AT_GENERATION", now: NOW, calculation: selected });
  assert.equal(billSnapshot.status, "COMPLETE");
  assert.equal(billSnapshot.bill.billId, "bill-deleted");
  assert.deepEqual(billSnapshot.bill.version, billVersion);
  assert.equal(Object.hasOwn(billSnapshot.bill, "objectKey"), false);

  // 9. Retention holds: proposals always held; cited records held until the photograph is complete and verified.
  const withoutPhotograph = proposalRetentionHolds([historical], new Map());
  assert.ok(withoutPhotograph.some((hold) => hold.collection === "bills" && hold.recordId === "bill-deleted"));
  assert.ok(withoutPhotograph.some((hold) => hold.collection === "cte-archives" && hold.recordId === proposal.cte.archiveId));
  assert.ok(withoutPhotograph.some((hold) => hold.collection === "market-archives" && hold.recordId === "psv-reconstruction-2026-01"));
  const incompleteHolds = proposalRetentionHolds([historical], new Map([[historical.proposalId, written.snapshot]]));
  assert.ok(incompleteHolds.some((hold) => hold.collection === "bills" && hold.reason.startsWith("CITED_BY_INCOMPLETE_PROPOSAL_RECONSTRUCTION")));
  const completeHolds = proposalRetentionHolds([proposal], new Map([[proposal.proposalId, snapshot]]));
  assert.deepEqual(completeHolds.map((hold) => hold.collection).sort(), ["proposal-snapshots", "proposals"]);
  assert.ok(completeHolds.every((hold) => hold.reason === "PROPOSAL_RETENTION_PERIOD_NOT_DEFINED"));
  const tamperedHolds = proposalRetentionHolds([proposal], new Map([[proposal.proposalId, tampered]]));
  assert.ok(tamperedHolds.some((hold) => hold.collection === "cte-archives"), "an altered photograph releases nothing");

  // Store is idempotent and never overwrites, whatever the new content.
  const kept = await storeProposalReconstruction(repositories.proposalSnapshots, { ...snapshot, createdAt: "2027-01-01T00:00:00.000Z" });
  assert.equal(kept.created, false);
  assert.deepEqual(kept.snapshot, snapshot);

  console.log("proposal reconstruction smoke: ok (complete photograph, logo kept, append-only, tamper detection, historical «Ricostruzione incompleta» without invented data, retention holds, tenant isolation)");
} finally {
  await rm(root, { recursive: true, force: true });
}
