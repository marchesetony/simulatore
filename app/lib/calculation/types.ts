import type { CustomerResidency, CustomerType, TaxInclusionState, VoltageLevel } from "../energy/types";
import type { RegulatoryValueComponentCode, RegulatoryCustomerScope, RegulatoryVariant } from "../foundation/regulatory-types";
import type { CtePassThroughKind } from "../cte/types";
import type { EligibilityOverrideProvenance } from "../eligibility/override";

export const CALCULATION_SCHEMA_VERSION = 1 as const;
export const CALCULATION_ENGINE_VERSION = "1" as const;
export const CALCULATION_CURRENCY = "EUR" as const;

export interface SimulationPeriod {
  readonly periodStart: string;
  readonly periodEnd: string;
}

export interface SourceBillReference {
  readonly billId: string;
  /** Compatibility field: canonical BillVersion.versionId, never versionNumber. */
  readonly version: string;
}

export interface SimulationBaseline {
  readonly totalCommercialCost: number;
  readonly comparisonCost?: number;
  readonly costScope?: CalculationCostScope;
  readonly currency: "EUR";
  readonly taxTreatment: TaxInclusionState;
  readonly supplyPeriod: SimulationPeriod;
}

export interface SimulationRequestBase {
  readonly schemaVersion: typeof CALCULATION_SCHEMA_VERSION;
  readonly tenantId: string;
  readonly calculationDate: string;
  readonly supplyPeriod: SimulationPeriod;
  readonly customerCategory: CustomerType;
  readonly residency?: CustomerResidency;
  readonly currency: "EUR";
  readonly taxTreatment: TaxInclusionState;
  readonly sourceBill?: SourceBillReference;
  readonly baseline?: SimulationBaseline;
  /** Server-issued provenance only; never accepted from the browser execution payload. */
  readonly eligibilityOverride?: EligibilityOverrideProvenance;
}

export interface ElectricityMonthlyProfile {
  readonly month: string;
  readonly f1: number;
  readonly f2: number;
  readonly f3: number;
}

export interface ElectricityConsumptionInput {
  readonly basis: "PERIOD" | "ANNUAL";
  readonly unit: "KWH";
  readonly f1: number;
  readonly f2: number;
  readonly f3: number;
  readonly monthlyProfile?: readonly ElectricityMonthlyProfile[];
}

export interface ElectricitySimulationRequest extends SimulationRequestBase {
  readonly vector: "EE";
  readonly voltageLevel: VoltageLevel;
  readonly consumption: ElectricityConsumptionInput;
}

export interface GasMonthlyProfile {
  readonly month: string;
  readonly smc: number;
}

export interface GasCorrectionCoefficient {
  readonly required: boolean;
  readonly value?: number;
}

export interface GasConsumptionInput {
  readonly basis: "PERIOD" | "ANNUAL";
  readonly unit: "SMC";
  readonly smc: number;
  readonly monthlyProfile?: readonly GasMonthlyProfile[];
  readonly correctionCoefficient: GasCorrectionCoefficient;
}

export interface GasSimulationRequest extends SimulationRequestBase {
  readonly vector: "GAS";
  readonly consumption: GasConsumptionInput;
}

export type SimulationRequest = ElectricitySimulationRequest | GasSimulationRequest;

export type CalculationExclusionCode =
  | "TENANT_MISMATCH"
  | "VECTOR_MISMATCH"
  | "CTE_NOT_APPROVED"
  | "CTE_COMMERCIAL_BLOCKED"
  | "CTE_COMMERCIAL_DELETED"
  | "CTE_EXPIRED"
  | "CTE_VALIDITY_MISMATCH"
  | "CUSTOMER_NOT_ELIGIBLE"
  | "VOLTAGE_NOT_ELIGIBLE"
  | "TAX_TREATMENT_INCOMPATIBLE"
  | "CURRENCY_INCOMPATIBLE"
  | "CALCULATION_READY_INVALID"
  | "CALCULATION_INPUT_INVALID"
  | "MONTHLY_PROFILE_REQUIRED"
  | "MARKET_DATA_MISSING"
  | "MARKET_DATA_INVALID"
  | "CORRECTION_COEFFICIENT_REQUIRED"
  | "FEE_UNIT_MISMATCH"
  | "IMBALANCE_UNAVAILABLE"
  | "ONE_OFF_FEE_UNIT_INVALID"
  | "COMPARISON_INCOMPATIBLE"
  /** Tony 17/12/2026: CTE on the 300/05 parameter (PUNop), an index the engine does not support yet. */
  | "PRICE_INDEX_UNSUPPORTED"
  /** Tony 17/12/2026: CTE on the monthly PUN Index GME, whose official source is not configured («Fonte non configurata»). */
  | "PUN_INDEX_SOURCE_NOT_CONFIGURED"
  /** Tony 18/12/2026: gas CTE whose PSV definition does not correspond to the archived ARERA CMEM (or is not defined). */
  | "GAS_INDEX_NOT_VERIFIED";

export interface CalculationExclusion {
  readonly archiveId: string;
  readonly cteId: string;
  readonly vector: "EE" | "GAS";
  readonly supplier: string;
  readonly offerCode: string;
  readonly cteVersion: string | null;
  readonly code: CalculationExclusionCode;
  readonly message: string;
}

export interface CalculationMoney {
  readonly amount: number;
  readonly minorUnits: number;
  readonly currency: "EUR";
}

export interface CalculationComponent {
  readonly componentId: string;
  readonly category: "ENERGY" | "FIXED_FEE" | "VARIABLE_FEE" | "IMBALANCE" | "ONE_OFF_FEE" | "DISCOUNT" | "REGULATED_ENERGY" | "REGULATED_POWER" | "REGULATED_FIXED";
  readonly label: string;
  readonly sign: "CHARGE" | "DISCOUNT";
  readonly amount: CalculationMoney;
  readonly formulaId: string;
  readonly formulaInputs: Readonly<Record<string, string | number | boolean>>;
}

export interface RegulatoryDataReference {
  readonly componentCode: RegulatoryValueComponentCode;
  readonly customerScope: RegulatoryCustomerScope;
  readonly normalizedUnit: string;
  readonly regulatoryVariant?: RegulatoryVariant;
  readonly normalizedValue: number;
  readonly applicationBasis: string;
  readonly regulatoryRecordId: string;
  readonly checksum: string;
  readonly officialIdentifier: string;
  readonly sourceReference: string;
  readonly segmentStart: string;
  readonly segmentEnd: string;
  readonly sourceSha256?: string;
  readonly publicationDate?: string;
}

export interface RegulatoryData {
  readonly references: readonly RegulatoryDataReference[];
}

export type CalculationCostScope = "COMMERCIAL_ONLY" | "COMMERCIAL_PLUS_REGULATED_PARTIAL" | "COMMERCIAL_PLUS_REGULATED_NET_OF_TAX_COMPLETE";
export type RegulatedComponentIncluded = "UC3_ENERGY" | "UC6_ENERGY" | "UC6_POWER" | "UC6_FIXED" | "NETWORK_FIXED" | "NETWORK_POWER" | "NETWORK_ENERGY" | "METERING_FIXED" | "TRANSMISSION_ENERGY" | "ARIM_FIXED" | "ARIM_POWER" | "ARIM_ENERGY" | "ASOS_FIXED" | "ASOS_POWER" | "ASOS_ENERGY" | "DISPATCHING_TOTAL_ENERGY";
export const DOMESTIC_NET_OF_TAX_COMPLETE_COMPONENTS = ["NETWORK_FIXED", "NETWORK_POWER", "TRANSMISSION_ENERGY", "UC3_ENERGY", "UC6_ENERGY", "UC6_POWER", "ASOS_ENERGY", "ARIM_ENERGY", "DISPATCHING_TOTAL_ENERGY"] as const satisfies readonly RegulatedComponentIncluded[];

export interface CalculationMarketReference {
  readonly recordId: string;
  readonly version: string;
  readonly vector: "EE" | "GAS";
  readonly index: "PUN" | "PSV";
  readonly month: string;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
}

export interface CalculationResult {
  readonly schemaVersion: typeof CALCULATION_SCHEMA_VERSION;
  readonly engineVersion: typeof CALCULATION_ENGINE_VERSION;
  readonly calculationId: string;
  readonly fingerprint: string;
  readonly calculatedAt: string;
  readonly tenantId: string;
  readonly vector: "EE" | "GAS";
  readonly customerCategory: CustomerType;
  readonly voltageLevel?: VoltageLevel;
  readonly calculationDate: string;
  readonly supplyPeriod: SimulationPeriod;
  readonly currency: "EUR";
  readonly taxTreatment: TaxInclusionState;
  readonly normalizedInput: SimulationRequest;
  readonly sourceCte: { readonly archiveId: string; readonly cteId: string; readonly versionId: string; readonly version: string; readonly supplier: string; readonly offerCode: string };
  readonly marketData: readonly CalculationMarketReference[];
  readonly components: readonly CalculationComponent[];
  readonly totalCommercialCost: CalculationMoney;
  readonly totalRegulatedSubsetCost: CalculationMoney | null;
  readonly totalCommercialPlusRegulatedSubsetCost: CalculationMoney | null;
  readonly costScope: CalculationCostScope;
  readonly regulatedComponentsIncluded: readonly RegulatedComponentIncluded[];
  readonly regulatoryData: RegulatoryData;
  readonly unitCost: { readonly amount: number; readonly unit: "EUR_PER_KWH" | "EUR_PER_SMC"; readonly currency: "EUR" };
  readonly savingsVsBaseline: CalculationMoney | null;
  readonly warnings: readonly string[];
  readonly roundingPolicy: "ROUND_HALF_UP_TO_CENT_PER_COMPONENT";
  readonly contractualPassThroughCompleteness?: "COMPLETE" | "PARTIAL";
  readonly contractualPassThroughStates?: readonly ContractualPassThroughStatus[];
  readonly bta6NetOfTaxCompleteCandidate?: boolean;
}

export type ContractualPassThroughState = "RESOLVED_EXPLICIT" | "RESOLVED_INCLUDED" | "RESOLVED_NOT_APPLICABLE" | "UNRESOLVED_NOT_DECLARED" | "UNRESOLVED_EXTERNAL";

export interface ContractualPassThroughStatus {
  readonly kind: CtePassThroughKind;
  readonly state: ContractualPassThroughState;
  readonly effectiveFrom: string;
  readonly effectiveTo: string;
}
