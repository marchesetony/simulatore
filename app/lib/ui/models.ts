export type UiVector = "EE" | "GAS";
export type UiRole = "ADMIN" | "ANALYST" | "VIEWER";
export type UiAuthenticationState = "AUTHENTICATED" | "UNAUTHENTICATED" | "UNAVAILABLE";

export interface ReadinessModel {
  readonly application: "running";
  readonly runtimeMode: "local" | "production" | "invalid";
  readonly authAdapterConfigured: boolean;
  readonly persistenceAdapterConfigured: boolean;
  readonly readiness: boolean;
  readonly schemaCompatibility: boolean;
  readonly timestamp: string;
}

export interface VerifiedContextModel {
  readonly authenticated: boolean;
  readonly authenticationState: UiAuthenticationState;
  readonly principalId?: string;
  readonly role?: UiRole;
  readonly tenantId?: string;
  /** Tony 23/12/2026, punto 7: the server says whether this user may see the system's internal anomalies. */
  readonly internalAnomalies?: boolean;
  readonly authSource?: "LOCAL_SYNTHETIC" | "VERIFIED_SESSION";
  readonly runtimeMode: "local" | "production" | "invalid";
  readonly readiness: ReadinessModel;
  readonly error?: { readonly code: string; readonly message: string; readonly correlationId: string };
}

export interface CteVersionModel {
  readonly versionId: string;
  readonly versionNumber: string;
  readonly status: string;
  readonly contract: Record<string, unknown>;
}

export interface CteArchiveModel {
  readonly archiveId: string;
  readonly tenantId: string;
  readonly cteId: string;
  readonly vector: UiVector;
  readonly currentWorkingVersionId: string;
  readonly currentApprovedVersionId: string | null;
  readonly versions: readonly CteVersionModel[];
  readonly approvals: readonly Record<string, unknown>[];
  readonly history: readonly Record<string, unknown>[];
}

export interface CteApprovedArchiveSummaryModel {
  readonly archiveId: string;
  readonly vector: UiVector;
  readonly offerName: string;
  readonly supplierName: string;
  readonly validity: { readonly periodStart: string; readonly periodEnd: string };
  readonly activeUntil?: string;
  /** false: no expiry declared in the CTE, the last day shown is the end of validity (to be checked). */
  readonly expiryVerified?: boolean;
  readonly segment?: "Consumer" | "Business" | "Consumer e Business" | null;
  readonly appliedSpread?: number | null;
  readonly fixedPrice?: number | null;
  readonly status: "APPROVED";
  readonly commercialStatus: "ACTIVE" | "BLOCKED";
  readonly commercialAdjustment?: { readonly energyPriceDelta: number; readonly monthlyFeeDelta: number; readonly updatedAt: string } | null;
}

export interface CteApprovedPriceModel {
  readonly amount: number;
  readonly currency: "EUR";
  readonly unit: string;
  readonly taxTreatment: string;
}

export type CteApprovedDeclaredModel = { readonly status: "DECLARED"; readonly component: CteApprovedFeeModel } | { readonly status: "NOT_DECLARED"; readonly reason: string };
export interface CteApprovedFeeModel extends CteApprovedPriceModel { readonly label: string; }
export interface CteApprovedContractModel {
  readonly vector: UiVector;
  readonly supplier: { readonly name: string; readonly supplierId: string };
  readonly offer: { readonly name: string; readonly code: string };
  readonly validity: { readonly periodStart: string; readonly periodEnd: string };
  readonly expiry: Record<string, unknown>;
  readonly currency: "EUR";
  readonly taxTreatment: string;
  readonly eligibility: { readonly customerTypes: readonly string[]; readonly voltageLevels?: readonly string[] };
  readonly pricing: { readonly mode: string; readonly reference: string; readonly spread: CteApprovedPriceModel | CteApprovedDeclaredModel; readonly fixedPrice?: CteApprovedPriceModel };
  readonly commercialTerms: {
    readonly fixedFees: readonly CteApprovedFeeModel[];
    readonly variableFees: readonly CteApprovedFeeModel[];
    readonly imbalance: CteApprovedDeclaredModel;
    readonly oneOffFees: readonly CteApprovedFeeModel[];
    readonly commercialDiscounts: readonly CteApprovedFeeModel[];
  };
  readonly reviewFields?: readonly CteReviewFieldModel[];
  readonly notFoundFields?: readonly CteReviewFieldModel[];
  readonly sources?: readonly CteReviewSourceModel[];
  readonly approvedAt?: string;
  readonly approvedVersion?: string;
  readonly documentType?: "CTE" | "UNKNOWN";
  readonly documentSize?: number;
}

export interface CteApprovedArchiveDetailModel {
  readonly archiveId: string;
  readonly status: "APPROVED";
  readonly commercialStatus: "ACTIVE" | "BLOCKED";
  readonly blockedAt: string | null;
  readonly blockedBy: string | null;
  readonly blockReason: string | null;
  readonly contract: CteApprovedContractModel;
}

export type CteIngestionStatus = "UPLOADED" | "OCR_PROCESSING" | "EXTRACTION_PROCESSING" | "REVIEW_REQUIRED" | "PROVIDER_NOT_CONFIGURED" | "FAILED" | "APPROVED";
export type CteExtractionFieldStatus = "CONFIRMED" | "UNCERTAIN" | "NOT_FOUND" | "CORRECTED";
export interface CteExtractionFieldModel {
  readonly path: string;
  readonly value: string | number | null;
  readonly confidence: number;
  readonly sourcePage: number | null;
  readonly sourceText: string | null;
  readonly status: CteExtractionFieldStatus;
}
export interface CteReviewFieldModel {
  readonly fieldKey: string;
  readonly label: string;
  readonly normalizedValue: string | number | readonly string[] | null;
  readonly required: boolean;
  readonly unit?: string;
  readonly periodicity?: string;
  readonly description?: string;
  readonly status: CteExtractionFieldStatus;
  readonly confidence: number;
  readonly sourcePage: number | null;
  readonly sourceText: string | null;
  readonly sourceTextComplete: string | null;
  readonly sourceRef?: number;
  readonly conditions?: readonly string[];
  readonly notes?: readonly string[];
}
export interface CteReviewSourceModel {
  readonly sourceRef: number;
  readonly sourcePage: number | null;
  readonly sourceText: string;
  readonly sourceTextComplete: string;
}
export interface CteApprovalBlockerModel {
  readonly code: string;
  readonly fieldKey?: string;
  readonly label: string;
  readonly required: true;
}
export interface CteApprovalGateModel {
  readonly approvalReady: boolean;
  readonly blockers: readonly CteApprovalBlockerModel[];
  readonly optionalNotFound: readonly string[];
}
/** Tony 22/12/2026: «Stato validazione» of a CTE (GET /api/cte/ingestion/[id]/validation). */
export interface CteValidationFindingModel {
  readonly key: string;
  readonly code: string;
  readonly severity: "DA_CHIARIRE" | "NON_CALCOLABILE" | "INFO";
  readonly kind: "AMBIGUITA" | "DIFFORMITA";
  readonly state: "APERTO" | "RISOLTO" | "APPROVATO_CON_RISERVA";
  readonly label: string;
  readonly subject?: string;
  /** Tony 23/12/2026 11:39Z: whether «Approva con riserva» applies, why not, its consequences and the approval in force. */
  readonly reservedApproval?: { readonly eligible: boolean; readonly category?: "INTERPRETATIVA" | "COMMERCIALE"; readonly reason?: string; readonly consequences?: string; readonly approvalId?: string; readonly approvedBy?: string; readonly approvedAt?: string; readonly motivation?: string };
  readonly clause: CteValidationClauseModel | null;
  /** Every clause and page where the same issue appears (validator v2). */
  readonly sources?: readonly CteValidationClauseModel[];
  readonly norm: { readonly ruleId: string; readonly source: string; readonly reference: string; readonly text: string } | null;
  readonly question: string | null;
  readonly resolutionNote?: string;
  readonly clarifications?: readonly CteValidationClarificationModel[];
}
export interface CteValidationClauseModel { readonly document: string; readonly role: string; readonly page: number | null; readonly text: string }
/** Tony 22/12/2026 14:43Z, punto 2: how one component of the CTE was established. */
export interface CteValidationComponentModel { readonly component: string; readonly value: string | null; readonly assessment: "DOCUMENTO" | "FONTE_REGOLATORIA" | "FORMULA" | "NON_DETERMINABILE" | "CONTRADDIZIONE"; readonly note: string; readonly sources: readonly CteValidationClauseModel[]; readonly rule?: string }
export interface CteValidationClarificationModel { readonly clarificationId: string; readonly findingKey: string; readonly question: string; readonly answer: string; readonly sourceDocumentId: string | null; readonly answeredBy: string; readonly answeredAt: string }
export interface CteReservedApprovalModel { readonly approvalId: string; readonly action: "APPROVE" | "REVOKE"; readonly revokes?: string; readonly findingKey: string; readonly findingCode: string; readonly findingLabel: string; readonly documentVersion: string; readonly motivation: string; readonly actorId: string; readonly actorRole: string; readonly at: string }
export interface CteValidationViewModel {
  readonly ingestionId: string;
  readonly archiveId: string | null;
  readonly status: "VERIFICATA" | "APPROVATA_CON_RISERVA" | "DA_CHIARIRE" | "BLOCCATA" | "POTENZIALE_DIFFORMITA" | "SCADUTA";
  readonly statusLabel: string;
  readonly reservedApprovals?: readonly CteReservedApprovalModel[];
  readonly canApproveWithReserve?: boolean;
  readonly result: { readonly documentVersion?: string; readonly profile: { readonly norms: readonly { readonly ruleId: string; readonly source: string; readonly reference: string }[] }; readonly findings: readonly CteValidationFindingModel[]; readonly openFindings: readonly CteValidationFindingModel[]; readonly components?: readonly CteValidationComponentModel[]; readonly passedChecks?: readonly string[]; readonly verifiedRules?: readonly string[]; readonly reason?: string } | null;
  readonly documents: readonly { readonly documentId: string; readonly role: string; readonly fileName: string; readonly sha256: string; readonly size: number; readonly addedAt: string; readonly addedBy: string | null; readonly textStatus: string }[];
  readonly clarifications: readonly CteValidationClarificationModel[];
  readonly history: readonly { readonly validationId: string; readonly trigger: string; readonly actor: string; readonly at: string; readonly decision: string; readonly resultSha256: string }[];
}
export interface CteIngestionModel {
  readonly ingestionId: string;
  readonly documentId: string;
  readonly fileName: string;
  readonly offerName: string | null;
  readonly supplierName: string | null;
  readonly contentType: "application/pdf" | "image/jpeg" | "image/png";
  readonly size: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly status: CteIngestionStatus;
  readonly documentType: "CTE" | "UNKNOWN";
  readonly vector: UiVector | "UNKNOWN";
  readonly currency: string | null;
  readonly fields: readonly CteExtractionFieldModel[];
  readonly reviewFields: readonly CteReviewFieldModel[];
  readonly notFoundFields: readonly CteReviewFieldModel[];
  readonly sources: readonly CteReviewSourceModel[];
  readonly approvalGate: CteApprovalGateModel;
  readonly extractionNotes: readonly string[];
  readonly candidatePreview: Record<string, unknown> | null;
  readonly corrections: readonly { readonly version: number; readonly fieldPath: string; readonly previousValue: string | number | null; readonly nextValue: string | number; readonly actor: string; readonly correctedAt: string }[];
  readonly errorCode: string | null;
  readonly providerDetail?: string | null;
  readonly approvedArchiveId: string | null;
}

export interface MarketArchiveModel {
  readonly archiveId: string;
  readonly tenantId: string;
  readonly vector: UiVector;
  readonly index: "PUN" | "PSV";
  readonly month: string;
  readonly record: Record<string, unknown>;
  readonly status: string;
  readonly approvals: readonly Record<string, unknown>[];
  readonly history: readonly Record<string, unknown>[];
}

export interface BillDocumentModel {
  readonly id: string;
  readonly status: string;
  readonly fileName: string;
  readonly currentVersionId: string;
  readonly currentVersionNumber: number;
  readonly reviewState: string;
  readonly currentApprovedVersionId: string | null;
  readonly versionCount: number;
  readonly approvalReady: boolean;
  readonly fields: Readonly<Record<string, { readonly value: string | null; readonly confidence: number; readonly source: string; readonly confirmed: boolean }>>;
  readonly normalized: import("../foundation/real-bill").PublicBillProfile | null;
  readonly structuredBill: import("../ingestion/structured-bill").StructuredBillExtraction | null;
  /** What the bill prints, for "Dati letti": present for every user who may open the bill. */
  readonly billReading?: import("../ingestion/structured-bill").StructuredBillExtraction | null;
  readonly chargeLinesUnread?: boolean;
  readonly printedVoltageMismatch?: { readonly printed: "LV" | "MV" | "HV" | "EHV"; readonly read: string | null };
  readonly resolvedVector: "EE" | "GAS" | "UNKNOWN";
  readonly invoicePunReferences: import("../market/pun-reference").OfficialPunModel;
  readonly currentSpread?: import("../market/bill-spread").BillCurrentSpread | null;
  readonly regulatoryAudit: import("../foundation/bill-regulatory-audit").BillRegulatoryAuditDTO | null;
  readonly featurePermissions?: import("../foundation/bill-feature-permissions").BillFeatureAccessSnapshot;
  readonly verificationSummary?: import("../foundation/bill-feature-permissions").BillVerificationSummary | null;
  readonly analystReview: import("../foundation/bill-analyst-review").BillAnalystReviewDTO;
  /** Tony (25/11/2026, attività 01): provenance, presence and reliability of each field, and the issues. */
  readonly fieldTrace?: import("../reading/bill-field-trace").BillFieldTrace;
  /** Tony (19/11/2026): the fattura di dettaglio linked to this bill, if any. */
  readonly detailDocument?: { readonly fileName: string; readonly linkedAt: string; readonly checks: readonly { readonly code: string; readonly outcome: string; readonly message: string }[] } | null;
}

export interface ApprovedBillSummaryModel {
  readonly id: string;
  readonly title: string;
  readonly supplier: string | null;
  readonly supplyReference: string | null;
  readonly period: { readonly periodStart: string | null; readonly periodEnd: string | null };
  readonly vector: UiVector;
  readonly status: "APPROVED";
}

export interface CalculationMoneyModel {
  readonly amount: number;
  readonly minorUnits: number;
  readonly currency: "EUR";
}

export interface CalculationModel {
  readonly calculationId: string;
  readonly fingerprint: string;
  readonly tenantId: string;
  readonly vector: UiVector;
  readonly supplyPeriod: { readonly periodStart: string; readonly periodEnd: string };
  readonly calculationDate: string;
  readonly taxTreatment: string;
  readonly voltageLevel?: "LV" | "MV" | "HV" | "EHV";
  readonly sourceCte: { readonly archiveId: string; readonly cteId: string; readonly versionId: string; readonly version: string; readonly supplier: string; readonly offerCode: string };
  readonly marketData: readonly { readonly recordId: string; readonly version: string; readonly vector: UiVector; readonly index: "PUN" | "PSV"; readonly month: string }[];
  readonly components: readonly { readonly category: string; readonly label: string; readonly sign: string; readonly amount: CalculationMoneyModel; readonly formulaId: string; readonly formulaInputs?: Readonly<Record<string, string | number | boolean>> }[];
  readonly totalCommercialCost: CalculationMoneyModel;
  readonly unitCost: { readonly amount: number; readonly unit: string; readonly currency: "EUR" };
  readonly savingsVsBaseline: CalculationMoneyModel | null;
  readonly warnings: readonly string[];
  readonly normalizedInput: Record<string, unknown>;
}

export interface ComparisonModel {
  readonly comparisonId: string;
  readonly fingerprint: string;
  readonly tenantId: string;
  readonly vector: UiVector;
  readonly results: readonly CalculationModel[];
  readonly excludedOffers: readonly { readonly archiveId: string; readonly cteId: string; readonly vector: UiVector; readonly supplier: string; readonly offerCode: string; readonly code: string; readonly message: string }[];
  readonly ranking: readonly { readonly rank: number; readonly tieGroup: string; readonly calculationId: string; readonly supplier: string; readonly offerCode: string; readonly cteVersion: string; readonly totalCommercialCost: CalculationMoneyModel }[];
  readonly warnings: readonly string[];
}

export interface ProposalModel {
  readonly proposalId: string;
  readonly proposalFingerprint: string;
  readonly calculationFingerprint: string;
  readonly vector: UiVector;
  readonly tenantId: string;
  readonly selectedOffer: { readonly archiveId: string; readonly supplier: string; readonly offerCode: string; readonly cteId: string; readonly versionId: string; readonly version: string };
  readonly selectedResult: { readonly calculationId: string; readonly calculationFingerprint: string; readonly rankingPosition: number | null; readonly tieGroup: string | null };
  readonly commercialCost: CalculationMoneyModel;
  readonly unitCost: { readonly amount: number; readonly unit: string; readonly currency: "EUR" };
  readonly components: readonly { readonly category: string; readonly label: string; readonly sign: string; readonly amount: CalculationMoneyModel }[];
  readonly marketData: readonly { readonly recordId: string; readonly version: string; readonly vector: UiVector; readonly index: "PUN" | "PSV"; readonly month: string }[];
  readonly exclusions: readonly { readonly code: string; readonly message: string }[];
  readonly warnings: readonly string[];
  readonly unavailableInformation: readonly string[];
  readonly notCalculated: readonly string[];
  readonly notes: readonly string[];
  readonly offerValidity: { readonly periodStart: string; readonly periodEnd: string };
}

export interface SimulationDraft {
  readonly archiveId?: string;
  readonly billId?: string;
  readonly billVersion?: string;
  readonly vector: UiVector;
  readonly calculationDate: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly customerCategory: "RESIDENTIAL" | "NON_RESIDENTIAL" | "";
  readonly taxTreatment: "INCLUDED" | "EXCLUDED" | "NOT_APPLICABLE" | "";
  readonly customerReference: string;
  readonly supplyReference: string;
  readonly voltageLevel: "LV" | "MV" | "HV" | "EHV" | "";
  readonly f1: string;
  readonly f2: string;
  readonly f3: string;
  readonly smc: string;
  readonly correctionRequired: boolean;
  readonly correctionCoefficient: string;
  readonly baseline: string;
  readonly monthlyProfile?: readonly { readonly month: string; readonly f1: number; readonly f2: number; readonly f3: number }[];
}
