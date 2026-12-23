import type { CteValidationRecord } from "../cte/regulatory-check";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { isTestAreaTenant } from "../access/test-area.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { completeSupplyProfile } from "../ingestion/supply-profile-completion.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { bta6PowerBasis, billedMonths, singlePowerKw } from "../ingestion/bta6-power-basis.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { resolveAnnualConsumption, type AnnualConsumption } from "./annual-consumption.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertSimulationWithinLimits, canAuthorizeCte, cteUsability, loadHierarchyAccess } from "../hierarchy/service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { quoteWindowStart, supplyPeriodAdmission, supplyPeriodTooOld } from "./quote-window.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { operationalMarketView, romeToday } from "../market/operational-window.ts";
import type { BillDocument, BillVersion } from "../foundation/real-bill";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { getBillInScope } from "../foundation/bill-visibility.ts";
import type { AuthenticatedPrincipal } from "../auth/types";
import type { RuntimeRepositories } from "../persistence/adapter";
import type { BillContract, CustomerResidency, CustomerType, VoltageLevel, TaxInclusionState } from "../energy/types";
import type { CteArchiveRecord, CteArchiveVersion } from "../cte/archive/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { commercialStatusOf, currentApprovedCteVersion } from "../cte/archive/service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { toCalculationReadyOffer, assertCalculationReadyFees } from "../cte/calculation-ready.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cteSaleState } from "../cte/sale-window.ts";
import type { CalculationReadyOffer } from "../cte/types";
import type { CustomerLegalType, IdentifierType, SupplyUseScope, EligibilityReasonCode } from "../eligibility/domain";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { deriveBillEligibilityContext } from "../eligibility/domain.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertUsableEligibilityOverride, forcingActorOf, forcingAuthorityReader, isEligibilityOverrideable, overrideAuthorityHolds, type EligibilityOverrideProvenance, type EligibilityOverride } from "../eligibility/override.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { queryApprovedHistoricalMarketData } from "../market/service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { monthsInSimulationPeriod, parseSimulationRequest } from "./input.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { runPunMarketRefresh } from "../market-refresh/service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { runPsvMarketRefresh } from "../market-refresh/psv.ts";
import type { SimulationRequest } from "./types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { buildBillSupplyProfile, validateBillSupplyProfile, type BillSupplyProfile } from "../ingestion/bill-supply-profile.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { structuredBillContract, structuredBillContractIssue, validateStructuredBillExtraction, type StructuredBillExtraction } from "../ingestion/structured-bill.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { buildTrustedElectricitySupplyContext, type ElectricitySupplyContext } from "./trusted-ee-supply-context.ts";
import type { BillEconomicComponentInput } from "../foundation/bill-economic-analysis.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { buildCurrentBillEconomicAnalysis } from "../foundation/bill-economic-analysis.ts";
import { unsupportedIndexCode, unsupportedPriceIndex } from "../cte/price-index-support";

export class BillDrivenSimulationError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.name = "BillDrivenSimulationError";
    this.code = code;
  }
}

const fail = (code: string): never => { throw new BillDrivenSimulationError(code); };
const NO_STORE_HEADERS = { "cache-control": "no-store, private", "vary": "Cookie, Authorization", "x-content-type-options": "nosniff" } as const;

export type BillDrivenRepositories = Pick<RuntimeRepositories, "billRepository" | "foundationMemberships" | "cteArchiveRepository" | "marketArchiveRepository"> & { readonly marketRefreshState?: RuntimeRepositories["marketRefreshState"]; readonly marketRefreshRuns?: RuntimeRepositories["marketRefreshRuns"]; readonly marketRefreshLocks?: RuntimeRepositories["marketRefreshLocks"]; readonly eligibilityOverrides?: RuntimeRepositories["eligibilityOverrides"]; readonly orgChain?: RuntimeRepositories["orgChain"]; readonly cteAssignments?: RuntimeRepositories["cteAssignments"]; readonly cteValidations?: RuntimeRepositories["cteValidations"] };

export interface ContractExpiryStatus {
  readonly status: "KNOWN" | "UNKNOWN";
  readonly date?: string;
}

export const DOMESTIC_HIGH_COMMITTED_POWER_THRESHOLD_KW = 15 as const;
export const DOMESTIC_HIGH_COMMITTED_POWER_MESSAGE = "Attenzione: la fornitura è classificata come domestica ma presenta una potenza impegnata superiore a 15 kW. Verificare la tipologia d'uso e i dati contrattuali." as const;

export interface BillDrivenContextAlert {
  readonly code: "DOMESTIC_HIGH_COMMITTED_POWER";
  readonly severity: "WARNING";
  readonly requiresReview: true;
  readonly message: typeof DOMESTIC_HIGH_COMMITTED_POWER_MESSAGE;
}

export function deriveBillDrivenContextAlerts(input: {
  readonly vector: "EE" | "GAS";
  readonly domestic: boolean;
  readonly contractedPowerKw: number | null;
}): readonly BillDrivenContextAlert[] {
  if (input.vector !== "EE" || !input.domestic || input.contractedPowerKw === null || input.contractedPowerKw <= DOMESTIC_HIGH_COMMITTED_POWER_THRESHOLD_KW) return [];
  return [{
    code: "DOMESTIC_HIGH_COMMITTED_POWER",
    severity: "WARNING",
    requiresReview: true,
    message: DOMESTIC_HIGH_COMMITTED_POWER_MESSAGE,
  }];
}

export interface BillDrivenSimulationContext {
  readonly tenantId: string;
  readonly billId: string;
  readonly billVersionId: string;
  readonly ownerUserId: string | null;
  readonly vector: "EE" | "GAS";
  readonly customerType: CustomerType;
  readonly customerLegalType: CustomerLegalType;
  readonly supplyUseScope: SupplyUseScope;
  readonly identifierTypes: readonly IdentifierType[];
  readonly residency: CustomerResidency | null;
  readonly supply: {
    readonly pod: string | null;
    readonly pdr: string | null;
    readonly voltageLevel: VoltageLevel | null;
    readonly contractedPowerKw: number | null;
    readonly availablePowerKw: number | null;
    /** The month's maximum drawn power, when the bill prints it: the power quota basis above 16,5 kW (Tony, 1/11). */
    readonly maximumDrawnPowerKw?: number | null;
    /**
     * BTA6 only (Tony 27/11/2026, attività 06): the kW the power quota is priced on, when it is the same in every month of the
     * bill (ingestion/bta6-power-basis.ts); null when the months differ or are not documented, so no single kW is shown.
     */
    readonly powerQuotaKw?: number | null;
  };
  readonly billingPeriod: { readonly periodStart: string; readonly periodEnd: string };
  readonly consumption: {
    readonly annual: number | null;
    readonly period: { readonly f1: number | null; readonly f2: number | null; readonly f3: number | null; readonly smc: number | null };
    readonly monthlyProfile: readonly { readonly month: string; readonly f1: number; readonly f2: number; readonly f3: number }[] | null;
    /** Consumption history printed on the bill, month by month (Tony 30/10). */
    readonly history?: readonly { readonly month: string; readonly quantity: number }[];
    readonly correctionCoefficient: number | null;
  };
  readonly currentSupplier: string;
  /** Account holder as printed on the bill, used to recognise condominium supplies. */
  readonly customerName: string | null;
  readonly currentOffer: { readonly name: string | null; readonly code: string | null };
  readonly contractExpiry: ContractExpiryStatus;
  readonly economicBaseline: { readonly amount: number; readonly currency: "EUR"; readonly source: "APPROVED_BILL" } | null;
  readonly classification: {
    readonly domestic: boolean;
    readonly nonDomestic: boolean;
    readonly resident: boolean | null;
    readonly voltageClass: VoltageLevel | null;
    readonly regulatoryCustomerScope: string | null;
    readonly bta6Eligible: boolean | null;
    readonly status: "READY" | "PARTIAL";
  };
  readonly alerts: readonly BillDrivenContextAlert[];
  /** False when the read bill lines do not add up to the bill total: savings are then indicative. */
  readonly economicReconciled: boolean;
  readonly missingRequiredData: readonly string[];
}

export interface CteEligibilityCandidate {
  readonly cteId: string;
  readonly archiveId: string;
  readonly cteVersionId: string | null;
  readonly cteVersion: string | null;
  readonly supplier: string;
  readonly offer: { readonly name: string; readonly code: string };
  readonly validity: { readonly periodStart: string; readonly periodEnd: string };
  readonly pricingType: "INDEXED" | "FIXED" | null;
  readonly pricingReference: "PUN" | "PSV" | "NONE" | null;
  /** What the agent quotes to the customer: energy price or spread on the index, and the monthly fixed fee (PCV). */
  /** Who the CTE is for, as read from it: shown on the offer so a wrong reading of the CTE is visible. */
  readonly scope?: { readonly customer: string; readonly voltage: readonly string[]; readonly consumption: string | null; readonly uses: readonly string[] };
  readonly terms?: { readonly fixedPrice: number | null; readonly spread: number | null; readonly priceUnit: "EUR_PER_KWH" | "EUR_PER_SMC"; readonly monthlyFixedFee: number | null };
  readonly eligibilityStatus: "COMPATIBLE" | "NOT_COMPATIBLE";
  readonly compatibilityReason: string;
  readonly calculationReadiness: "READY" | "MARKET_DATA_MISSING" | "NOT_READY";
  readonly reasonCodes?: readonly EligibilityReasonCode[];
  readonly finalStatus?: "ELIGIBLE" | "NOT_ELIGIBLE" | "ELIGIBLE_BY_OVERRIDE" | "BLOCKED";
  readonly eligibilityOverrideId?: string;
  readonly overrideRequestable?: boolean;
}

// A CTE of the bill's commodity that is in the archive but cannot be offered to this operator, and why.
export interface UnlistedCte {
  readonly archiveId: string;
  readonly supplier: string;
  readonly offer: { readonly name: string; readonly code: string };
  readonly reason: "NOT_APPROVED" | "NOT_ASSIGNED" | "ASSIGNMENT_EXPIRED" | "ASSIGNMENT_NOT_YET_VALID" | "EXCLUDED_BY_LIMITS";
}

export interface BillDrivenPreparation {
  readonly context: BillDrivenSimulationContext;
  readonly candidates: readonly CteEligibilityCandidate[];
  readonly unlisted?: readonly UnlistedCte[];
  /** The operator may authorize, for this bill, a CTE the rules leave out. */
  readonly canAuthorizeCte?: boolean;
}

export interface BillDrivenExecutionInput {
  readonly billId: string;
  readonly billVersionId: string;
  readonly cteId: string;
  readonly cteVersionId: string;
  readonly taxTreatment: TaxInclusionState;
  readonly calculationDate: string;
  readonly eligibilityOverrideId?: string;
  /** Server-side reference date of the quote window (Italian date). Routes never take it from the client; tests fix it. */
  readonly today?: string;
}

export interface BillDrivenBinding {
  readonly tenantId: string;
  readonly userId: string;
  readonly billId: string;
  readonly billVersionId: string;
  readonly selectedCteId: string;
  readonly selectedCteVersionId: string;
  readonly eligibilityOverride?: EligibilityOverrideProvenance;
}

export interface BillDrivenResolvedExecution {
  readonly binding: BillDrivenBinding;
  readonly context: BillDrivenSimulationContext;
  readonly cte: { readonly record: CteArchiveRecord; readonly version: CteArchiveVersion; readonly offer: CalculationReadyOffer };
  readonly simulation: SimulationRequest;
}

function known<T>(field: { readonly status: string; readonly value?: T | null } | undefined): T | null {
  return field?.status === "FOUND" && field.value !== undefined ? field.value : null;
}

function validIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}

function parsePower(field: BillSupplyProfile["powerCommitted"] | BillSupplyProfile["powerAvailable"] | BillSupplyProfile["powerMaximumDrawn"]): number | null {
  if (field.status !== "FOUND" || typeof field.rawValue !== "string") return null;
  const match = field.rawValue.normalize("NFKC").trim().replace(/\s+/g, " ").match(/^(\d+(?:[.,]\d+)?)\s*kW$/i);
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function expiryFromFacts(extraction: StructuredBillExtraction): ContractExpiryStatus {
  const fact = extraction.extendedFacts.find((candidate) => candidate.code === "CONTRACT_EXPIRY" && candidate.status === "FOUND");
  if (fact && validIsoDate(fact.value.trim())) return { status: "KNOWN", date: fact.value.trim() };
  return { status: "UNKNOWN" };
}

function approvedVersion(document: BillDocument): BillVersion {
  const versionId = document.currentApprovedVersionId ?? fail("SOURCE_BILL_NOT_APPROVED");
  const versionValue = document.versions.find((candidate) => candidate.versionId === versionId);
  if (!versionValue) fail("SOURCE_BILL_VERSION_NOT_FOUND");
  const stored = versionValue as BillVersion;
  // Bills read before the reading became tolerant (voltage in volts, unreconciled monthly detail) get their contract rebuilt from the same approved reading.
  const rebuilt = !stored.energyContract && stored.structuredBill ? structuredBillContract({ extraction: stored.structuredBill, tenantId: document.tenantId, billId: document.id, versionId: stored.versionId }) : null;
  const version: BillVersion = rebuilt ? { ...stored, energyContract: rebuilt } : stored;
  if (!document.approvals.some((approval) => approval.versionId === versionId) || document.lifecycleState === "DELETED" || document.lifecycleState === "SCHEDULED_DELETION") fail("SOURCE_BILL_NOT_APPROVED");
  const contract = version.energyContract;
  // Say which reading is missing, so the agent knows what to fix on the bill.
  if (!contract) fail(version.structuredBill ? `SOURCE_BILL_${structuredBillContractIssue(version.structuredBill) ?? "CONTEXT_UNAVAILABLE"}` : "SOURCE_BILL_CONTEXT_UNAVAILABLE");
  const approvedContract = contract as NonNullable<BillVersion["energyContract"]>;
  if (approvedContract.tenantId !== document.tenantId || approvedContract.billId !== document.id || approvedContract.version !== "1") fail("SOURCE_BILL_CONTEXT_UNAVAILABLE");
  return version;
}

function economicallyReconciled(version: BillVersion): boolean {
  const extraction = version.structuredBill;
  if (!extraction || extraction.economicChargeLines.length === 0) return true;
  const priorBalance = extraction.extendedFacts.find((fact) => fact.code === "OUTSTANDING_AMOUNT")?.value ?? null;
  const inputs: BillEconomicComponentInput[] = extraction.economicChargeLines.map((line) => ({ code: line.code, description: line.description, quantity: line.quantity, unit: line.unit, unitPrice: line.unitPrice, amount: line.amount, period: line.periodRaw, rawDescription: line.rawDescription, rawValue: line.rawValue, rawUnit: line.rawUnit, rawQuantity: line.rawQuantity, rawUnitPrice: line.rawUnitPrice, rawAmount: line.rawAmount, rawPeriod: line.rawPeriod, documentEvidence: line.documentEvidence, status: line.status }));
  const analysis = buildCurrentBillEconomicAnalysis(inputs, extraction.totalAmount.value, { priorBalance, billingPeriodStart: extraction.billingPeriod.status === "FOUND" ? extraction.billingPeriod.value?.from ?? null : null });
  // A competitor bill whose read lines do not add up to its total is still quotable: the agent is told the saving is indicative.
  return analysis.totals.reconciliationStatus === "RECONCILED";
}

function profileFor(extraction: StructuredBillExtraction): BillSupplyProfile | null {
  try {
    if (extraction.supplyProfile) {
      validateBillSupplyProfile(extraction.supplyProfile);
      return extraction.supplyProfile;
    }
    return buildBillSupplyProfile(extraction.extendedFacts);
  } catch {
    return null;
  }
}

function monthlyProfileFor(extraction: StructuredBillExtraction): BillDrivenSimulationContext["consumption"]["monthlyProfile"] {
  if (extraction.monthlyBandDocumentEvidenceStatus !== "DOCUMENT_GROUNDED" || !extraction.monthlyBands) return null;
  return extraction.monthlyBands.map((band) => ({ month: band.month, f1: band.f1, f2: band.f2, f3: band.f3 }));
}

function buildContext(document: BillDocument, version: BillVersion): BillDrivenSimulationContext {
  const contract = version.energyContract as BillContract;
  const extraction = version.structuredBill;
  if (extraction) {
    try { validateStructuredBillExtraction(extraction); } catch { fail("SOURCE_BILL_CONTEXT_UNAVAILABLE"); }
  }
  const structured = extraction ?? null;
  const readProfile = structured ? profileFor(structured) : null;
  const profile = structured && readProfile ? completeSupplyProfile(readProfile, structured) : readProfile;
  // Tony (29/10, RESIDENCY_MISMATCH): "Domestico non residente" can come back as NON_RESIDENTIAL, the enum's name; a
  // domestic supply use is a household whatever that field says, and residency only applies to households.
  const readType = contract.customer?.customerType;
  const customerType = readType === "NON_RESIDENTIAL" && profile?.supplyUseCategory.normalizedValue === "DOMESTIC" ? "RESIDENTIAL" : readType;
  const period = contract.billingPeriod;
  const annual = structured ? known(structured.annualConsumption) : null;
  const periodConsumption = contract.vector === "EE"
    ? { f1: contract.consumption.f1.status === "KNOWN" ? contract.consumption.f1.value : null, f2: contract.consumption.f2.status === "KNOWN" ? contract.consumption.f2.value : null, f3: contract.consumption.f3.status === "KNOWN" ? contract.consumption.f3.value : null, smc: null }
    : { f1: null, f2: null, f3: null, smc: contract.consumption.smc.status === "KNOWN" ? contract.consumption.smc.value : null };
  const residency = customerType === "RESIDENTIAL" && (profile?.domesticResidenceStatus.normalizedValue === "RESIDENT" || profile?.domesticResidenceStatus.normalizedValue === "NON_RESIDENT") ? profile!.domesticResidenceStatus.normalizedValue : null;
  let supplyContext: ElectricitySupplyContext | null = null;
  if (contract.vector === "EE" && profile) {
    try { supplyContext = buildTrustedElectricitySupplyContext(profile, { simulationPeriod: period, sourceBillBinding: { billId: document.id, approvedVersionId: version.versionId }, ...(structured && readProfile ? { powerEvidence: { lines: structured.economicChargeLines ?? [], printedMaximum: readProfile.powerMaximumDrawn, statedBasis: readProfile.powerBillingBasis } } : {}) }); } catch { supplyContext = null; }
  }
  // Tony (29/10, fattura dettagliata BPower senza tensione): a bill that does not print the voltage is in bassa tensione
  // when it is a household (domestic supplies are BT) or at most 30 kW (TIC: BT up to 100 kW), as for the ARERA tables.
  const contractedPower = profile ? parsePower(profile.powerCommitted) : null;
  const availablePower = profile ? parsePower(profile.powerAvailable) : null;
  const inferredLowVoltage = contract.vector === "EE" && (customerType === "RESIDENTIAL" || profile?.supplyUseCategory.normalizedValue === "DOMESTIC" || ((availablePower ?? contractedPower) !== null && (availablePower ?? contractedPower)! > 0 && (availablePower ?? contractedPower)! <= 30));
  // Tony (31/10, SOURCE_BILL_VOLTAGE_MISMATCH): the calculation checks the request against the trusted supply context of the
  // bill, so when that context has a voltage it is the one the offers are chosen and calculated on.
  const voltageLevel: VoltageLevel | null = contract.vector === "EE" ? supplyContext?.voltageLevel ?? contract.supply.voltageLevel ?? (inferredLowVoltage ? "LV" : null) : null;
  const missing: string[] = [];
  if (!customerType) missing.push("customerType");
  if (!period.periodStart || !period.periodEnd) missing.push("billingPeriod");
  if (contract.vector === "EE") {
    if (!contract.supply.pod) missing.push("POD");
    if (!voltageLevel) missing.push("voltageLevel");
    if (periodConsumption.f1 === null) missing.push("F1");
    if (periodConsumption.f2 === null) missing.push("F2");
    if (periodConsumption.f3 === null) missing.push("F3");
    // The supply use (domestic, altri usi) refines regulated charges when read; it never blocks the CTE choice.
  } else {
    if (!contract.supply.pdr) missing.push("PDR");
    if (periodConsumption.smc === null) missing.push("SMC");
  }
  const baselineAmount = structured ? known(structured.totalAmount) : null;
  const useCategory = profile?.supplyUseCategory.normalizedValue;
  const domestic = useCategory === "DOMESTIC" || customerType === "RESIDENTIAL";
  const contractedPowerKw = profile ? parsePower(profile.powerCommitted) : null;
  const billEligibility = deriveBillEligibilityContext({
    customerType,
    residency,
    profile,
    identifiers: contract.customer?.taxIdentifiers,
    evidence: [profile?.supplyUseCategory.rawValue ?? "", profile?.domesticResidenceStatus.rawValue ?? "", ...(structured?.extendedFacts ?? []).map((fact) => fact.value)],
  });
  return {
    tenantId: document.tenantId,
    billId: document.id,
    billVersionId: version.versionId,
    ownerUserId: document.ownerUserId ?? null,
    vector: contract.vector,
    customerType: customerType ?? fail("SOURCE_BILL_CONTEXT_UNAVAILABLE"),
    customerLegalType: billEligibility.customerLegalType,
    supplyUseScope: billEligibility.supplyUseScope,
    identifierTypes: billEligibility.identifierTypes,
    residency,
    supply: {
      pod: contract.vector === "EE" ? contract.supply.pod : null,
      pdr: contract.vector === "GAS" ? contract.supply.pdr : null,
      voltageLevel,
      contractedPowerKw,
      availablePowerKw: profile ? parsePower(profile.powerAvailable) : null,
      maximumDrawnPowerKw: profile ? parsePower(profile.powerMaximumDrawn) : null,
      ...(supplyContext?.bta6PowerEvidence ? { powerQuotaKw: singlePowerKw(bta6PowerBasis(supplyContext.bta6PowerEvidence, billedMonths(period.periodStart, period.periodEnd))) } : {}),
    },
    billingPeriod: period,
    consumption: {
      annual,
      period: periodConsumption,
      monthlyProfile: structured ? monthlyProfileFor(structured) : null,
      ...(structured?.consumptionHistory?.length ? { history: structured.consumptionHistory } : {}),
      correctionCoefficient: contract.vector === "GAS" && contract.consumption.correctionCoefficient.status === "KNOWN" ? contract.consumption.correctionCoefficient.value : null,
    },
    currentSupplier: contract.currentSupplier,
    customerName: contract.customer?.name?.status === "KNOWN" ? contract.customer.name.value : null,
    currentOffer: { name: known(contract.offer.offerName), code: known(contract.offer.offerCode) },
    contractExpiry: structured ? expiryFromFacts(structured) : { status: "UNKNOWN" },
    economicBaseline: baselineAmount === null ? null : { amount: baselineAmount, currency: "EUR", source: "APPROVED_BILL" },
    classification: {
      domestic,
      nonDomestic: useCategory === "OTHER_USE" || useCategory === "PUBLIC_LIGHTING" || useCategory === "PUBLIC_EV_CHARGING" || contract.customer?.customerType === "NON_RESIDENTIAL",
      resident: residency === null ? null : residency === "RESIDENT",
      voltageClass: voltageLevel,
      regulatoryCustomerScope: supplyContext?.regulatoryCustomerScope ?? null,
      bta6Eligible: supplyContext ? supplyContext.regulatoryCustomerScope === "NON_DOMESTIC_BT_BTA6" : null,
      status: missing.length === 0 ? "READY" : "PARTIAL",
    },
    alerts: deriveBillDrivenContextAlerts({ vector: contract.vector, domestic, contractedPowerKw }),
    economicReconciled: economicallyReconciled(version),
    missingRequiredData: missing,
  };
}

export function requestFromContext(context: BillDrivenSimulationContext, taxTreatment: TaxInclusionState, calculationDate: string): unknown {
  const common = { schemaVersion: 1, tenantId: context.tenantId, calculationDate, supplyPeriod: simulationPeriodOf(context.billingPeriod), customerCategory: context.customerType, ...(context.residency ? { residency: context.residency } : {}), currency: "EUR", taxTreatment, sourceBill: { billId: context.billId, version: context.billVersionId } };
  if (context.vector === "EE") {
    const { f1, f2, f3 } = context.consumption.period;
    if (f1 === null || f2 === null || f3 === null || !context.supply.voltageLevel) fail("SOURCE_BILL_DATA_INSUFFICIENT");
    return { ...common, vector: "EE", voltageLevel: context.supply.voltageLevel, consumption: { basis: "PERIOD", unit: "KWH", f1, f2, f3, ...(context.consumption.monthlyProfile ? { monthlyProfile: context.consumption.monthlyProfile } : {}) } };
  }
  const smc = context.consumption.period.smc;
  if (smc === null) fail("SOURCE_BILL_DATA_INSUFFICIENT");
  return { ...common, vector: "GAS", consumption: { basis: "PERIOD", unit: "SMC", smc, correctionCoefficient: context.consumption.correctionCoefficient === null ? { required: false } : { required: true, value: context.consumption.correctionCoefficient } } };
}

/** Seller fixed fees as one monthly amount: per month as written, per year divided by twelve. */
function monthlyFixedFeeOf(fees: readonly { readonly amount: number; readonly unit: string; readonly monthlyEquivalent?: number }[]): number | null {
  const monthly = fees.map((fee) => fee.monthlyEquivalent ?? (fee.unit === "EUR_PER_MONTH" || fee.unit === "EUR_PER_POD" ? fee.amount : fee.unit === "EUR_PER_YEAR" ? fee.amount / 12 : null));
  return monthly.length && monthly.every((value) => value !== null) ? Math.round((monthly as number[]).reduce((sum, value) => sum + value, 0) * 100) / 100 : null;
}
function scopeOf(contract: CteArchiveVersion["contract"]): CteEligibilityCandidate["scope"] {
  const eligibility = contract.eligibility;
  const allowed = eligibility.allowedCustomerTypes ?? [];
  const customer = allowed.includes("BOTH") || (allowed.includes("CONSUMER") && allowed.includes("BUSINESS")) ? "Consumer e Business" : allowed.includes("BUSINESS") ? "Business" : allowed.includes("CONSUMER") ? "Consumer" : eligibility.customerTypes.length === 2 ? "Consumer e Business" : eligibility.customerTypes.includes("NON_RESIDENTIAL") ? "Business" : eligibility.customerTypes.includes("RESIDENTIAL") ? "Consumer" : "Non indicato";
  const rule = eligibility.annualConsumptionRule;
  const unit = rule?.unit === "SMC_PER_YEAR" ? "Smc/anno" : "kWh/anno";
  return { customer, voltage: "voltageLevels" in eligibility ? [...(eligibility as { voltageLevels: readonly string[] }).voltageLevels] : [], consumption: rule ? `${rule.operator} ${new Intl.NumberFormat("it-IT").format(rule.value)} ${unit}` : null, uses: [...(eligibility.allowedSupplyUses ?? [])] };
}
function termsOf(contract: CteArchiveVersion["contract"]): CteEligibilityCandidate["terms"] {
  const pricing = contract.pricing;
  const spread = pricing.mode === "INDEXED" ? pricing.spread.amount : pricing.spread.status === "DECLARED" ? pricing.spread.component.amount : null;
  return { fixedPrice: pricing.mode === "FIXED" ? pricing.fixedPrice.amount : null, spread, priceUnit: contract.vector === "GAS" ? "EUR_PER_SMC" : "EUR_PER_KWH", monthlyFixedFee: monthlyFixedFeeOf(contract.commercialTerms.fixedFees) };
}

function firstOfMonth(date: Date, offset = 0): string { return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + offset, 1)).toISOString().slice(0, 10); }
/**
 * The calculation runs on whole months: a bill dated 1-30 September is September, one dated 1 August - 1 September is August.
 * The end date is read as the last billed day unless it already falls on the 1st; partial months round to the nearer boundary.
 */
export function simulationPeriodOf(period: { readonly periodStart: string; readonly periodEnd: string }): { readonly periodStart: string; readonly periodEnd: string } {
  const start = new Date(`${period.periodStart}T00:00:00Z`);
  const end = new Date(`${period.periodEnd}T00:00:00Z`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return period;
  const periodStart = start.getUTCDate() <= 15 ? firstOfMonth(start) : firstOfMonth(start, 1);
  const exclusive = end.getUTCDate() === 1 ? end : new Date(end.getTime() + 86_400_000);
  const periodEnd = exclusive.getUTCDate() <= 15 ? firstOfMonth(exclusive) : firstOfMonth(exclusive, 1);
  // A bill shorter than a month counts as the month it started in.
  return periodEnd > periodStart ? { periodStart, periodEnd } : { periodStart: firstOfMonth(start), periodEnd: firstOfMonth(start, 1) };
}

function offerMetadata(record: CteArchiveRecord, version: CteArchiveVersion, offer: CalculationReadyOffer | null, status: CteEligibilityCandidate["eligibilityStatus"], reason: string, calculationReadiness: CteEligibilityCandidate["calculationReadiness"] = "READY", reasonCodes: readonly EligibilityReasonCode[] = []): CteEligibilityCandidate {
  const contract = version.contract;
  const finalStatus = calculationReadiness === "NOT_READY" || reason === "REVIEW_REQUIRED" ? "BLOCKED" : status === "COMPATIBLE" ? "ELIGIBLE" : "NOT_ELIGIBLE";
  return { cteId: record.cteId, archiveId: record.archiveId, cteVersionId: version.versionId, cteVersion: contract.version, supplier: contract.supplier.name, offer: { name: contract.offer.name, code: contract.offer.code }, validity: contract.validity, pricingType: offer?.pricing.mode ?? null, pricingReference: offer?.pricing.reference ?? null, ...(() => { try { return { terms: termsOf(contract) }; } catch { return {}; } })(), ...(() => { try { return { scope: scopeOf(contract) }; } catch { return {}; } })(), eligibilityStatus: status, compatibilityReason: reason, calculationReadiness, ...(reasonCodes.length ? { reasonCodes } : {}), finalStatus, overrideRequestable: finalStatus === "NOT_ELIGIBLE" && reasonCodes.length > 0 && reasonCodes.every(isEligibilityOverrideable) };
}

async function applyAuthorizedOverride(principal: AuthenticatedPrincipal, repositories: BillDrivenRepositories, context: BillDrivenSimulationContext, candidate: CteEligibilityCandidate): Promise<CteEligibilityCandidate> {
  if (!repositories.eligibilityOverrides || candidate.finalStatus !== "NOT_ELIGIBLE" || !candidate.reasonCodes?.length || !candidate.reasonCodes.every(isEligibilityOverrideable)) return candidate;
  const records = await repositories.eligibilityOverrides.list(principal.tenantId);
  const at = new Date().toISOString();
  const matches = records
    .map((record) => record.payload as EligibilityOverride)
    .filter((override) => override.status === "AUTHORIZED" && override.billId === context.billId && override.billVersionId === context.billVersionId && override.cteId === candidate.cteId && (!override.expiresAt || override.expiresAt > at) && candidate.reasonCodes!.every((reason) => override.overrideScope.includes(reason as never)));
  if (!matches.length) return candidate;
  // Tony (20/11/2026): an authorization whose author lost "Può forzare" is no longer offered.
  const authorityOf = await forcingAuthorityReader(repositories, principal.tenantId, forcingActorOf(principal));
  const match = matches.find((override) => overrideAuthorityHolds(override, (userId) => authorityOf(userId, at)));
  return match ? { ...candidate, finalStatus: "ELIGIBLE_BY_OVERRIDE", eligibilityOverrideId: match.overrideId } : candidate;
}

/** Tony 17/12/2026: the last day of validity and expiry is included (expired from the following day). */
function expired(value: string, asOf: string): boolean { return value < asOf; }

type AnnualRule = { readonly operator: ">" | ">=" | "<" | "<=" | "="; readonly value: number };
/** The CTE's annual consumption band: the reviewed rule, or the threshold written in the offer name (Be Strong >80.000 kWh/A). */
function annualConsumptionRulesOf(contract: CteArchiveVersion["contract"]): readonly AnnualRule[] {
  const rule = contract.eligibility.annualConsumptionRule;
  const named = /([<>]=?)\s*(\d{1,3}(?:[.\s]\d{3})+|\d+)\s*(?:kwh|smc)/i.exec(contract.offer.name ?? "");
  // Both the reviewed band and the threshold in the offer name must hold.
  return [...(rule ? [{ operator: rule.operator, value: rule.value }] : []), ...(named ? [{ operator: named[1] as AnnualRule["operator"], value: Number(named[2].replace(/[.\s]/g, "")) }] : [])];
}
function annualConsumptionWithin(rule: AnnualRule, annual: number | null): boolean {
  if (annual === null) return false;
  switch (rule.operator) {
    case ">": return annual > rule.value;
    case ">=": return annual >= rule.value;
    case "<": return annual < rule.value;
    case "<=": return annual <= rule.value;
    case "=": return annual === rule.value;
  }
}
/**
 * Annual consumption from the bill; when it does not print it, the average monthly consumption times 12 (Tony 29/10), on
 * the bill's consumption history when it shows a valid one (Tony 30/10), else on the months billed (Tony 12/11, opzione B).
 * The estimate keeps its origin and full precision (annual-consumption.ts) and is never the declared value.
 */
export function annualConsumptionDetailOf(context: Pick<BillDrivenSimulationContext, "vector" | "consumption" | "billingPeriod">): AnnualConsumption {
  const period = context.consumption.period;
  const billed = context.vector === "EE" ? (period.f1 ?? 0) + (period.f2 ?? 0) + (period.f3 ?? 0) : period.smc ?? 0;
  const billedMonthTotals = context.vector === "EE" ? context.consumption.monthlyProfile?.map((month) => ({ month: month.month, quantity: month.f1 + month.f2 + month.f3 })) ?? null : null;
  return resolveAnnualConsumption({ declared: context.consumption.annual, billed, periodStart: context.billingPeriod.periodStart, periodEnd: context.billingPeriod.periodEnd, history: context.consumption.history ?? null, billedMonthTotals });
}
export function annualConsumptionOf(context: Pick<BillDrivenSimulationContext, "vector" | "consumption" | "billingPeriod">): number | null {
  return annualConsumptionDetailOf(context).value;
}

async function evaluateCte(repository: BillDrivenRepositories["marketArchiveRepository"], context: BillDrivenSimulationContext, record: CteArchiveRecord, version: CteArchiveVersion, taxTreatment?: TaxInclusionState, asOf = romeToday(), today: string = romeToday()): Promise<CteEligibilityCandidate> {
  let offer: CalculationReadyOffer;
  try {
    offer = toCalculationReadyOffer(version.contract);
    assertCalculationReadyFees([...offer.fixedFees, ...offer.variableFees, ...offer.oneOffFees, ...offer.commercialDiscounts, ...(offer.imbalance.status === "DECLARED" ? [offer.imbalance.component] : [])]);
  } catch { return offerMetadata(record, version, null, "NOT_COMPATIBLE", "CALCULATION_READY_INVALID", "NOT_READY", ["CALCULATION_NOT_READY"]); }
  // Tony 17/12/2026: a CTE on the 300/05 parameter (PUNop) is never calculated with the PUN Index in its place.
  // Tony 17/12/2026: a CTE on the monthly PUN Index GME (source not configured) is «non determinabile», never priced on the bands.
  const unsupportedIndex = unsupportedPriceIndex(version.contract);
  if (unsupportedIndex) { const code = unsupportedIndexCode(unsupportedIndex); return offerMetadata(record, version, offer, "NOT_COMPATIBLE", code, "NOT_READY", [code]); }
  if (commercialStatusOf(record) !== "ACTIVE") return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "CTE_NOT_ACTIVE");
  if (version.status !== "APPROVED" || version.contract.approval.status !== "APPROVED") return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "REVIEW_REQUIRED", "NOT_READY", ["REVIEW_REQUIRED"]);
  // Tony 17/12/2026 (14:08Z): the CTE must be subscribable on the server's Italian day as well, whatever calculation date the
  // request carries: an expired CTE cannot be used through a direct API call with an earlier date.
  const saleToday = cteSaleState(version.contract, today);
  if (saleToday === "EXPIRED" || saleToday === "EXPIRY_UNVERIFIABLE" || expired(offer.validity.periodEnd, asOf) || (offer.expiry.status === "EXPIRES_ON" && expired(offer.expiry.date, asOf))) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "CTE_EXPIRED", "READY", ["EXPIRED_CTE"]);
  if (offer.vector !== context.vector) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "VECTOR_MISMATCH");
  // The competitor bill is only the consumption basis: the CTE must be subscribable today, not during the past bill period.
  if (offer.validity.periodStart > asOf || saleToday === "NOT_YET_ACTIVE") return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "CTE_VALIDITY_MISMATCH", "READY", ["VALIDITY_MISMATCH"]);
  // Candidate rule for a competitor bill: first Consumer or Business, then the annual consumption band, then the voltage.
  // Tony (29/10): the commercial conditions below can be authorized for one bill by whoever holds the permission, so each one
  // is collected instead of stopping here; the checks that make the calculation impossible still run after them.
  const mismatches: { readonly reason: string; readonly code: EligibilityReasonCode }[] = [];
  const mismatch = (reason: string, code: EligibilityReasonCode) => { if (!mismatches.some((item) => item.code === code)) mismatches.push({ reason, code }); };
  if (!version.contract.eligibility.customerTypes.includes(context.customerType)) mismatch("CUSTOMER_NOT_ELIGIBLE", "CUSTOMER_LEGAL_TYPE_MISMATCH");
  // Offers named for one kind of supply only fit that supply: "per MT" needs medium voltage, "Condomini" a condominium holder.
  const offerName = version.contract.offer.name ?? "";
  if (context.vector === "EE" && context.supply.voltageLevel && /\bMT\b/.test(offerName) && context.supply.voltageLevel !== "MV") mismatch("VOLTAGE_NOT_ELIGIBLE", "VOLTAGE_MISMATCH");
  if (context.vector === "EE" && context.supply.voltageLevel && /\bBT\b/.test(offerName) && context.supply.voltageLevel !== "LV") mismatch("VOLTAGE_NOT_ELIGIBLE", "VOLTAGE_MISMATCH");
  if (/condomin/i.test(offerName) && !/condomin|\bcond\.?\s/i.test(context.customerName ?? "")) mismatch("CONDOMINIUM_ONLY", "CONDOMINIUM_ONLY");
  const annual = annualConsumptionOf(context);
  if (annual !== null && annualConsumptionRulesOf(version.contract).some((rule) => !annualConsumptionWithin(rule, annual))) mismatch("CONSUMPTION_NOT_ELIGIBLE", "CONSUMPTION_THRESHOLD_MISMATCH");
  if (annual === null && annualConsumptionRulesOf(version.contract).length) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "CONSUMPTION_NOT_ELIGIBLE");
  if (context.vector === "EE" && version.contract.vector === "EE" && !context.supply.voltageLevel) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "VOLTAGE_NOT_ELIGIBLE", "READY", ["VOLTAGE_MISMATCH"]);
  if (context.vector === "EE" && version.contract.vector === "EE" && context.supply.voltageLevel && !version.contract.eligibility.voltageLevels.includes(context.supply.voltageLevel)) mismatch("VOLTAGE_NOT_ELIGIBLE", "VOLTAGE_MISMATCH");
  if (taxTreatment !== undefined && offer.taxTreatment !== taxTreatment) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "TAX_TREATMENT_INCOMPATIBLE");
  const feeUnits = [...offer.fixedFees, ...offer.variableFees, ...offer.oneOffFees, ...offer.commercialDiscounts, ...(offer.imbalance.status === "DECLARED" ? [offer.imbalance.component] : [])].map((fee) => fee.unit);
  if (feeUnits.some((unit) => context.vector === "EE" ? unit === "EUR_PER_SMC" : unit === "EUR_PER_KWH")) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "FEE_UNIT_MISMATCH");
  if (context.missingRequiredData.length > 0) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "BILL_DATA_INSUFFICIENT", "NOT_READY", ["CALCULATION_NOT_READY"]);
  if (mismatches.length) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", mismatches[0].reason, "READY", mismatches.map((item) => item.code));
  const indexed = offer.pricing.mode === "INDEXED";
  if (indexed && monthsInSimulationPeriod(simulationPeriodOf(context.billingPeriod)).length > 1 && !context.consumption.monthlyProfile) return offerMetadata(record, version, offer, "NOT_COMPATIBLE", "MONTHLY_PROFILE_REQUIRED");
  if (indexed) {
    const index = offer.pricing.reference;
    for (const month of monthsInSimulationPeriod(simulationPeriodOf(context.billingPeriod))) {
      const market = await queryApprovedHistoricalMarketData(repository, context.tenantId, `${month}-15`, context.vector);
      if (!market.some((candidate) => candidate.month === month && candidate.index === index)) return offerMetadata(record, version, offer, "COMPATIBLE", "COMPATIBLE_MARKET_DATA_UNAVAILABLE", "MARKET_DATA_MISSING");
    }
  }
  return offerMetadata(record, version, offer, "COMPATIBLE", "COMPATIBLE");
}

/**
 * The indexes a quote needs come from the official sources (PUN from GME, PSV from ARERA).
 * When a bill month is not in the archive yet, it is fetched and approved now instead of waiting for the nightly refresh.
 */
async function ensureOfficialIndexes(repositories: BillDrivenRepositories, context: BillDrivenSimulationContext): Promise<void> {
  // Tony (14/12/2026, «AREA DI PROVA»): tests never start an acquisition or synchronisation of official data; the Area di
  // Prova reads only what the normal official-data procedures already stored for it (a missing month stays missing).
  if (isTestAreaTenant(context.tenantId)) return;
  const months = monthsInSimulationPeriod(simulationPeriodOf(context.billingPeriod));
  const index = context.vector === "EE" ? "PUN" : "PSV";
  const stored = await repositories.marketArchiveRepository.list(context.tenantId);
  if (months.every((month) => stored.some((record) => record.status === "APPROVED" && record.vector === context.vector && record.index === index && record.month === month))) return;
  // Only the runtime wiring carries the refresh stores; callers without them never reach the network.
  if (!repositories.marketRefreshState || !repositories.marketRefreshRuns || !repositories.marketRefreshLocks) return;
  try {
    if (context.vector === "GAS") { await runPsvMarketRefresh({ tenantId: context.tenantId, repositories }); return; }
    await runPunMarketRefresh({ tenantId: context.tenantId, repositories: { marketArchiveRepository: repositories.marketArchiveRepository, marketRefreshState: repositories.marketRefreshState, marketRefreshRuns: repositories.marketRefreshRuns, marketRefreshLocks: repositories.marketRefreshLocks }, trigger: "MANUAL" });
  } catch {
    // A source outage leaves those CTEs marked as missing the index, as before.
  }
}

/**
 * Tony 22/12/2026 (regola 8): archive id → approved version enabled by its latest normative validation (VALIDATA).
 * A CTE approved before the validation existed, or whose latest validation is DA_CHIARIRE, is absent. null when the
 * runtime has no validation store (isolated unit fixtures only; the production and local adapters always have one).
 */
export async function validatedArchiveVersions(repositories: BillDrivenRepositories, tenantId: string): Promise<ReadonlyMap<string, string> | null> {
  if (!repositories.cteValidations) return null;
  const latest = new Map<string, CteValidationRecord>();
  for (const item of await repositories.cteValidations.list(tenantId)) {
    const validation = item.payload;
    if (validation.tenantId !== tenantId || !validation.archiveId) continue;
    const before = latest.get(validation.archiveId);
    if (!before || validation.at >= before.at) latest.set(validation.archiveId, validation);
  }
  const enabled = new Map<string, string>();
  for (const [archiveId, validation] of latest) if (validation.result.outcome === "VALIDATA" && validation.archiveVersionId) enabled.set(archiveId, validation.archiveVersionId);
  return enabled;
}

export async function prepareBillDrivenSimulation(principal: AuthenticatedPrincipal, repositories: BillDrivenRepositories, billId: string, taxTreatment?: TaxInclusionState, asOf: string = romeToday(), today: string = romeToday()): Promise<BillDrivenPreparation> {
  if (typeof billId !== "string" || !billId.trim()) fail("SOURCE_BILL_ID_REQUIRED");
  const documentValue = await getBillInScope(principal, repositories, billId);
  if (!documentValue) fail("SOURCE_BILL_NOT_FOUND");
  const document = documentValue as BillDocument;
  const version = approvedVersion(document);
  const context = buildContext(document, version);
  // Tony (17/11/2026): only a bill whose whole supply period lies in the last five months (server date) can be quoted.
  const admission = supplyPeriodAdmission(context.billingPeriod, today);
  if (!admission.admitted) fail(admission.code);
  const records = await repositories.cteArchiveRepository.list(principal.tenantId);
  const hierarchy = repositories.orgChain && repositories.cteAssignments ? await loadHierarchyAccess(principal, { foundationMemberships: repositories.foundationMemberships, orgChain: repositories.orgChain, cteAssignments: repositories.cteAssignments }, asOf) : null;
  if (hierarchy) assertSimulationWithinLimits(hierarchy, context.vector, context.customerType);
  await ensureOfficialIndexes(repositories, context);
  // PUN and PSV outside the six operational months are never read, even before a refresh retires them.
  const marketView = operationalMarketView(repositories.marketArchiveRepository, today);
  const candidates: CteEligibilityCandidate[] = [];
  const unlisted: UnlistedCte[] = [];
  // Tony (29/10, "la BE SMILE non la propone, ed è presente in archivio"): a CTE of the bill's commodity that is in the
  // archive but not offered still says why (not approved, not assigned, assignment expired), so the operator knows what to fix.
  // A CTE assigned to someone else stays hidden from the operator.
  const unlist = (record: CteArchiveRecord, reason: UnlistedCte["reason"]) => {
    if (record.vector !== context.vector || commercialStatusOf(record) === "DELETED") return;
    if (reason === "NOT_ASSIGNED") return;
    const contract = (currentApprovedCteVersion(record) ?? record.versions.find((item) => item.versionId === record.currentWorkingVersionId) ?? record.versions.at(-1))?.contract;
    unlisted.push({ archiveId: record.archiveId, supplier: contract?.supplier.name ?? "", offer: { name: contract?.offer.name ?? "", code: contract?.offer.code ?? record.cteId }, reason });
  };
  const validated = await validatedArchiveVersions(repositories, principal.tenantId);
  for (const record of records) {
    // CTEs outside the operator's assignment or validity window are not offered at all.
    const usability = hierarchy ? cteUsability(hierarchy, record.archiveId) : "USABLE";
    if (usability !== "USABLE") { unlist(record, usability === "EXPIRED" ? "ASSIGNMENT_EXPIRED" : usability === "NOT_YET_VALID" ? "ASSIGNMENT_NOT_YET_VALID" : usability); continue; }
    const current = currentApprovedCteVersion(record);
    if (!current) { unlist(record, "NOT_APPROVED"); continue; }
    // Tony 22/12/2026 (regola 8): «La validazione normativa della CTE deve precedere la sua utilizzabilità nel motore.»
    // Usable only when the latest validation of this archive is VALIDATA for the approved version in use.
    if (validated && validated.get(record.archiveId) !== current.versionId) { candidates.push(offerMetadata(record, current, null, "NOT_COMPATIBLE", "CTE_VALIDATION_REQUIRED", "NOT_READY", ["REVIEW_REQUIRED"])); continue; }
    candidates.push(await applyAuthorizedOverride(principal, repositories, context, await evaluateCte(marketView, context, record, current, taxTreatment, asOf, today)));
  }
  return { context, candidates, ...(unlisted.length ? { unlisted } : {}), canAuthorizeCte: hierarchy ? canAuthorizeCte(hierarchy) : false };
}

export async function listBillDrivenSources(principal: AuthenticatedPrincipal, repositories: Pick<RuntimeRepositories, "billRepository" | "foundationMemberships"> & { readonly orgChain?: RuntimeRepositories["orgChain"] }): Promise<readonly Record<string, unknown>[]> {
  const documents = (await repositories.billRepository.list(principal.tenantId)).filter((document) => document.tenantId === principal.tenantId && document.currentApprovedVersionId !== null && document.lifecycleState !== "DELETED" && document.lifecycleState !== "SCHEDULED_DELETION");
  const scoped: BillDocument[] = [];
  for (const document of documents) {
    const visible = await getBillInScope(principal, repositories, document.id);
    if (visible) {
      try { approvedVersion(visible); scoped.push(visible); } catch { /* An approved pointer without an authoritative contract is not a usable source. */ }
    }
  }
  const today = romeToday();
  return scoped.map((document) => {
    const versionId = document.currentApprovedVersionId as string;
    const version = document.versions.find((candidate) => candidate.versionId === versionId);
    const contract = version?.energyContract;
    const period = contract?.billingPeriod ?? null;
    return { billId: document.id, billVersionId: versionId, tenantId: document.tenantId, ownerUserId: document.ownerUserId ?? null, vector: contract?.vector ?? null, supplier: contract?.currentSupplier ?? null, period, status: "APPROVED", tooOld: period?.periodStart ? supplyPeriodTooOld(period, today) : false, ...(period ? { admission: supplyPeriodAdmission(period, today) } : {}), quoteWindowStart: quoteWindowStart(today) };
  });
}

/**
 * Tony 17/12/2026 (14:08Z): server-side gate for every new calculation. The CTE is usable for the whole of its last day
 * (Europe/Rome) and no longer from 00:00 of the following Italian day, whatever date the client sends. A CTE removed from
 * the operating archive, or whose expiry cannot be verified, is refused as well.
 */
export function assertCteUsableToday(record: CteArchiveRecord, version: CteArchiveVersion, today: string): void {
  if (commercialStatusOf(record) !== "ACTIVE") fail("CTE_NOT_ACTIVE");
  const state = cteSaleState(version.contract, today);
  if (state === "EXPIRED" || state === "EXPIRY_UNVERIFIABLE") fail("CTE_EXPIRED");
  if (state === "NOT_YET_ACTIVE") fail("CTE_VALIDITY_MISMATCH");
}

export async function resolveBillDrivenExecution(principal: AuthenticatedPrincipal, repositories: BillDrivenRepositories, input: BillDrivenExecutionInput): Promise<BillDrivenResolvedExecution> {
  const prepared = await prepareBillDrivenSimulation(principal, repositories, input.billId, input.taxTreatment, input.calculationDate, input.today ?? romeToday());
  if (prepared.context.billVersionId !== input.billVersionId) fail("SOURCE_BILL_VERSION_MISMATCH");
  const candidateValue = prepared.candidates.find((item) => item.archiveId === input.cteId || item.cteId === input.cteId);
  if (!candidateValue) fail("CTE_NOT_COMPATIBLE");
  const candidate = candidateValue as CteEligibilityCandidate;
  let overrideProvenance: EligibilityOverrideProvenance | undefined;
  if (candidate.calculationReadiness !== "READY" || candidate.finalStatus === "BLOCKED") fail(candidate.reasonCodes?.[0] ?? candidate.calculationReadiness);
  if (candidate.eligibilityStatus !== "COMPATIBLE") {
    const overrideId = input.eligibilityOverrideId;
    const mismatchReasons = candidate.reasonCodes;
    if (!overrideId) fail(candidate.compatibilityReason);
    if (!mismatchReasons || mismatchReasons.length === 0) fail(candidate.compatibilityReason);
    const verified = await assertUsableEligibilityOverride(principal, repositories as RuntimeRepositories, { overrideId: overrideId as string, billId: input.billId, billVersionId: input.billVersionId, cteId: candidate.cteId, mismatchReasons: mismatchReasons as readonly EligibilityReasonCode[], now: input.calculationDate });
    overrideProvenance = verified.provenance;
  }
  if (candidate.cteVersionId !== input.cteVersionId) fail("CTE_VERSION_MISMATCH");
  const recordValue = await repositories.cteArchiveRepository.get(principal.tenantId, candidate.archiveId);
  if (!recordValue) fail("CTE_NOT_FOUND");
  const record = recordValue as CteArchiveRecord;
  const versionValue = currentApprovedCteVersion(record);
  if (!versionValue || versionValue.versionId !== input.cteVersionId) fail("CTE_VERSION_MISMATCH");
  const approvedCteRecord = record;
  const approvedCteVersion = versionValue as CteArchiveVersion;
  assertCteUsableToday(record, approvedCteVersion, input.today ?? romeToday());
  const offer = toCalculationReadyOffer(approvedCteVersion.contract);
  const raw = requestFromContext(prepared.context, input.taxTreatment, input.calculationDate);
  const simulation = parseSimulationRequest(raw, principal.tenantId);
  if (overrideProvenance) {
    (simulation as SimulationRequest & { eligibilityOverride?: EligibilityOverrideProvenance }).eligibilityOverride = overrideProvenance;
  }
  return { binding: { tenantId: principal.tenantId, userId: principal.userId, billId: input.billId, billVersionId: input.billVersionId, selectedCteId: approvedCteRecord.cteId, selectedCteVersionId: approvedCteVersion.versionId, ...(overrideProvenance ? { eligibilityOverride: overrideProvenance } : {}) }, context: prepared.context, cte: { record: approvedCteRecord, version: approvedCteVersion, offer }, simulation };
}

export { NO_STORE_HEADERS };
