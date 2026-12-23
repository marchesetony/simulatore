import type { CteValidationRecord } from "../cte/regulatory-check";
import { ARCHIVE_CLEANUP_COLLECTIONS, type ArchiveCleanupCollectionName } from "../archive-cleanup/collections";
import type { CteForcingRecord } from "../eligibility/forcing";
import type { BillLinkRecord, CustomerRecord, SupplyRecord } from "../customers/model";
import type { BillAnalysisRecord } from "../reading/bill-analysis";
import type { CteAssignmentRepository, OrgChainRepository } from "../hierarchy/service";
import type { AccessAccount, AccessDirectory, Company } from "../access/types";
import type { CompanySubscriptionRecord, SeatLedger, SubscriptionHistoryEntry } from "../access/company-contract";
import type { PaymentChainHead, PaymentLedgerEntry } from "../access/company-payments";
import type { CompanyStatusHistoryEntry, CompanyStatusRecord } from "../access/company-status";
import type { CompanyProfile } from "../company/profile";
import type { CommercialDiscountPolicy } from "../company/discount";
import type { ProposalPresentation } from "../proposal/presentation";
import type { ProposalSnapshotRecord } from "../proposal/reconstruction";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { LocalAccessDirectory } from "../access/local-directory.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { withOneOffRepair, type StoredCteReadings } from "../cte/one-off-repair.ts";
import type { BillRepository, DocumentStoragePort } from "../foundation/real-bill";
import type { RegulatoryValueRecord } from "../foundation/regulatory-types.ts";
import type { RegulatoryApprovalDomainState } from "../regulatory-approval-domain.ts";
import type { CteArchiveRepository as DomainCteArchiveRepository } from "../cte/archive/types";
import type { MarketArchiveRepository as DomainMarketArchiveRepository } from "../market/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { LocalBillRepository, LocalDocumentStorage } from "../foundation/real-bill.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { LocalCteArchiveRepository } from "../cte/archive/repository.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { LocalMarketArchiveRepository } from "../market/repository.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { getRuntimeConfig } from "../auth/config.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { LocalFilesystemAdapter } from "./local.ts";
import type { AuditEventRepository, CalculationResultRepository, CommercialProposalRepository, ComparisonResultRepository, DeletableTenantRecordRepository, ExportMetadataRepository, FoundationInvitationRecord, FoundationMembershipRecord, BillIngestionMetadata, NormalizedBillSnapshot, TenantRecordRepository, JobIncidentRecord, JobRunRecord, EligibilityOverrideRepository, BillFeaturePermissionRecord } from "./types";

export interface ProductionStorageAdapter {
  readonly kind: "provider";
  readonly cteArchiveRepository: DomainCteArchiveRepository;
  readonly marketArchiveRepository: DomainMarketArchiveRepository;
  readonly billRepository: BillRepository;
  readonly documentStorage: DocumentStoragePort;
  readonly billIngestionMetadata: TenantRecordRepository<BillIngestionMetadata>;
  readonly normalizedBillSnapshots: TenantRecordRepository<NormalizedBillSnapshot>;
  readonly cteArchives: DeletableTenantRecordRepository<unknown>;
  readonly marketDataArchives: TenantRecordRepository<unknown>;
  readonly regulatoryValues: TenantRecordRepository<RegulatoryValueRecord>;
  readonly approvalDomains: TenantRecordRepository<RegulatoryApprovalDomainState>;
  readonly calculationResults: CalculationResultRepository;
  readonly comparisonResults: ComparisonResultRepository;
  readonly proposals: CommercialProposalRepository;
  readonly exports: ExportMetadataRepository;
  readonly foundationInvitations: DeletableTenantRecordRepository<FoundationInvitationRecord>;
  readonly foundationMemberships: DeletableTenantRecordRepository<FoundationMembershipRecord>;
  readonly billFeaturePermissions: TenantRecordRepository<BillFeaturePermissionRecord>;
  readonly auditEvents: AuditEventRepository;
  readonly eligibilityOverrides?: EligibilityOverrideRepository;
  readonly regulatoryRefreshState: TenantRecordRepository<unknown>;
  readonly regulatoryRefreshRuns: TenantRecordRepository<unknown>;
  readonly marketRefreshState?: TenantRecordRepository<unknown>;
  readonly marketRefreshRuns?: TenantRecordRepository<unknown>;
  readonly marketRefreshLocks?: TenantRecordRepository<unknown>;
  readonly jobRuns: TenantRecordRepository<JobRunRecord>;
  readonly jobIncidents: TenantRecordRepository<JobIncidentRecord>;
  readonly orgChain?: OrgChainRepository;
  readonly cteAssignments?: CteAssignmentRepository;
  readonly companies?: TenantRecordRepository<Company>;
  readonly companyProfiles?: TenantRecordRepository<CompanyProfile>;
  readonly commercialDiscounts?: TenantRecordRepository<CommercialDiscountPolicy>;
  readonly proposalPresentations?: TenantRecordRepository<ProposalPresentation>;
  /** Tony (13/12/2026, D5): the append-only photograph of each proposal and the presentations shown (proposal/reconstruction.ts). */
  readonly proposalSnapshots?: TenantRecordRepository<ProposalSnapshotRecord>;
  readonly accessAccounts?: TenantRecordRepository<AccessAccount>;
  readonly accessDirectory?: AccessDirectory;
  /** Tony (8/12/2026, "GESTIONE ABBONAMENTI"): contract of each company, its append-only history and the seat reservations. */
  readonly companySubscriptions?: TenantRecordRepository<CompanySubscriptionRecord>;
  readonly companySubscriptionHistory?: TenantRecordRepository<SubscriptionHistoryEntry>;
  readonly companySeatLedger?: TenantRecordRepository<SeatLedger>;
  /** Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): periods due, manual receipts and corrections, append only. */
  readonly companyPayments?: TenantRecordRepository<PaymentLedgerEntry>;
  /** Tony (10/12/2026, "INTEGRITÀ STORICO"): number and hash of the last payment entry of each company, and its write lock. */
  readonly companyPaymentHeads?: TenantRecordRepository<PaymentChainHead>;
  /** Tony (12/12/2026, "PASSO 1 — CONTROLLO DI SOSPENSIONE"): operational state of each company and its history. */
  readonly companyStatuses?: TenantRecordRepository<CompanyStatusRecord>;
  readonly companyStatusHistory?: TenantRecordRepository<CompanyStatusHistoryEntry>;
  /** Control Room produttore (Tony, 17/11): alert, esiti dei controlli e documenti ufficiali caricati. */
  readonly officialAlerts?: TenantRecordRepository<unknown>;
  readonly officialChecks?: TenantRecordRepository<unknown>;
  readonly officialDocuments?: TenantRecordRepository<unknown>;
  readonly officialPublications?: TenantRecordRepository<unknown>;
  /** Tony (22/11/2026): reports of the independent official data service, read-only for the Control Room. */
  readonly officialServiceRuns?: TenantRecordRepository<unknown>;
  /** Tony (23/11/2026): leases of the service jobs, read-only, so the Control Room never starts a job that is already running. */
  readonly officialServiceLocks?: TenantRecordRepository<unknown>;
  /** Tony (20/11/2026): one record per offer produced with a forced CTE (who, which authorization, CTE version, customer, POD). */
  readonly cteForcingRecords?: TenantRecordRepository<CteForcingRecord>;
  /** Tony (24/11/2026, "FASE 2: ANAGRAFICA CLIENTI E POD"): customers, POD/PDR with holder history, bill links. */
  readonly customers?: TenantRecordRepository<CustomerRecord>;
  readonly customerSupplies?: TenantRecordRepository<SupplyRecord>;
  readonly customerBillLinks?: TenantRecordRepository<BillLinkRecord>;
  /** Tony (24/11/2026, "ANALISI BOLLETTE"): phase and stop request of each bill analysis. */
  readonly billAnalyses?: TenantRecordRepository<BillAnalysisRecord>;
  /** Tony (22/12/2026, validazione normativa CTE): one record per validation run, per company. */
  readonly cteValidations?: TenantRecordRepository<CteValidationRecord>;
  /** Tony (13/12/2026, «Bonifica archivi»): raw access to one of the collections the archive cleanup reads or touches. */
  readonly archiveCollection?: (name: ArchiveCleanupCollectionName) => DeletableTenantRecordRepository<unknown>;
}


export interface RuntimeRepositories {
  readonly cteArchiveRepository: DomainCteArchiveRepository;
  readonly marketArchiveRepository: DomainMarketArchiveRepository;
  readonly billRepository: BillRepository;
  readonly documentStorage: DocumentStoragePort;
  readonly billIngestionMetadata: TenantRecordRepository<BillIngestionMetadata>;
  readonly normalizedBillSnapshots: TenantRecordRepository<NormalizedBillSnapshot>;
  readonly cteArchives: DeletableTenantRecordRepository<unknown>;
  readonly marketDataArchives: TenantRecordRepository<unknown>;
  readonly regulatoryValues: TenantRecordRepository<RegulatoryValueRecord>;
  readonly approvalDomains: TenantRecordRepository<RegulatoryApprovalDomainState>;
  readonly calculationResults: CalculationResultRepository;
  readonly comparisonResults: ComparisonResultRepository;
  readonly proposals: CommercialProposalRepository;
  readonly exports: ExportMetadataRepository;
  readonly foundationInvitations: DeletableTenantRecordRepository<FoundationInvitationRecord>;
  readonly foundationMemberships: DeletableTenantRecordRepository<FoundationMembershipRecord>;
  readonly billFeaturePermissions: TenantRecordRepository<BillFeaturePermissionRecord>;
  readonly auditEvents: AuditEventRepository;
  readonly eligibilityOverrides: EligibilityOverrideRepository;
  readonly regulatoryRefreshState: TenantRecordRepository<unknown>;
  readonly regulatoryRefreshRuns: TenantRecordRepository<unknown>;
  readonly marketRefreshState: TenantRecordRepository<unknown>;
  readonly marketRefreshRuns: TenantRecordRepository<unknown>;
  readonly marketRefreshLocks: TenantRecordRepository<unknown>;
  readonly jobRuns: TenantRecordRepository<JobRunRecord>;
  readonly jobIncidents: TenantRecordRepository<JobIncidentRecord>;
  readonly orgChain: OrgChainRepository;
  readonly cteAssignments: CteAssignmentRepository;
  readonly companies: TenantRecordRepository<Company>;
  readonly companyProfiles: TenantRecordRepository<CompanyProfile>;
  readonly commercialDiscounts: TenantRecordRepository<CommercialDiscountPolicy>;
  readonly proposalPresentations: TenantRecordRepository<ProposalPresentation>;
  readonly proposalSnapshots: TenantRecordRepository<ProposalSnapshotRecord>;
  readonly accessAccounts: TenantRecordRepository<AccessAccount>;
  readonly accessDirectory: AccessDirectory;
  readonly companySubscriptions: TenantRecordRepository<CompanySubscriptionRecord>;
  readonly companySubscriptionHistory: TenantRecordRepository<SubscriptionHistoryEntry>;
  readonly companySeatLedger: TenantRecordRepository<SeatLedger>;
  readonly companyPayments: TenantRecordRepository<PaymentLedgerEntry>;
  readonly companyPaymentHeads: TenantRecordRepository<PaymentChainHead>;
  readonly companyStatuses: TenantRecordRepository<CompanyStatusRecord>;
  readonly companyStatusHistory: TenantRecordRepository<CompanyStatusHistoryEntry>;
  readonly officialAlerts: TenantRecordRepository<unknown>;
  readonly officialChecks: TenantRecordRepository<unknown>;
  readonly officialDocuments: TenantRecordRepository<unknown>;
  readonly officialPublications: TenantRecordRepository<unknown>;
  readonly officialServiceRuns: TenantRecordRepository<unknown>;
  readonly officialServiceLocks: TenantRecordRepository<unknown>;
  readonly cteForcingRecords: TenantRecordRepository<CteForcingRecord>;
  readonly customers: TenantRecordRepository<CustomerRecord>;
  readonly customerSupplies: TenantRecordRepository<SupplyRecord>;
  readonly customerBillLinks: TenantRecordRepository<BillLinkRecord>;
  readonly billAnalyses: TenantRecordRepository<BillAnalysisRecord>;
  readonly cteValidations: TenantRecordRepository<CteValidationRecord>;
  readonly archiveCollection: (name: ArchiveCleanupCollectionName) => DeletableTenantRecordRepository<unknown>;
}

let productionStorageAdapter: ProductionStorageAdapter | null = null;

/**
 * A provider adapter that predates the commercial chain reads as an empty chain
 * (the behaviour before the chain existed) and refuses every write.
 */
function unavailableHierarchyStore(): DeletableTenantRecordRepository<never> {
  const fail = async (): Promise<never> => { throw new Error("HIERARCHY_STORAGE_UNAVAILABLE"); };
  return { get: async () => null, list: async () => [], put: fail, append: fail, delete: fail };
}
function unavailableAccessDirectory(): AccessDirectory {
  const fail = async (): Promise<never> => { throw new Error("ACCESS_DIRECTORY_UNAVAILABLE"); };
  return { createLogin: fail, linkUser: fail, setMembership: fail, removeLogin: fail, loginFor: fail, verifyPassword: fail, setPassword: fail };
}
function hasMethods(value: unknown, methods: readonly string[]): boolean {
  if (typeof value !== "object" || value === null) return false;
  return methods.every((method) => typeof (value as Record<string, unknown>)[method] === "function");
}

function isProductionStorageAdapter(adapter: unknown): adapter is ProductionStorageAdapter {
  if (typeof adapter !== "object" || adapter === null || (adapter as Record<string, unknown>).kind !== "provider") return false;
  const item = adapter as Record<string, unknown>;
  return hasMethods(item.cteArchiveRepository, ["get", "list", "save"])
    && hasMethods(item.marketArchiveRepository, ["get", "list", "save"])
    && hasMethods(item.billRepository, ["get", "list", "save", "saveIfCurrentVersion"])
    && hasMethods(item.documentStorage, ["store", "read", "remove"])
    && hasMethods(item.cteArchives, ["get", "list", "put", "append", "delete"])
    && ["billIngestionMetadata", "normalizedBillSnapshots", "marketDataArchives", "regulatoryValues", "approvalDomains", "calculationResults", "comparisonResults", "proposals", "exports", "auditEvents", "regulatoryRefreshState", "regulatoryRefreshRuns"].every((name) => hasMethods(item[name], ["get", "list", "put", "append"]))
    && hasMethods(item.foundationInvitations, ["get", "list", "put", "append", "delete"])
    && hasMethods(item.foundationMemberships, ["get", "list", "put", "append", "delete"])
    && hasMethods(item.billFeaturePermissions, ["get", "list", "put", "append"]);

}

export function registerProductionStorageAdapter(adapter: ProductionStorageAdapter): void {
  if (!isProductionStorageAdapter(adapter)) throw new Error("PERSISTENCE_ADAPTER_INVALID");
  if (!hasMethods(adapter.auditEvents, ["appendUnscoped"])) throw new Error("PERSISTENCE_ADAPTER_INVALID");
  productionStorageAdapter = adapter;
}
export function clearProductionStorageAdapter(): void { productionStorageAdapter = null; }
export function productionStorageAdapterConfigured(): boolean { return productionStorageAdapter !== null; }

export function runtimeRepositories(): RuntimeRepositories {
  const repositories = storedRepositories();
  return { ...repositories, cteArchiveRepository: withOneOffRepair(repositories.cteArchiveRepository, repositories.cteArchives as unknown as StoredCteReadings) };
}
function storedRepositories(): RuntimeRepositories {
  const config = getRuntimeConfig();
  if (config.runtimeMode === "production") {
    if (!productionStorageAdapter) throw new Error("PERSISTENCE_ADAPTER_UNAVAILABLE");
    return { ...productionStorageAdapter, eligibilityOverrides: productionStorageAdapter.eligibilityOverrides ?? productionStorageAdapter.cteArchives as EligibilityOverrideRepository, marketRefreshState: productionStorageAdapter.marketRefreshState ?? productionStorageAdapter.marketDataArchives, marketRefreshRuns: productionStorageAdapter.marketRefreshRuns ?? productionStorageAdapter.marketDataArchives, marketRefreshLocks: productionStorageAdapter.marketRefreshLocks ?? productionStorageAdapter.marketDataArchives, orgChain: productionStorageAdapter.orgChain ?? unavailableHierarchyStore() as OrgChainRepository, cteAssignments: productionStorageAdapter.cteAssignments ?? unavailableHierarchyStore() as CteAssignmentRepository, companies: productionStorageAdapter.companies ?? unavailableHierarchyStore(), companyProfiles: productionStorageAdapter.companyProfiles ?? unavailableHierarchyStore(), commercialDiscounts: productionStorageAdapter.commercialDiscounts ?? unavailableHierarchyStore(), proposalPresentations: productionStorageAdapter.proposalPresentations ?? unavailableHierarchyStore(), proposalSnapshots: productionStorageAdapter.proposalSnapshots ?? unavailableHierarchyStore(), accessAccounts: productionStorageAdapter.accessAccounts ?? unavailableHierarchyStore(), accessDirectory: productionStorageAdapter.accessDirectory ?? unavailableAccessDirectory(), companySubscriptions: productionStorageAdapter.companySubscriptions ?? unavailableHierarchyStore(), companySubscriptionHistory: productionStorageAdapter.companySubscriptionHistory ?? unavailableHierarchyStore(), companySeatLedger: productionStorageAdapter.companySeatLedger ?? unavailableHierarchyStore(), companyPayments: productionStorageAdapter.companyPayments ?? unavailableHierarchyStore(), companyPaymentHeads: productionStorageAdapter.companyPaymentHeads ?? unavailableHierarchyStore(), companyStatuses: productionStorageAdapter.companyStatuses ?? unavailableHierarchyStore(), companyStatusHistory: productionStorageAdapter.companyStatusHistory ?? unavailableHierarchyStore(), officialAlerts: productionStorageAdapter.officialAlerts ?? unavailableHierarchyStore(), officialChecks: productionStorageAdapter.officialChecks ?? unavailableHierarchyStore(), officialDocuments: productionStorageAdapter.officialDocuments ?? unavailableHierarchyStore(), officialPublications: productionStorageAdapter.officialPublications ?? unavailableHierarchyStore(), officialServiceRuns: productionStorageAdapter.officialServiceRuns ?? unavailableHierarchyStore(), officialServiceLocks: productionStorageAdapter.officialServiceLocks ?? unavailableHierarchyStore(), cteForcingRecords: productionStorageAdapter.cteForcingRecords ?? unavailableHierarchyStore(), customers: productionStorageAdapter.customers ?? unavailableHierarchyStore(), customerSupplies: productionStorageAdapter.customerSupplies ?? unavailableHierarchyStore(), customerBillLinks: productionStorageAdapter.customerBillLinks ?? unavailableHierarchyStore(), billAnalyses: productionStorageAdapter.billAnalyses ?? unavailableHierarchyStore(), cteValidations: productionStorageAdapter.cteValidations ?? unavailableHierarchyStore(), archiveCollection: (name) => { if (!(ARCHIVE_CLEANUP_COLLECTIONS as readonly string[]).includes(name)) throw new Error("ARCHIVE_CLEANUP_COLLECTION_FORBIDDEN"); return productionStorageAdapter?.archiveCollection?.(name) ?? unavailableHierarchyStore(); } };
  }
  const local = new LocalFilesystemAdapter("var/phase6");
  return {
    cteArchiveRepository: new LocalCteArchiveRepository(),
    marketArchiveRepository: new LocalMarketArchiveRepository(),
    billRepository: new LocalBillRepository(process.env.FOUNDATION_DOCUMENTS_ROOT),
    documentStorage: new LocalDocumentStorage(process.env.FOUNDATION_DOCUMENTS_ROOT),
    billIngestionMetadata: local.collection("bill-ingestion-metadata"),
    normalizedBillSnapshots: local.collection("normalized-bill-snapshots"),
    cteArchives: local.collection("cte-archives"),
    marketDataArchives: local.collection("market-data-archives"),
    regulatoryValues: local.collection<RegulatoryValueRecord>("regulatory-values"),
    approvalDomains: local.collection<RegulatoryApprovalDomainState>("regulatory-approval-domains"),
    calculationResults: local.collection("calculations"),
    comparisonResults: local.collection("comparisons"),
    proposals: local.collection("proposals"),
    exports: local.collection("exports"),
    foundationInvitations: local.collection<FoundationInvitationRecord>("foundation-invitations"),
    foundationMemberships: local.collection<FoundationMembershipRecord>("foundation-memberships"),
    billFeaturePermissions: local.collection<BillFeaturePermissionRecord>("bill-feature-permissions"),
    auditEvents: local.collection("audit-events"),
    eligibilityOverrides: local.collection("eligibility-overrides"),
    orgChain: local.collection("org-chain") as OrgChainRepository,
    cteAssignments: local.collection("cte-assignments"),
    companies: local.collection<Company>("companies"),
    companyProfiles: local.collection<CompanyProfile>("company-profiles"),
    commercialDiscounts: local.collection<CommercialDiscountPolicy>("commercial-discounts"),
    proposalPresentations: local.collection<ProposalPresentation>("proposal-presentations"),
    proposalSnapshots: local.collection<ProposalSnapshotRecord>("proposal-snapshots"),
    accessAccounts: local.collection<AccessAccount>("access-accounts"),
    accessDirectory: new LocalAccessDirectory(local.collection("access-logins")),
    companySubscriptions: local.collection<CompanySubscriptionRecord>("company-subscriptions"),
    companySubscriptionHistory: local.collection<SubscriptionHistoryEntry>("company-subscription-history"),
    companySeatLedger: local.collection<SeatLedger>("company-seat-ledger"),
    companyPayments: local.collection<PaymentLedgerEntry>("company-payments"),
    companyPaymentHeads: local.collection<PaymentChainHead>("company-payments-head"),
    companyStatuses: local.collection<CompanyStatusRecord>("company-status"),
    companyStatusHistory: local.collection<CompanyStatusHistoryEntry>("company-status-history"),
    regulatoryRefreshState: local.collection("regulatory-refresh-state"),
    regulatoryRefreshRuns: local.collection("regulatory-refresh-runs"),
    marketRefreshState: local.collection("market-refresh-state"),
    marketRefreshRuns: local.collection("market-refresh-runs"),
    marketRefreshLocks: local.collection("market-refresh-locks"),
    jobRuns: local.collection<JobRunRecord>("job-runs"),
    jobIncidents: local.collection<JobIncidentRecord>("job-incidents"),
    officialAlerts: local.collection("official-alerts"),
    officialChecks: local.collection("official-checks"),
    officialDocuments: local.collection("official-documents"),
    officialPublications: local.collection("official-publications"),
    officialServiceRuns: local.collection("official-service-runs"),
    officialServiceLocks: local.collection("official-service-locks"),
    cteForcingRecords: local.collection<CteForcingRecord>("cte-forcing-records"),
    customers: local.collection<CustomerRecord>("customers"),
    customerSupplies: local.collection<SupplyRecord>("customer-supplies"),
    customerBillLinks: local.collection<BillLinkRecord>("customer-bill-links"),
    billAnalyses: local.collection<BillAnalysisRecord>("bill-analyses"),
    cteValidations: local.collection<CteValidationRecord>("cte-validations"),
    archiveCollection: (name) => { if (!(ARCHIVE_CLEANUP_COLLECTIONS as readonly string[]).includes(name)) throw new Error("ARCHIVE_CLEANUP_COLLECTION_FORBIDDEN"); return local.collection<unknown>(name); },
  };
}
