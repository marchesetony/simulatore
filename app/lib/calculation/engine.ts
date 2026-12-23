// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { applyCommercialAdjustment } from "../cte/commercial-adjustment.ts";
import { createHash } from "node:crypto";
import type { CteArchiveRecord, CteArchiveVersion } from "../cte/archive/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { commercialStatusOf, currentApprovedCteVersion } from "../cte/archive/service.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { toCalculationReadyOffer, assertCalculationReadyFees } from "../cte/calculation-ready.ts";
import type { CalculationReadyOffer, CteDeclaredComponent, CteFeeComponent, CtePassThroughComponent, CtePassThroughKind, ElectricityPricing, GasPricing } from "../cte/types";
import type { MarketArchiveRepository, MarketArchiveRecord } from "../market/types";
import type { ElectricityMonthlyPunRecord, GasMonthlyPsvRecord } from "../energy/market-data";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { queryApprovedHistoricalMarketData } from "../market/service.ts";
import type { CteArchiveRepository } from "../cte/archive/types";
import type { CalculationComponent, CalculationExclusion, CalculationExclusionCode, CalculationMarketReference, CalculationMoney, CalculationResult, ContractualPassThroughState, ContractualPassThroughStatus, ElectricitySimulationRequest, GasSimulationRequest, SimulationRequest, SimulationPeriod } from "./types";
import type { ElectricitySupplyContext } from "./trusted-ee-supply-context.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { tisTable4LossCoefficient } from "./network-losses.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { cteIndexOnlyLossFormula } from "../cte/loss-formula.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { resolveCteRegulatoryRuntime, type CteRegulatoryRuntimeResolver, type CteRuntimeResolution, type ResolvedOfficialRuntimeValue } from "./regulatory-runtime-resolvers.ts";
import type { ProductionRegulatoryPersistenceBridge } from "../regulatory-bridge.ts";
import type { TenantRecordRepository } from "../persistence/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { deterministicRecordId } from "../persistence/types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { add, divide, fromNumber, multiply, rational, roundCents, toDecimal, type Rational } from "./decimal.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { monthsInSimulationPeriod } from "./input.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { ARERA_TIV_CAPACITY_MONTHS, areraCapacityForPeriod, mergeAreraCapacityMonths, type AreraCapacityMonth } from "../foundation/arera-capacity-tiv.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TERNA_TIDE_DISPATCHING_QUARTERS, mergeTernaTideQuarters, ternaTideForPeriod, type TernaTideQuarter } from "../foundation/terna-tide-dispatching.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { mergeTernaCapacityQuarters, ternaCapacityForPeriod, ternaCapacityMonthMax, type TernaCapacityQuarter } from "../foundation/terna-capacity-peak.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { isSameOffer } from "../quote/same-offer.ts";
import { requiresMonthlyPunIndex, unsupportedIndexCode, unsupportedPriceIndex } from "../cte/price-index-support";
import { authorizedPunIndex, PUN_INDEX_SOURCE_NOT_CONFIGURED } from "../market/pun-index-source";
import { ARERA_CMEM_PCS_GJ_PER_SMC, GJ_PER_MWH, verifyGasIndex } from "../cte/gas-index";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { BTA6_REGULATED_COMPONENTS_INCLUDED, calculateRegulatedEeSubset, isDomesticNetOfTaxCompleteComponents, type RegulatedEeExecutionContext } from "./regulated-ee.ts";

export class CalculationEngineError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.name = "CalculationEngineError"; this.code = code; }
}
const fail = (code: string): never => { throw new CalculationEngineError(code); };

interface ComponentDraft {
  readonly componentId: string;
  readonly category: CalculationComponent["category"];
  readonly label: string;
  readonly sign: CalculationComponent["sign"];
  readonly value: Rational;
  readonly formulaId: string;
  readonly formulaInputs: Readonly<Record<string, string | number | boolean>>;
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(",")}}`;
}
function fingerprint(value: unknown): string { return createHash("sha256").update(canonical(value), "utf8").digest("hex"); }
function money(minorUnits: number): CalculationMoney { return { amount: minorUnits / 100, minorUnits, currency: "EUR" }; }
function monthCount(request: SimulationRequest): Rational { return fromNumber(monthsInSimulationPeriod(request.supplyPeriod).length); }
function quantityForFee(fee: Pick<CteFeeComponent, "unit" | "period">, request: SimulationRequest, totalQuantity: Rational, months: Rational): Rational {
  const unit = fee.unit;
  if (unit === "EUR_PER_KWH" && request.vector !== "EE") fail("FEE_UNIT_MISMATCH");
  if (unit === "EUR_PER_SMC" && request.vector !== "GAS") fail("FEE_UNIT_MISMATCH");
  if (unit === "EUR_PER_KWH" || unit === "EUR_PER_SMC") return totalQuantity;
  if (unit === "EUR_PER_POD") {
    if (fee.period === "YEAR") return divide(months, fromNumber(12));
    if (fee.period === "MONTH") return months;
    return fail("FEE_PERIOD_REQUIRED");
  }
  if (unit === "EUR_PER_MONTH") return months;
  if (unit === "EUR_PER_YEAR") return divide(months, fromNumber(12));
  return rational(BigInt(1));
}
function addFeeComponents(target: ComponentDraft[], fees: readonly CteFeeComponent[], category: CalculationComponent["category"], request: SimulationRequest, totalQuantity: Rational, months: Rational): void {
  fees.forEach((fee) => {
    const multiplier = quantityForFee(fee, request, totalQuantity, months);
    target.push({ componentId: `${category.toLowerCase()}:${fee.feeId}`, category, label: fee.label, sign: category === "DISCOUNT" ? "DISCOUNT" : "CHARGE", value: multiply(fromNumber(fee.amount), multiplier), formulaId: "FEE_RATE_TIMES_BASIS", formulaInputs: { feeId: fee.feeId, feeUnit: fee.unit, ...(fee.period === undefined ? {} : { feePeriod: fee.period }), feeRate: fee.amount, basisQuantity: toDecimal(multiplier, 6), taxTreatment: fee.taxTreatment } });
  });
}
function addDeclaredComponent(target: ComponentDraft[], declared: CteDeclaredComponent, category: "IMBALANCE", request: SimulationRequest, totalQuantity: Rational, months: Rational): void {
  // A CTE that says nothing about imbalance charges none apart: it is a seller fee with no official value to fall back on
  // (Tony, 28/10, BPower BE Family Casa Protetta, Porta un amico Family, Be Family Fast 26 left out for it).
  if (declared.status === "NOT_DECLARED") return;
  const multiplier = quantityForFee(declared.component, request, totalQuantity, months);
  target.push({ componentId: `${category.toLowerCase()}:${declared.component.feeId}`, category, label: declared.component.label, sign: "CHARGE", value: multiply(fromNumber(declared.component.amount), multiplier), formulaId: "IMBALANCE_RATE_TIMES_BASIS", formulaInputs: { feeId: declared.component.feeId, feeUnit: declared.component.unit, feeRate: declared.component.amount, basisQuantity: toDecimal(multiplier, 6), taxTreatment: declared.component.taxTreatment } });
}
function addOneOffComponents(target: ComponentDraft[], fees: readonly CteFeeComponent[]): void {
  fees.forEach((fee) => { if (fee.unit !== "EUR_PER_CONTRACT") fail("ONE_OFF_FEE_UNIT_INVALID"); target.push({ componentId: `one-off:${fee.feeId}`, category: "ONE_OFF_FEE", label: fee.label, sign: "CHARGE", value: fromNumber(fee.amount), formulaId: "ONE_OFF_CONTRACT_FEE", formulaInputs: { feeId: fee.feeId, feeUnit: fee.unit, feeRate: fee.amount, taxTreatment: fee.taxTreatment } }); });
}
function convertDrafts(drafts: readonly ComponentDraft[]): readonly CalculationComponent[] { return drafts.map((draft) => ({ componentId: draft.componentId, category: draft.category, label: draft.label, sign: draft.sign, amount: money(roundCents(draft.value)), formulaId: draft.formulaId, formulaInputs: draft.formulaInputs })); }
function totalMinor(components: readonly CalculationComponent[]): number {
  const total = components.reduce((sum, component) => sum + BigInt(component.sign === "DISCOUNT" ? -component.amount.minorUnits : component.amount.minorUnits), BigInt(0));
  if (total > BigInt(Number.MAX_SAFE_INTEGER) || total < BigInt(Number.MIN_SAFE_INTEGER)) throw new CalculationEngineError("CALCULATION_AMOUNT_OVERFLOW");
  return Number(total);
}
function componentWarning(request: SimulationRequest): readonly string[] { return request.sourceBill ? ["SOURCE_BILL_REFERENCE_RECORDED"] : []; }
function assertEeNetTaxPolicy(request: SimulationRequest): void { if (request.vector === "EE" && request.taxTreatment !== "EXCLUDED") fail("TAX_TREATMENT_INCOMPATIBLE"); }

const CONTRACTUAL_REQUIRED_KINDS = ["DISPATCHING", "CAPACITY_MARKET"] as const;
function contractualStateOf(state: CtePassThroughComponent["declarationState"]): ContractualPassThroughState {
  if (state === "EXPLICIT_COMPONENT") return "RESOLVED_EXPLICIT";
  if (state === "INCLUDED_IN_ENERGY_PRICE") return "RESOLVED_INCLUDED";
  if (state === "NOT_APPLICABLE") return "RESOLVED_NOT_APPLICABLE";
  if (state === "EXTERNAL_PASS_THROUGH") return "UNRESOLVED_EXTERNAL";
  return "UNRESOLVED_NOT_DECLARED";
}
function statusFor(kind: CtePassThroughKind, state: ContractualPassThroughState, effectiveFrom: string, effectiveTo: string): ContractualPassThroughStatus { return { kind, state, effectiveFrom, effectiveTo }; }

export interface ContractualPassThroughEvaluation {
  readonly completeness: "COMPLETE" | "PARTIAL";
  readonly states: readonly ContractualPassThroughStatus[];
}

export function evaluateContractualPassThrough(offer: Pick<CalculationReadyOffer, "passThroughComponents">, period: SimulationPeriod): ContractualPassThroughEvaluation {
  const components = [...(offer.passThroughComponents ?? [])];
  const kinds: CtePassThroughKind[] = [...CONTRACTUAL_REQUIRED_KINDS, ...new Set(components.map((component) => component.kind).filter((kind) => !CONTRACTUAL_REQUIRED_KINDS.some((required) => required === kind)))];
  const states: ContractualPassThroughStatus[] = [];
  for (const kind of kinds) {
    const relevant = components.filter((component) => component.kind === kind).sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom));
    let cursor = period.periodStart;
    for (const component of relevant) {
      if (component.effectiveTo <= period.periodStart || component.effectiveFrom >= period.periodEnd) continue;
      const effectiveFrom = component.effectiveFrom > period.periodStart ? component.effectiveFrom : period.periodStart;
      const effectiveTo = component.effectiveTo < period.periodEnd ? component.effectiveTo : period.periodEnd;
      if (effectiveFrom > cursor) states.push(statusFor(kind, "UNRESOLVED_NOT_DECLARED", cursor, effectiveFrom));
      if (effectiveTo > cursor) {
        states.push(statusFor(kind, contractualStateOf(component.declarationState), effectiveFrom, effectiveTo));
        cursor = effectiveTo;
      }
    }
    if (cursor < period.periodEnd) states.push(statusFor(kind, "UNRESOLVED_NOT_DECLARED", cursor, period.periodEnd));
  }
  const complete = states.length > 0 && states.every((state) => state.state !== "UNRESOLVED_NOT_DECLARED" && state.state !== "UNRESOLVED_EXTERNAL");
  return { completeness: complete ? "COMPLETE" : "PARTIAL", states };
}

function monthAligned(value: string): boolean { return /^\d{4}-\d{2}-01$/.test(value); }
function passThroughQuantity(request: ElectricitySimulationRequest, component: CtePassThroughComponent, effectiveFrom: string, effectiveTo: string, totalQuantity: Rational): Rational {
  if (!monthAligned(request.supplyPeriod.periodStart) || !monthAligned(request.supplyPeriod.periodEnd) || !monthAligned(effectiveFrom) || !monthAligned(effectiveTo)) fail("CONTRACTUAL_PASS_THROUGH_PERIOD_UNSUPPORTED");
  if (component.effectiveFrom <= request.supplyPeriod.periodStart && component.effectiveTo >= request.supplyPeriod.periodEnd) return totalQuantity;
  return monthsInSimulationPeriod({ periodStart: effectiveFrom, periodEnd: effectiveTo }).reduce((total, month) => {
    const item = request.consumption.monthlyProfile?.find((candidate) => candidate.month === month);
    if (!item) return fail("CONTRACTUAL_PASS_THROUGH_PROFILE_REQUIRED");
    const { f1, f2, f3 } = item;
    return add(total, add(add(fromNumber(f1), fromNumber(f2)), fromNumber(f3)));
  }, fromNumber(0));
}
function contractualComponentId(offer: CalculationReadyOffer, component: CtePassThroughComponent, effectiveFrom: string, effectiveTo: string): string { return `contractual-pass-through:${offer.sourceCteId}:${offer.sourceCteVersion}:${component.componentId}:${effectiveFrom}:${effectiveTo}`; }
function addPassThroughComponents(target: ComponentDraft[], offer: CalculationReadyOffer, request: SimulationRequest, totalQuantity: Rational): void {
  if (request.vector !== "EE" || !offer.passThroughComponents) return;
  const period = request.supplyPeriod;
  for (const component of offer.passThroughComponents) {
    const effectiveFrom = component.effectiveFrom > period.periodStart ? component.effectiveFrom : period.periodStart;
    const effectiveTo = component.effectiveTo < period.periodEnd ? component.effectiveTo : period.periodEnd;
    if (effectiveFrom >= effectiveTo || component.declarationState !== "EXPLICIT_COMPONENT") continue;
    const fee = component.fee;
    if (fee.unit === "EUR_PER_KWH") {
      const quantity = passThroughQuantity(request, component, effectiveFrom, effectiveTo, totalQuantity);
      target.push({ componentId: contractualComponentId(offer, component, effectiveFrom, effectiveTo), category: "VARIABLE_FEE", label: `Pass-through contrattuale ${component.kind}`, sign: "CHARGE", value: multiply(fromNumber(fee.amount), quantity), formulaId: "CONTRACTUAL_PASS_THROUGH_ENERGY_RATE_TIMES_KWH", formulaInputs: { sourceCteId: offer.sourceCteId, sourceCteVersion: offer.sourceCteVersion, passThroughComponentId: component.componentId, kind: component.kind, declarationState: component.declarationState, effectiveFrom, effectiveTo, feeUnit: fee.unit, feeRate: fee.amount, basisQuantity: toDecimal(quantity, 6), taxTreatment: fee.taxTreatment } });
    } else if (fee.unit === "EUR_PER_MONTH") {
      if (!monthAligned(effectiveFrom) || !monthAligned(effectiveTo) || !monthAligned(period.periodStart) || !monthAligned(period.periodEnd)) fail("CONTRACTUAL_PASS_THROUGH_PERIOD_UNSUPPORTED");
      const applicableMonths = monthsInSimulationPeriod({ periodStart: effectiveFrom, periodEnd: effectiveTo });
      target.push({ componentId: contractualComponentId(offer, component, effectiveFrom, effectiveTo), category: "VARIABLE_FEE", label: `Pass-through contrattuale ${component.kind}`, sign: "CHARGE", value: multiply(fromNumber(fee.amount), fromNumber(applicableMonths.length)), formulaId: "CONTRACTUAL_PASS_THROUGH_MONTHLY_RATE_TIMES_MONTHS", formulaInputs: { sourceCteId: offer.sourceCteId, sourceCteVersion: offer.sourceCteVersion, passThroughComponentId: component.componentId, kind: component.kind, declarationState: component.declarationState, effectiveFrom, effectiveTo, feeUnit: fee.unit, feeRate: fee.amount, basisMonths: applicableMonths.length, taxTreatment: fee.taxTreatment } });
    }
  }
}

// Quote on a competitor bill (Tony, 26/10: "sulla CTE mancano tutti i costi"): the CTE's dispatching, capacity market and
// network losses are part of what the customer would pay, so they are priced with the official value of the billed period.
// A charge the CTE does not state stays out.
// Tony (15/11/2026, "Correzione perdite e Capacity Market"): the loss coefficient is the typed TIS Tabella 4 percentage for
// the supply's voltage and the billed period (network-losses.ts), never an archived €/kWh record matched by its wording.
// Each charge is grossed up only when the CTE says so for that price (stated "al netto delle perdite", or named among the
// charges increased by the Tabella 4 factor) or, for the regulated capacity charge, because the official value is published
// net of losses (decision 1). A price stated "al lordo delle perdite" is never grossed up again (decision 2).
const LOSS_SETTLED_STATES: readonly string[] = ["GROSS_OF_LOSSES", "INCLUDED", "EXCLUDED"];
/** An official runtime value usable for the whole billed period, published net of losses. */
function periodRuntimeValue(value: ResolvedOfficialRuntimeValue | null | undefined, period: ElectricitySimulationRequest["supplyPeriod"]): ResolvedOfficialRuntimeValue | null {
  if (!value || !Number.isFinite(value.value) || value.value <= 0) return null;
  const start = period.periodStart.slice(0, 10); const end = period.periodEnd.slice(0, 10);
  if (value.effectiveFrom.slice(0, 10) > start || (value.effectiveTo !== null && value.effectiveTo.slice(0, 10) < end)) return null;
  return value;
}
const netOfLossesBasis = (value: ResolvedOfficialRuntimeValue): boolean => /al netto delle perdite|net of (network )?losses/i.test(value.provenance.applicationBasis);
function addCtePassThroughs(target: ComponentDraft[], request: ElectricitySimulationRequest, offer: CalculationReadyOffer, runtime: CteRuntimeResolution | null, totalQuantity: Rational, context: ElectricitySupplyContext | undefined, missing: string[], capacityMonths: readonly AreraCapacityMonth[] = ARERA_TIV_CAPACITY_MONTHS, tideQuarters: readonly TernaTideQuarter[] = TERNA_TIDE_DISPATCHING_QUARTERS, domesticCdispd: "PRICED" | "MISSING" | null = null, cdispdMonths: readonly AreraCapacityMonth[] | null = null, ternaCapacity: readonly TernaCapacityQuarter[] = [], peakEnergy: BillPeakEnergy | null = null, householdWithoutResidence = false): void {
  const priced = new Set(target.filter((draft) => draft.formulaId.startsWith("CONTRACTUAL_PASS_THROUGH")).map((draft) => String(draft.formulaInputs.kind ?? "")));
  const coefficient = tisTable4LossCoefficient(request.voltageLevel, request.supplyPeriod.periodStart, request.supplyPeriod.periodEnd);
  const loss = coefficient ? divide(fromNumber(coefficient.percent), fromNumber(100)) : null;
  const lossInputs: Readonly<Record<string, string | number>> = coefficient ? { lossFactor: toDecimal(loss as Rational, 6), lossPercent: coefficient.percent, lossSource: coefficient.source } : { lossFactor: 0 };
  const noLoss: Readonly<Record<string, string | number>> = { lossFactor: 0 };
  const targets = new Set(offer.lossReference?.applicationTargets ?? []);
  let coefficientNeeded = false;
  // Tony (15/11/2026, "Correzione definitiva perdite sull'energia", replacing the Atlante 3/11 "non determinabile" and the
  // 15/11 rule 5 on the energy price): the energy price (PUN + spread, or the fixed price) bears the TIS Tabella 4 losses
  // unless the CTE says they are already in it. Stated "al lordo delle perdite" or "comprese": nothing is added. Stated "al
  // netto", or not stated at all: the price is net and the conventional coefficient of the period and voltage is applied,
  // band by band (F1, F2, F3) and month by month, on the same kWh. A spread stated gross keeps its own share while the
  // index still bears the losses (Tony, 28/10, BE Family Casa Protetta). Losses priced by the contract formula are never
  // added twice. Commercializzazione, sbilanciamento, dispacciamento and Capacity Market keep their own rules below.
  const priceLoss = offer.pricing.mode === "INDEXED" ? offer.pricing.spread.lossTreatment : offer.pricing.mode === "FIXED" ? offer.pricing.fixedPrice?.lossTreatment : undefined;
  const priceState = String(priceLoss ?? "");
  const priceGross = priceState === "INCLUDED" || priceState === "GROSS_OF_LOSSES";
  const energyBasis = priceState === "" || priceState === "NOT_DECLARED" ? "NOT_STATED_PRICE_NET" : priceGross ? "PRICE_GROSS_OF_LOSSES" : "PRICE_NET_OF_LOSSES";
  // The index bears the losses unless the whole price includes them; the spread or the fixed price only when not stated gross.
  const indexLoss = priceState !== "INCLUDED" && !(offer.pricing.mode === "FIXED" && priceGross);
  // Tony (21/12/2026, Be Smile FLEX 25: "Applica esattamente la formula contrattuale: PUN Index GME × (1 + λ) + 0,05942
  // €/kWh. Il fattore perdite non deve maggiorare lo spread ... senza introdurre una regola generalizzata per tutte le
  // offerte"): when this CTE's own text writes λ on the index alone, the spread bears no losses. Other CTEs are unchanged.
  const indexOnlyFormula = offer.pricing.mode === "INDEXED" ? cteIndexOnlyLossFormula([offer.lossSemantics?.rawText, offer.lossReference?.sourceEvidence]) : null;
  const priceNet = !priceGross;
  const spreadLoss = priceNet && indexOnlyFormula === null;
  if (!priced.has("LOSSES") && (indexLoss || priceNet)) {
    const energy = target.filter((draft) => draft.category === "ENERGY" && ["EE_PUN_MWH_TO_KWH_PLUS_SPREAD", "EE_FIXED_PRICE_TIMES_KWH", "EE_SPREAD_TIMES_KWH"].includes(draft.formulaId));
    const quantityOf = (value: unknown) => fromNumber(Number(value ?? 0));
    const lines: { readonly id: string; readonly label: string; readonly kwh: Rational; readonly unit: Rational; readonly inputs: Readonly<Record<string, string | number>> }[] = [];
    for (const draft of energy) {
      if (draft.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD") {
        const kwh = quantityOf(draft.formulaInputs.quantityKwh);
        const index = divide(fromNumber(Number(draft.formulaInputs.punEurPerMwh ?? 0)), fromNumber(1000));
        const spread = fromNumber(Number(draft.formulaInputs.spreadPerKwh ?? 0));
        const unit = add(indexLoss ? index : fromNumber(0), spreadLoss ? spread : fromNumber(0));
        lines.push({ id: `${String(draft.formulaInputs.month)}:${String(draft.formulaInputs.band).toLowerCase()}`, label: `Perdite di rete ${String(draft.formulaInputs.band)} ${String(draft.formulaInputs.month)}`, kwh, unit, inputs: { band: String(draft.formulaInputs.band), month: String(draft.formulaInputs.month), punEurPerMwh: Number(draft.formulaInputs.punEurPerMwh ?? 0), spreadPerKwh: Number(draft.formulaInputs.spreadPerKwh ?? 0), indexIncluded: indexLoss ? 1 : 0, spreadIncluded: spreadLoss ? 1 : 0, ...(indexOnlyFormula ? { contractFormula: indexOnlyFormula } : {}) } });
      } else if (priceNet && draft.formulaId === "EE_FIXED_PRICE_TIMES_KWH") {
        const price = fromNumber(Number(draft.formulaInputs.pricePerKwh ?? 0));
        (["f1Kwh", "f2Kwh", "f3Kwh"] as const).forEach((key, band) => { const kwh = quantityOf(draft.formulaInputs[key]); if (kwh.numerator !== BigInt(0)) lines.push({ id: `fixed:f${band + 1}`, label: `Perdite di rete F${band + 1} (prezzo fisso)`, kwh, unit: price, inputs: { band: `F${band + 1}`, pricePerKwh: Number(draft.formulaInputs.pricePerKwh ?? 0) } }); });
      } else if (priceNet && draft.formulaId === "EE_SPREAD_TIMES_KWH") {
        lines.push({ id: "fixed:spread", label: "Perdite di rete (spread)", kwh: quantityOf(draft.formulaInputs.totalKwh), unit: fromNumber(Number(draft.formulaInputs.spreadPerKwh ?? 0)), inputs: { spreadPerKwh: Number(draft.formulaInputs.spreadPerKwh ?? 0) } });
      }
    }
    if (lines.length) coefficientNeeded = true;
    // Full precision: the kWh of losses (kWh x coefficient) are not rounded; each line is rounded to the cent like every
    // other component. Bills may print the loss kWh rounded to the unit (BPower), which the bill comparison shows.
    if (loss) for (const line of lines) {
      const lossKwh = multiply(line.kwh, loss);
      target.push({ componentId: `cte-pass-through:losses:${line.id}`, category: "VARIABLE_FEE", label: line.label, sign: "CHARGE", value: multiply(lossKwh, line.unit), formulaId: "CTE_PASS_THROUGH_LOSSES_ON_ENERGY", formulaInputs: { kind: "LOSSES", ...lossInputs, ...line.inputs, quantityKwh: toDecimal(line.kwh, 6), lossKwh: toDecimal(lossKwh, 6), unitPricePerKwh: toDecimal(line.unit, 6), base: toDecimal(multiply(line.kwh, line.unit), 6), lossTreatment: indexOnlyFormula && line.inputs.contractFormula ? "CTE_FORMULA_INDEX_ONLY" : energyBasis, source: coefficient?.source ?? "" } });
    }
  }
  // Tony (29/10, BPower BE SPECIAL 26: "solo se la CTE lo dice"; 15/11 rule 6): imbalance and per-kWh seller fees apply to the
  // kWh with losses when the CTE states that price "al netto delle perdite" or names it among the charges the Tabella 4
  // factor increases; never when it states the price gross of losses or including them.
  const feeLoss = new Map<string, string>([...offer.variableFees.map((fee) => [fee.feeId, String(fee.lossTreatment ?? "")] as const), ...(offer.imbalance.status === "DECLARED" ? [[offer.imbalance.component.feeId, String(offer.imbalance.component.lossTreatment ?? "")] as const] : [])]);
  for (let index = 0; index < target.length; index += 1) {
    const draft = target[index];
    if (draft.formulaInputs.feeUnit !== "EUR_PER_KWH") continue;
    const state = feeLoss.get(String(draft.formulaInputs.feeId ?? "")) ?? "";
    if (LOSS_SETTLED_STATES.includes(state)) continue;
    const imbalance = draft.category === "IMBALANCE" && draft.formulaId === "IMBALANCE_RATE_TIMES_BASIS" && (state === "NET_OF_LOSSES" || targets.has("IMBALANCE"));
    const commercialization = draft.category === "VARIABLE_FEE" && draft.formulaId === "FEE_RATE_TIMES_BASIS" && (state === "NET_OF_LOSSES" || (targets.has("COMMERCIALIZATION_FEE") && /commercializ/i.test(`${draft.label} ${String(draft.formulaInputs.feeId ?? "")}`)));
    if (!imbalance && !commercialization) continue;
    coefficientNeeded = true;
    if (loss) target[index] = { ...draft, value: multiply(draft.value, add(fromNumber(1), loss)), formulaInputs: { ...draft.formulaInputs, ...lossInputs, lossTreatment: state || "TARGET_OF_TABLE_4" } };
  }
  // Base di calcolo approvata da Tony (26/10): dispacciamento (TIDE) e mercato della capacità si prendono solo dai valori
  // ufficiali ARERA/Terna del periodo; il valore che la CTE scrive ("attualmente pari a") serve solo da controllo. Senza
  // valore ufficiale la voce non si stima: il motivo va nei warnings e lo scontrino lo mostra.
  const dispatching = offer.dispatchingReference;
  // Tony (28/10, BPower Be FIX RELAX): the archived CTE says nothing on dispatching and capacity, yet the bill charges them.
  // They are regulated charges every free-market customer pays (TIS art. 24, TIV 34.8 bis): unless the CTE includes them in
  // the energy price or excludes them, the official value applies.
  const statedAway = (kind: "DISPATCHING" | "CAPACITY_MARKET") => (offer.passThroughComponents ?? []).some((item) => item.kind === kind && (item.declarationState === "INCLUDED_IN_ENERGY_PRICE" || item.declarationState === "NOT_APPLICABLE"));
  // Households on the free market pay one CDISPD per kWh, published monthly by ARERA, which already includes the capacity
  // charge (TIV comma 48.9: "ricomprende anche i valori del corrispettivo mercato capacità", 338/2026/R/eel). The ARERA
  // tables price it with transport and oneri; here it is neither added again nor joined by a separate capacity line.
  // Tony (24/11/2026, decisione A, delibera 386/2025/R/com): a household whose residence the bill does not state is still a
  // household; it pays the month's CDISPD, the same for residents and non-residents (TIV comma 48.9; Tony 29/10).
  const domestic = context?.regulatoryCustomerScope?.startsWith("DOMESTIC") === true || householdWithoutResidence;
  const inCdispd = domestic && (domesticCdispd !== null || cdispdMonths !== null);
  if (inCdispd && domesticCdispd === "MISSING" && !priced.has("DISPATCHING")) missing.push("DISPATCHING:CDISPD_MISSING");
  // Tony (29/10, bolletta Casa Protetta domestico non residente: "come fa a costare meno la proposta se ha una cte con spread
  // superiore alla fattura?"): the bill charges "Dispacciamento: 0,015068 €/kWh", the simulation charged none and a separate
  // capacity line instead. CDISPD is one value for every household, resident or not (the ARERA workbook prints both and the
  // import checks they are equal), so it is priced here when the ARERA tables of the scope do not price it.
  // Never twice: not when the contract formula prices dispatching, nor when the CTE says it is in the energy price.
  if (domestic && cdispdMonths !== null && !priced.has("DISPATCHING") && !statedAway("DISPATCHING")) {
    const cdispd = areraCapacityForPeriod(request.supplyPeriod.periodStart, request.supplyPeriod.periodEnd, cdispdMonths);
    if (cdispd) {
      const unitRate = fromNumber(cdispd.eurPerKwh);
      target.push({ componentId: "cte-pass-through:domestic-cdispd", category: "VARIABLE_FEE", label: "Dispacciamento e mercato della capacità (CDISPD)", sign: "CHARGE", value: multiply(unitRate, totalQuantity), formulaId: "CTE_PASS_THROUGH_RATE_TIMES_KWH", formulaInputs: { kind: "DISPATCHING", feeUnit: "EUR_PER_KWH", feeRate: toDecimal(unitRate, 6), officialRate: cdispd.eurPerKwh, lossFactor: 0, basisQuantity: toDecimal(totalQuantity, 3), source: cdispd.months.map((month) => month.resolution).join(", ") } });
    } else missing.push("DISPATCHING:CDISPD_MISSING");
  }
  // Tony (3/11, Atlante delle voci): dispatching and capacity apply "soltanto quando il corrispettivo è applicabile, non già
  // incluso e determinabile attraverso la normativa e la documentazione contrattuale. In caso contrario, segnalare la voce
  // come non determinabile, senza aggiungere importi arbitrari". This replaces the 28/10 rule (silent CTE = official value).
  const statedBy = (kind: "DISPATCHING" | "CAPACITY_MARKET") => (offer.passThroughComponents ?? []).some((item) => item.kind === kind && (item.declarationState === "EXPLICIT_COMPONENT" || item.declarationState === "EXTERNAL_PASS_THROUGH"));
  const dispatchingStated = dispatching !== undefined || statedBy("DISPATCHING");
  if (!inCdispd && !dispatchingStated && !statedAway("DISPATCHING") && !priced.has("DISPATCHING")) missing.push("DISPATCHING:CTE_NOT_DETERMINABLE");
  if (!inCdispd && dispatchingStated && !priced.has("DISPATCHING")) {
    // Customers other than households: Terna's quarterly TIDE dispatching charge of the billed period, published net of
    // losses. An archived runtime value counts only when it covers the whole billed period and says it is net of losses.
    const runtimeTide = periodRuntimeValue(runtime?.dispatching, request.supplyPeriod);
    const fromRuntime = runtimeTide !== null && netOfLossesBasis(runtimeTide) ? runtimeTide : null;
    const terna = fromRuntime === null && !domestic ? ternaTideForPeriod(request.supplyPeriod.periodStart, request.supplyPeriod.periodEnd, tideQuarters) : null;
    const official = fromRuntime?.value ?? terna?.eurPerKwh;
    // Tony (15/11, rule 6): grossed up only when the CTE increases dispatching by the Tabella 4 factor (Be Relax: "incrementati
    // del fattore per tenere conto delle perdite ... Tabella 4, colonna A").
    const grossed = targets.has("DISPATCHING") || /tabella\s*4/i.test(dispatching?.formula ?? "");
    if (official === undefined || !Number.isFinite(official) || official <= 0) missing.push("DISPATCHING:OFFICIAL_VALUE_MISSING");
    else if (grossed && !loss) { coefficientNeeded = true; missing.push("DISPATCHING:LOSS_COEFFICIENT_UNAVAILABLE"); }
    else {
      const unitRate = grossed && loss ? multiply(fromNumber(official), add(fromNumber(1), loss)) : fromNumber(official);
      target.push({ componentId: "cte-pass-through:dispatching", category: "VARIABLE_FEE", label: "Dispacciamento", sign: "CHARGE", value: multiply(unitRate, totalQuantity), formulaId: "CTE_PASS_THROUGH_RATE_TIMES_KWH", formulaInputs: { kind: "DISPATCHING", feeUnit: "EUR_PER_KWH", feeRate: toDecimal(unitRate, 6), officialRate: official, ...(grossed ? lossInputs : noLoss), lossTreatment: grossed ? "CTE_TABLE_4_FACTOR" : "NOT_STATED_BY_CTE", basisQuantity: toDecimal(totalQuantity, 3), source: fromRuntime?.officialIdentifier ?? (terna ? terna.quarters.map((item) => item.reference).join(", ") : "OFFICIAL") } });
    }
  }
  if (!priced.has("CAPACITY_MARKET")) {
    const period = request.supplyPeriod;
    const entries = (offer.capacityMarketSchedule ?? []).filter((entry) => entry.effectiveFrom < period.periodEnd && entry.effectiveTo > period.periodStart);
    // Charges the CTE fixes itself (Capacity Market libero), kept apart from the regulated charge (decision 3). Tony (15/11,
    // decision 2): a value stated "al lordo delle perdite" already contains them and is never grossed up again; a value stated
    // "al netto delle perdite" is; a value with no statement is applied as written.
    entries.filter((entry) => entry.mode === "FIXED_VALUE").forEach((entry, index) => {
      if (!Number.isFinite(entry.value) || entry.value <= 0) return;
      const grossed = entry.lossTreatment === "NET_OF_LOSSES";
      if (grossed && !loss) { coefficientNeeded = true; missing.push("CAPACITY_MARKET_LIBERO:LOSS_COEFFICIENT_UNAVAILABLE"); return; }
      const unitRate = grossed && loss ? multiply(fromNumber(entry.value), add(fromNumber(1), loss)) : fromNumber(entry.value);
      target.push({ componentId: `cte-pass-through:capacity-cte:${index}`, category: "VARIABLE_FEE", label: "Capacity market libero (da CTE)", sign: "CHARGE", value: multiply(unitRate, totalQuantity), formulaId: "CTE_PASS_THROUGH_RATE_TIMES_KWH", formulaInputs: { kind: "CAPACITY_MARKET", capacityNature: "CONTRACTUAL", feeUnit: "EUR_PER_KWH", feeRate: toDecimal(unitRate, 6), cteRate: entry.value, ...(grossed ? lossInputs : noLoss), lossTreatment: entry.lossTreatment, basisQuantity: toDecimal(totalQuantity, 3), source: "CTE_STATED_VALUE" } });
    });
    // The regulated capacity charge (TIV comma 34.8 bis): ARERA publishes it net of network losses, so it is grossed up once
    // by the TIS Tabella 4 coefficient (Tony 15/11, decision 1). Households: inside CDISPD, see above.
    // Tony (30/10, AZIENDA PROTETTA: "credo ci siano errori ancora"): a CTE that fixes only its own Capacity Market libero is
    // silent on the regulated charge, which then applies as for any silent CTE (Tony 28/10), beside the CTE's own value.
    // A CTE stating capacity included in the energy price, or not applicable, adds none (Tony 28/10).
    const capacityStated = statedBy("CAPACITY_MARKET") || entries.some((entry) => entry.mode === "OFFICIAL_PASS_THROUGH");
    if (inCdispd || statedAway("CAPACITY_MARKET")) { /* inside CDISPD or stated away */ }
    // A CTE silent on the regulated capacity charge (or stating only its own Capacity Market libero, V9): not determinable.
    else if (!capacityStated) missing.push("CAPACITY_MARKET:CTE_NOT_DETERMINABLE");
    else {
      // Tony (2/11, after the sample bills: "puoi leggere arera anzichè terna"): IREN (MT, 311 kW), Repower (BT, 152 kW),
      // Hera and Plenitude all bill the monthly ARERA value (TIV art. 4.1) grossed up for the losses of their voltage, so the
      // monthly ARERA value of the billed months applies to every non-household supply, whatever its power or voltage.
      void peakEnergy; void ternaCapacity;
      const runtimeCapacity = periodRuntimeValue(runtime?.capacityMarket, period);
      const fromRuntime = runtimeCapacity !== null && netOfLossesBasis(runtimeCapacity) ? runtimeCapacity : null;
      // ARERA TIV art. 4.1 monthly values (archive records "...:art.4.1:..." or the hand-checked table): net of losses by
      // definition of the source (TIV comma 34.8 bis, values applied with TIS Tabella 4).
      const arera = fromRuntime === null ? areraCapacityForPeriod(period.periodStart, period.periodEnd, capacityMonths) : null;
      const official = fromRuntime?.value ?? arera?.eurPerKwh;
      const officialSource = fromRuntime?.officialIdentifier ?? (arera ? `ARERA ${arera.months.map((month) => month.resolution).join(", ")}` : "OFFICIAL");
      if (official !== undefined && Number.isFinite(official) && official > 0) {
        if (!loss) { coefficientNeeded = true; missing.push("CAPACITY_MARKET:LOSS_COEFFICIENT_UNAVAILABLE"); }
        else {
          // Tony (21/12/2026, "CAPACITY"): 386/2025/R/com art. 3 prices this charge "tenendo conto delle perdite di rete", so the
          // factor stays, once. That the ARERA art. 4.1 value is net of losses is stated by the acquisition code
          // (arera-capacity.ts), not read from the resolution: the line carries NOT_VERIFIED_ON_SOURCE until it is.
          const unitRate = multiply(fromNumber(official), add(fromNumber(1), loss));
          target.push({ componentId: "cte-pass-through:capacity", category: "VARIABLE_FEE", label: "Mercato della capacità", sign: "CHARGE", value: multiply(unitRate, totalQuantity), formulaId: "CTE_PASS_THROUGH_RATE_TIMES_KWH", formulaInputs: { kind: "CAPACITY_MARKET", capacityNature: "REGULATED", feeUnit: "EUR_PER_KWH", feeRate: toDecimal(unitRate, 6), officialRate: official, ...lossInputs, lossTreatment: "OFFICIAL_NET_OF_LOSSES", lossBasisVerification: "NOT_VERIFIED_ON_SOURCE", basisQuantity: toDecimal(totalQuantity, 3), source: officialSource } });
        }
      } else {
        // Tony (1/11): when ARERA has no value for the billed period, the value the CTE prints for the supply's voltage. Tony
        // (15/11, rule 4): it is grossed up only when the CTE states it net of losses, kept as is when stated gross, and not
        // priced when the CTE does not say which (a factor is never applied to a value not known to be net).
        const stated = cteStatedCapacity(offer, request.voltageLevel, period.periodStart, period.periodEnd);
        if (!stated) missing.push("CAPACITY_MARKET:OFFICIAL_VALUE_MISSING");
        else if (stated.lossTreatment !== "GROSS_OF_LOSSES" && stated.lossTreatment !== "NET_OF_LOSSES") missing.push("CAPACITY_MARKET:NET_BASIS_UNVERIFIED");
        else if (stated.lossTreatment === "NET_OF_LOSSES" && !loss) { coefficientNeeded = true; missing.push("CAPACITY_MARKET:LOSS_COEFFICIENT_UNAVAILABLE"); }
        else {
          const grossed = stated.lossTreatment === "NET_OF_LOSSES";
          const unitRate = grossed && loss ? multiply(fromNumber(stated.value), add(fromNumber(1), loss)) : fromNumber(stated.value);
          target.push({ componentId: "cte-pass-through:capacity-cte-stated", category: "VARIABLE_FEE", label: "Mercato della capacità (valore indicato nella CTE)", sign: "CHARGE", value: multiply(unitRate, totalQuantity), formulaId: "CTE_PASS_THROUGH_RATE_TIMES_KWH", formulaInputs: { kind: "CAPACITY_MARKET", capacityNature: "REGULATED", feeUnit: "EUR_PER_KWH", feeRate: toDecimal(unitRate, 6), officialRate: stated.value, ...(grossed ? lossInputs : noLoss), lossTreatment: stated.lossTreatment, basisQuantity: toDecimal(totalQuantity, 3), source: "CTE_REGULATED_SNAPSHOT" } });
        }
      }
    }
  }
  if (coefficientNeeded && !loss) missing.push("LOSSES:TIS_TABLE_4_NOT_VERIFIED_FOR_PERIOD");
}

/** The regulated capacity value the CTE prints for the supply's voltage (all hours), used when the archive has none. */
function cteStatedCapacity(offer: CalculationReadyOffer, voltage: string | undefined, periodStart: string, periodEnd: string): { readonly value: number; readonly lossTreatment: string } | null {
  const entries = (offer.capacityMarketSchedule ?? []).filter((entry) => entry.mode === "OFFICIAL_PASS_THROUGH" && entry.timeClass === "ALL" && Number.isFinite(entry.value) && entry.value > 0 && entry.effectiveFrom < periodEnd && entry.effectiveTo > periodStart);
  const entry = entries.find((item) => item.voltageScope === voltage) ?? (entries.length === 1 && entries[0].voltageScope === undefined ? entries[0] : undefined);
  return entry ? { value: entry.value, lossTreatment: entry.lossTreatment } : null;
}

// Tony (30/10): "errore su come calcolare il capacity". BT above 55 kW, MT, AT: the kWh withdrawn in Terna's peak hours x
// the peak rate + the other kWh x the off-peak rate (TIV comma 34.8 bis), both grossed up for losses. The bill's peak share
// carries over to the simulated kWh.
function addTernaPeakCapacity(target: ComponentDraft[], request: ElectricitySimulationRequest, quarters: readonly TernaCapacityQuarter[], peakEnergy: BillPeakEnergy | null, totalQuantity: Rational, grossUp: (rate: Rational) => Rational, loss: Rational | null, missing: string[]): void {
  const period = request.supplyPeriod;
  const lossFactor = loss ? toDecimal(loss, 6) : 0;
  const billed = peakEnergy && Number.isFinite(peakEnergy.peakKwh) && Number.isFinite(peakEnergy.offPeakKwh) && peakEnergy.peakKwh >= 0 && peakEnergy.offPeakKwh >= 0 && peakEnergy.peakKwh + peakEnergy.offPeakKwh > 0 ? peakEnergy : null;
  if (billed) {
    const rates = ternaCapacityForPeriod(period.periodStart, period.periodEnd, quarters);
    if (!rates) { missing.push("CAPACITY_MARKET:OFFICIAL_VALUE_MISSING"); return; }
    const source = rates.quarters.map((item) => item.reference).join(", ");
    const peakQuantity = multiply(totalQuantity, divide(fromNumber(billed.peakKwh), fromNumber(billed.peakKwh + billed.offPeakKwh)));
    const offPeakQuantity = add(totalQuantity, multiply(peakQuantity, fromNumber(-1)));
    ([["peak", "ore di picco", rates.peakEurPerKwh, peakQuantity], ["off-peak", "fuori picco", rates.offPeakEurPerKwh, offPeakQuantity]] as const).forEach(([id, label, official, quantity]) => {
      const unitRate = grossUp(fromNumber(official));
      target.push({ componentId: `cte-pass-through:capacity-${id}`, category: "VARIABLE_FEE", label: `Mercato della capacità · ${label}`, sign: "CHARGE", value: multiply(unitRate, quantity), formulaId: "CTE_PASS_THROUGH_RATE_TIMES_KWH", formulaInputs: { kind: "CAPACITY_MARKET", feeUnit: "EUR_PER_KWH", feeRate: toDecimal(unitRate, 6), officialRate: official, lossFactor, basisQuantity: toDecimal(quantity, 3), source } });
    });
    return;
  }
  // Tony (30/10): "la regola dovrebbe esssere il prezzo massimo del mese su tutto il mese di riferimento". Without the
  // peak-hour kWh on the bill, every kWh of a month pays the month's highest Terna rate.
  const rated = monthlyQuantities(request, totalQuantity).map(({ month, quantity }) => ({ month, quantity, rate: ternaCapacityMonthMax(month, quarters) }));
  if (!rated.length || rated.some((item) => item.rate === null)) { missing.push("CAPACITY_MARKET:OFFICIAL_VALUE_MISSING"); return; }
  rated.forEach(({ month, quantity, rate }) => {
    if (!rate) return;
    const unitRate = grossUp(fromNumber(rate.eurPerKwh));
    target.push({ componentId: `cte-pass-through:capacity-month-max:${month}`, category: "VARIABLE_FEE", label: "Mercato della capacità · prezzo massimo del mese (kWh di picco non in bolletta)", sign: "CHARGE", value: multiply(unitRate, quantity), formulaId: "CTE_PASS_THROUGH_RATE_TIMES_KWH", formulaInputs: { kind: "CAPACITY_MARKET", feeUnit: "EUR_PER_KWH", feeRate: toDecimal(unitRate, 6), officialRate: rate.eurPerKwh, lossFactor, basisQuantity: toDecimal(quantity, 3), month, source: rate.quarters.map((item) => item.reference).join(", ") } });
  });
}

/** The kWh of each month of the simulation: the monthly profile when there is one, otherwise the total split by days. */
function monthlyQuantities(request: ElectricitySimulationRequest, totalQuantity: Rational): readonly { readonly month: string; readonly quantity: Rational }[] {
  const months = monthsInSimulationPeriod(request.supplyPeriod);
  const profile = request.consumption.monthlyProfile;
  const byMonth = (month: string) => profile?.find((entry) => entry.month === month);
  if (months.length && months.every((month) => byMonth(month) !== undefined)) return months.map((month) => { const item = byMonth(month)!; return { month, quantity: add(add(fromNumber(item.f1), fromNumber(item.f2)), fromNumber(item.f3)) }; });
  if (months.length <= 1) return months.map((month) => ({ month, quantity: totalQuantity }));
  const days = (month: string) => { const start = Date.parse(`${month}-01T00:00:00Z`); const date = new Date(start); return Math.round((Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - start) / 86_400_000); };
  const total = months.reduce((sum, month) => sum + days(month), 0);
  return months.map((month) => ({ month, quantity: multiply(totalQuantity, divide(fromNumber(days(month)), fromNumber(total))) }));
}

function isBta6CompleteCandidate(context: ElectricitySupplyContext | undefined, regulated: Awaited<ReturnType<typeof calculateRegulatedEeSubset>> | null, contractual: ContractualPassThroughEvaluation | null, request: SimulationRequest): boolean {
  return request.vector === "EE" && request.taxTreatment === "EXCLUDED" && context?.regulatoryCustomerScope === "NON_DOMESTIC_BT_BTA6" && context.asosClassTemporalStatus === "VALID" && context.asosClass !== "UNKNOWN" && contractual?.completeness === "COMPLETE" && regulated !== null && [...regulated.includedComponents].sort().join("|") === [...BTA6_REGULATED_COMPONENTS_INCLUDED].sort().join("|");
}

export interface CalculationDependencies {
  readonly trustedElectricityContext?: ElectricitySupplyContext;
  readonly regulatoryBridge?: Pick<ProductionRegulatoryPersistenceBridge, "list">;
  readonly regulatoryRefreshState?: Pick<TenantRecordRepository<unknown>, "get">;
  readonly regulatoryRuntimeResolver?: CteRegulatoryRuntimeResolver;
  /** Commercial chain gate: when present, only CTEs it accepts take part in a comparison. */
  readonly cteUsable?: (archiveId: string) => boolean;
  /** Tony 22/12/2026 (regola 8): archive id → approved version enabled by its normative validation; others take no part. */
  readonly validatedCteVersions?: ReadonlyMap<string, string> | null;
  /** Why the bill's technical readings could not be trusted, so a quote without ARERA charges can say so. */
  readonly regulatedUnavailableReason?: string;
  /** The supplier and offer of the source bill, and whether it charges a one-off fee. */
  readonly currentOffer?: CurrentSupplyOffer;
  /** CTEs (archive or CTE id) authorized for the source bill although the customer or voltage rules leave them out. */
  readonly eligibilityOverriddenCteIds?: ReadonlySet<string>;
  /** Peak / off-peak kWh read from the approved source bill, never from the request (Tony 30/10, capacity market). */
  readonly billPeakEnergy?: BillPeakEnergy;
}

/** kWh the source bill prints in Terna's peak hours and in the other hours (Riepilogo consumi "Peak" / "Off-Peak"). */
export interface BillPeakEnergy { readonly peakKwh: number; readonly offPeakKwh: number }

export interface CurrentSupplyOffer { readonly supplier: string | null; readonly offer: string | null; readonly oneOffBilled: boolean; readonly indexStructure?: "MONO" | "BANDS" | "HOURLY" | null }

export async function assertNoKnownDomesticTierDivergence(repository: Pick<TenantRecordRepository<unknown>, "get"> | undefined, tenantId: string): Promise<void> {
  if (!repository) return;
  const stored = await repository.get(tenantId, deterministicRecordId("regulatory-refresh-state", tenantId, "regulatory-refresh"));
  const payload = stored?.payload;
  const errors = payload && typeof payload === "object" && !Array.isArray(payload) && Array.isArray((payload as { readonly errors?: unknown }).errors) ? (payload as { readonly errors: readonly unknown[] }).errors : [];
  if (errors.some((error) => typeof error === "string" && error.includes("DOMESTIC_TIER_RATE_DIVERGENCE_UNSUPPORTED"))) throw new CalculationEngineError("DOMESTIC_TIER_RATE_DIVERGENCE_UNSUPPORTED");
}

function profileForEe(request: ElectricitySimulationRequest, month: string): { readonly f1: number; readonly f2: number; readonly f3: number } {
  if (request.consumption.monthlyProfile) return request.consumption.monthlyProfile.find((profile) => profile.month === month) ?? fail("MONTHLY_PROFILE_INVALID");
  if (monthsInSimulationPeriod(request.supplyPeriod).length !== 1) fail("MONTHLY_PROFILE_REQUIRED");
  return { f1: request.consumption.f1, f2: request.consumption.f2, f3: request.consumption.f3 };
}
function profileForGas(request: GasSimulationRequest, month: string): number {
  if (request.consumption.monthlyProfile) return request.consumption.monthlyProfile.find((profile) => profile.month === month)?.smc ?? fail("MONTHLY_PROFILE_INVALID");
  if (monthsInSimulationPeriod(request.supplyPeriod).length !== 1) fail("MONTHLY_PROFILE_REQUIRED");
  return request.consumption.smc;
}

// Tony (1/11, "come si può velocizzare l'analisi?"): the PUN/PSV months of one bill are read once and shared by every
// indexed CTE of the same comparison (the CTEs now run in parallel on the same request), and the months load together.
const marketLoads = new WeakMap<MarketArchiveRepository, WeakMap<SimulationRequest, Promise<readonly MarketArchiveRecord[]>>>();
async function marketForMonths(repository: MarketArchiveRepository, request: SimulationRequest, indexed: boolean): Promise<readonly MarketArchiveRecord[]> {
  if (!indexed) return [];
  let byRequest = marketLoads.get(repository);
  if (!byRequest) { byRequest = new WeakMap(); marketLoads.set(repository, byRequest); }
  const cached = byRequest.get(request);
  if (cached) return cached;
  const pending = Promise.all(monthsInSimulationPeriod(request.supplyPeriod).map(async (month) => {
    const records = await queryApprovedHistoricalMarketData(repository, request.tenantId, `${month}-15`, request.vector);
    const record = records.find((candidate) => candidate.month === month);
    return record ?? fail("MARKET_DATA_MISSING");
  }));
  byRequest.set(request, pending);
  pending.catch(() => byRequest.delete(request));
  return pending;
}

function referenceOf(record: MarketArchiveRecord): CalculationMarketReference { return { recordId: record.record.recordId, version: record.record.version, vector: record.vector, index: record.index, month: record.month, effectiveFrom: record.record.effectiveFrom, effectiveTo: record.record.effectiveTo }; }
function assertPriceCurrency(offer: CalculationReadyOffer, request: SimulationRequest): void {
  if (offer.currency !== request.currency) fail("CURRENCY_INCOMPATIBLE");
  if (offer.taxTreatment !== request.taxTreatment) fail("TAX_TREATMENT_INCOMPATIBLE");
  const componentTaxTreatments = [
    ...offer.fixedFees,
    ...offer.variableFees,
    ...offer.oneOffFees,
    ...offer.commercialDiscounts,
    ...(offer.imbalance.status === "DECLARED" ? [offer.imbalance.component] : []),
    ...(offer.passThroughComponents ?? []).flatMap((component) => component.declarationState === "EXPLICIT_COMPONENT" ? [component.fee] : []),
  ].map((component) => component.taxTreatment);
  const pricingTaxTreatments = offer.pricing.mode === "FIXED"
    ? [offer.pricing.fixedPrice.taxTreatment, ...(offer.pricing.spread.status === "DECLARED" ? [offer.pricing.spread.component.taxTreatment] : [])]
    : [offer.pricing.spread.taxTreatment];
  if ([...componentTaxTreatments, ...pricingTaxTreatments].some((treatment) => treatment !== request.taxTreatment)) fail("TAX_TREATMENT_INCOMPATIBLE");
}

function addElectricityEnergy(target: ComponentDraft[], request: ElectricitySimulationRequest, offer: CalculationReadyOffer, markets: readonly MarketArchiveRecord[], monthlyIndex = false): void {
  const pricing = offer.pricing as ElectricityPricing;
  if (pricing.mode === "FIXED") {
    const total = add(add(fromNumber(request.consumption.f1), fromNumber(request.consumption.f2)), fromNumber(request.consumption.f3));
    target.push({ componentId: "energy:fixed", category: "ENERGY", label: "Energia EE prezzo fisso", sign: "CHARGE", value: multiply(fromNumber(pricing.fixedPrice.amount), total), formulaId: "EE_FIXED_PRICE_TIMES_KWH", formulaInputs: { unit: pricing.fixedPrice.unit, pricePerKwh: pricing.fixedPrice.amount, f1Kwh: request.consumption.f1, f2Kwh: request.consumption.f2, f3Kwh: request.consumption.f3, taxTreatment: pricing.fixedPrice.taxTreatment } });
    if (pricing.spread.status === "DECLARED") target.push({ componentId: "energy:fixed-spread", category: "ENERGY", label: "Spread EE", sign: "CHARGE", value: multiply(fromNumber(pricing.spread.component.amount), total), formulaId: "EE_SPREAD_TIMES_KWH", formulaInputs: { unit: pricing.spread.component.unit, spreadPerKwh: pricing.spread.component.amount, totalKwh: toDecimal(total, 6), taxTreatment: pricing.spread.component.taxTreatment } });
    return;
  }
  markets.forEach((market) => {
    const profile = profileForEe(request, market.month);
    const values = [profile.f1, profile.f2, profile.f3];
    const marketRecord = market.record;
    if (marketRecord.vector !== "EE") fail("MARKET_DATA_INVALID");
    const electricityRecord = marketRecord as ElectricityMonthlyPunRecord;
    const f1 = electricityRecord.f1;
    const f2 = electricityRecord.f2;
    const f3 = electricityRecord.f3;
    if (!f1 || !f2 || !f3) fail("MARKET_VALUES_MISSING");
    const rates = [f1!.value, f2!.value, f3!.value];
    // Monorario (PUN mensile): the month's single GME PUN on all the kWh, as the bill applies it (Tony, 29/10: same CTE, same bill).
    // Tony (17/12, 23/12/2026): only a monthly PUN Index from an authorised source (GME Newsletter, Tabella 1); archived values
    // from other sources are history, never used. A monorario calculation without it stops here, never on the bands.
    const monthly = authorizedPunIndex(electricityRecord);
    if (monthlyIndex && !monthly) fail(electricityRecord.monthly ? PUN_INDEX_SOURCE_NOT_CONFIGURED : "MARKET_MONTHLY_PUN_MISSING");
    if (monthlyIndex && monthly) {
      const quantity = values[0] + values[1] + values[2];
      target.push({ componentId: `energy:${market.month}:f0`, category: "ENERGY", label: `Energia EE indicizzata monoraria ${market.month}`, sign: "CHARGE", value: multiply(add(divide(fromNumber(monthly.value), fromNumber(1000)), fromNumber(pricing.spread.amount)), fromNumber(quantity)), formulaId: "EE_PUN_MWH_TO_KWH_PLUS_SPREAD", formulaInputs: { month: market.month, band: "F0", quantityKwh: quantity, punEurPerMwh: monthly.value, mwhToKwh: 1000, spreadPerKwh: pricing.spread.amount, marketRecordId: marketRecord.recordId, marketVersion: marketRecord.version, taxTreatment: pricing.spread.taxTreatment } });
      return;
    }
    values.forEach((quantity, index) => target.push({ componentId: `energy:${market.month}:f${index + 1}`, category: "ENERGY", label: `Energia EE indicizzata F${index + 1} ${market.month}`, sign: "CHARGE", value: multiply(add(divide(fromNumber(rates[index]), fromNumber(1000)), fromNumber(pricing.spread.amount)), fromNumber(quantity)), formulaId: "EE_PUN_MWH_TO_KWH_PLUS_SPREAD", formulaInputs: { month: market.month, band: `F${index + 1}`, quantityKwh: quantity, punEurPerMwh: rates[index], mwhToKwh: 1000, spreadPerKwh: pricing.spread.amount, marketRecordId: marketRecord.recordId, marketVersion: marketRecord.version, taxTreatment: pricing.spread.taxTreatment } }));
  });
}

// Tony (18/12/2026, motore GAS): the PSV of each month is the ARERA CMEM («Valore CMEM,m»), used only when the CTE defines its
// index with the same method (cte/gas-index.ts); its €/Smc is ARERA's (PCS 0,038520 GJ/Smc) unless the CTE states its own PCS,
// then the €/MWh is converted with it (€/Smc = €/MWh × PCS ÷ 3,6). Every month records source, period, €/MWh, PCS and formula.
const CMEM_SOURCE_PATTERN = /([\d.]+,\d+|\d+(?:\.\d+)?)\s*€\/MWh[^)]*?PCS\s*([\d,.]+)\s*GJ\/Smc/i;
function cmemOf(record: GasMonthlyPsvRecord): { readonly eurPerMwh: Rational; readonly eurPerMwhText: string; readonly pcs: number } {
  const source = (record as { readonly source?: { readonly name?: unknown } }).source;
  const match = typeof source?.name === "string" ? source.name.match(CMEM_SOURCE_PATTERN) : null;
  const pcs = match ? Number.parseFloat(match[2].replace(",", ".")) : ARERA_CMEM_PCS_GJ_PER_SMC;
  if (match) { const text = match[1].includes(",") ? match[1].replace(/\./g, "").replace(",", ".") : match[1]; return { eurPerMwh: fromNumber(Number.parseFloat(text)), eurPerMwhText: text, pcs }; }
  // Without the €/MWh in the source, it is ARERA's €/Smc taken back with ARERA's own PCS.
  const eurPerMwh = divide(multiply(fromNumber(record.value.value), fromNumber(GJ_PER_MWH)), fromNumber(pcs));
  return { eurPerMwh, eurPerMwhText: String(toDecimal(eurPerMwh, 6)), pcs };
}
function addGasEnergy(target: ComponentDraft[], request: GasSimulationRequest, offer: CalculationReadyOffer, markets: readonly MarketArchiveRecord[]): Rational {
  const pricing = offer.pricing as GasPricing;
  const coefficient = request.consumption.correctionCoefficient.value === undefined ? fromNumber(1) : fromNumber(request.consumption.correctionCoefficient.value);
  const effectiveTotal = multiply(fromNumber(request.consumption.smc), coefficient);
  if (pricing.mode === "FIXED") target.push({ componentId: "energy:fixed", category: "ENERGY", label: "Energia GAS prezzo fisso", sign: "CHARGE", value: multiply(fromNumber(pricing.fixedPrice.amount), effectiveTotal), formulaId: "GAS_FIXED_PRICE_TIMES_SMC", formulaInputs: { unit: pricing.fixedPrice.unit, pricePerSmc: pricing.fixedPrice.amount, smc: request.consumption.smc, correctionCoefficient: request.consumption.correctionCoefficient.value ?? 1, correctionCoefficientRequired: request.consumption.correctionCoefficient.required, effectiveSmc: toDecimal(effectiveTotal, 6), taxTreatment: pricing.fixedPrice.taxTreatment } });
  else {
    const verification = verifyGasIndex(pricing.indexDefinition, offer.offerCode);
    if (verification.methodology !== "CORRESPONDING") fail("GAS_INDEX_NOT_VERIFIED");
    const ctePcs = pricing.indexDefinition?.pcsGjPerSmc ?? null;
    markets.forEach((market) => {
      const smc = profileForGas(request, market.month);
      const marketRecord = market.record;
      if (marketRecord.vector !== "GAS") fail("MARKET_DATA_INVALID");
      const gasRecord = marketRecord as GasMonthlyPsvRecord;
      const cmem = cmemOf(gasRecord);
      // The CTE's own PCS, when it differs from ARERA's, converts the €/MWh; otherwise ARERA's €/Smc is used as published.
      const ownPcs = ctePcs !== null && Math.abs(ctePcs - cmem.pcs) > 1e-9;
      const psv = ownPcs ? divide(multiply(cmem.eurPerMwh, fromNumber(ctePcs)), fromNumber(GJ_PER_MWH)) : fromNumber(gasRecord.value.value);
      const source = (gasRecord as { readonly source?: { readonly sourceId?: string; readonly name?: string; readonly url?: string; readonly sourceSha256?: string } }).source;
      target.push({ componentId: `energy:${market.month}`, category: "ENERGY", label: `Energia GAS indicizzata ${market.month}`, sign: "CHARGE", value: multiply(add(psv, fromNumber(pricing.spread.amount)), multiply(fromNumber(smc), coefficient)), formulaId: "GAS_PSV_PLUS_SPREAD_TIMES_SMC", formulaInputs: { month: market.month, smc, correctionCoefficient: request.consumption.correctionCoefficient.value ?? 1, correctionCoefficientRequired: request.consumption.correctionCoefficient.required, effectiveSmc: toDecimal(multiply(fromNumber(smc), coefficient), 6), psvEurPerSmc: ownPcs ? toDecimal(psv, 6) : gasRecord.value.value, psvEurPerSmcPublished: gasRecord.value.value, psvEurPerMwh: cmem.eurPerMwhText, pcsGjPerSmc: ownPcs ? ctePcs : cmem.pcs, pcsOrigin: ownPcs ? "CTE" : "ARERA_CMEM", spreadPerSmc: pricing.spread.amount, ctePriceFormula: "(PSV + spread) × Smc × C", indexMethodology: verification.methodology, indexVerification: verification.reason, marketSourceId: source?.sourceId ?? "", marketSource: source?.name ?? "", marketSourceUrl: source?.url ?? "", marketSourceSha256: source?.sourceSha256 ?? "", marketPeriod: `${gasRecord.effectiveFrom}/${gasRecord.effectiveTo}`, marketRecordId: gasRecord.recordId, marketVersion: gasRecord.version, taxTreatment: pricing.spread.taxTreatment } });
    });
  }
  if (pricing.mode === "FIXED" && pricing.spread.status === "DECLARED") target.push({ componentId: "energy:fixed-spread", category: "ENERGY", label: "Spread GAS", sign: "CHARGE", value: multiply(fromNumber(pricing.spread.component.amount), effectiveTotal), formulaId: "GAS_SPREAD_TIMES_SMC", formulaInputs: { spreadPerSmc: pricing.spread.component.amount, effectiveSmc: toDecimal(effectiveTotal, 6), taxTreatment: pricing.spread.component.taxTreatment } });
  return effectiveTotal;
}

function readyVersion(record: CteArchiveRecord): CteArchiveVersion { const commercialStatus = commercialStatusOf(record); if (commercialStatus === "BLOCKED") return fail("CTE_COMMERCIAL_BLOCKED"); if (commercialStatus === "DELETED") return fail("CTE_COMMERCIAL_DELETED"); const version = currentApprovedCteVersion(record); if (version === null || version.status !== "APPROVED" || version.contract.approval.status !== "APPROVED") return fail("CTE_NOT_APPROVED"); return version; }

export interface EligibleOffer {
  readonly record: CteArchiveRecord;
  readonly version: CteArchiveVersion;
  readonly offer: CalculationReadyOffer;
  readonly markets: readonly MarketArchiveRecord[];
}

export async function prepareApprovedOffer(cteRepository: CteArchiveRepository, marketRepository: MarketArchiveRepository, request: SimulationRequest, archiveId: string, overridden?: ReadonlySet<string>): Promise<EligibleOffer> {
  assertEeNetTaxPolicy(request);
  const record = await cteRepository.get(request.tenantId, archiveId);
  if (record === null) return fail("CTE_NOT_FOUND");
  if (record.vector !== request.vector) fail("VECTOR_MISMATCH");
  const version = readyVersion(record);
  const offer: CalculationReadyOffer = (() => { try { const result = toCalculationReadyOffer(version.contract); assertCalculationReadyFees([...result.fixedFees, ...result.variableFees, ...result.oneOffFees, ...(result.imbalance.status === "DECLARED" ? [result.imbalance.component] : []), ...result.commercialDiscounts, ...(result.passThroughComponents ?? []).flatMap((component) => component.declarationState === "EXPLICIT_COMPONENT" ? [component.fee] : [])]); return result; } catch { return fail("CALCULATION_READY_INVALID"); } })();
  assertPriceCurrency(offer, request);
  return prepareAdjustedOffer(record, version, offer, request, marketRepository, overridden?.has(record.archiveId) === true || overridden?.has(record.cteId) === true);
}

async function prepareAdjustedOffer(record: CteArchiveRecord, version: CteArchiveVersion, baseOffer: CalculationReadyOffer, request: SimulationRequest, marketRepository: MarketArchiveRepository, authorized = false): Promise<EligibleOffer> {
  // Company correttivi are part of the offer the customer is quoted, in every calculation path.
  const offer = applyCommercialAdjustment(baseOffer, record.commercialAdjustment);
  // The bill period is only the consumption basis: the offer must be subscribable on the calculation date.
  // Tony 17/12/2026: last day of validity and expiry included («adesioni entro il 31/12» is still subscribable on 31/12).
  if (request.calculationDate < offer.validity.periodStart || request.calculationDate > offer.validity.periodEnd) fail("CTE_VALIDITY_MISMATCH");
  if (offer.expiry.status === "EXPIRES_ON" && offer.expiry.date < request.calculationDate) fail("CTE_EXPIRED");
  if (!offer.vector || offer.vector !== request.vector) fail("VECTOR_MISMATCH");
  if (!offer.vector || !record.versions.some((candidate) => candidate.versionId === version.versionId && candidate.status === "APPROVED")) fail("CTE_NOT_APPROVED");
  const contract = version.contract;
  // A CTE authorized for this bill (Tony 29/10) is calculated although its customer or voltage rule leaves the bill out.
  if (!authorized && !contract.eligibility.customerTypes.includes(request.customerCategory)) fail("CUSTOMER_NOT_ELIGIBLE");
  if (!authorized && request.vector === "EE" && contract.vector === "EE" && !contract.eligibility.voltageLevels.includes(request.voltageLevel)) fail("VOLTAGE_NOT_ELIGIBLE");
  if (offer.commercialDiscounts.some((fee) => fee.unit === "EUR_PER_SMC" && request.vector === "EE" || fee.unit === "EUR_PER_KWH" && request.vector === "GAS")) fail("FEE_UNIT_MISMATCH");
  const indexed = offer.pricing.mode === "INDEXED"; const markets = await marketForMonths(marketRepository, request, indexed);
  return { record, version, offer, markets };
}

export async function assertCommerciallyActive(cteRepository: CteArchiveRepository, tenantId: string, archiveId: string, versionId: string): Promise<void> {
  const record = await cteRepository.get(tenantId, archiveId);
  if (record === null) return fail("CTE_NOT_FOUND");
  const commercialStatus = commercialStatusOf(record);
  if (commercialStatus === "BLOCKED") return fail("CTE_COMMERCIAL_BLOCKED");
  if (commercialStatus === "DELETED") return fail("CTE_COMMERCIAL_DELETED");
  const version = currentApprovedCteVersion(record);
  if (version === null || version.versionId !== versionId || version.status !== "APPROVED" || version.contract.approval.status !== "APPROVED") return fail("CTE_NOT_APPROVED");
}

export async function calculatePreparedOffer(request: SimulationRequest, prepared: EligibleOffer, dependencies: CalculationDependencies = {}): Promise<CalculationResult> {
  assertEeNetTaxPolicy(request);
  // Tony 17/12/2026: every calculation path stops here for a CTE on the 300/05 parameter (PUNop): never the PUN Index in its place.
  // Tony 17/12/2026: a CTE on the monthly PUN Index GME (source not configured) stops here too: never the bands in its place.
  const unsupportedIndex = unsupportedPriceIndex(prepared.version.contract);
  if (unsupportedIndex) fail(unsupportedIndexCode(unsupportedIndex));
  let cteRuntime: CteRuntimeResolution | null = null;
  if (request.vector === "EE" && (prepared.offer.dispatchingReference !== undefined || prepared.offer.lossReference !== undefined || (prepared.offer.capacityMarketSchedule ?? []).some((entry) => entry.mode === "OFFICIAL_PASS_THROUGH"))) {
    // The CTE's official pass-through values (capacity, dispatching, losses): on a competitor bill they are priced below
    // (official value when resolved, else the value the CTE states), and a missing official value no longer drops the offer.
    try {
      // Tony (15/11, rule 7): the official values of the billed period, never those of the day of the calculation.
      cteRuntime = await resolveCteRegulatoryRuntime(prepared.version.contract, { tenantId: request.tenantId, effectiveAt: request.supplyPeriod.periodStart.slice(0, 10), customerScope: dependencies.trustedElectricityContext?.regulatoryCustomerScope ?? "ALL_ELECTRICITY", voltageLevel: request.voltageLevel }, dependencies.regulatoryRuntimeResolver);
    } catch (error) {
      if (!request.sourceBill) throw error;
      cteRuntime = null;
    }
    // The loss coefficient is the typed TIS Tabella 4 percentage (network-losses.ts), not an archived record: a CTE that
    // refers to Tabella 4 is ready when the table covers the billed period and voltage.
    const lossCovered = tisTable4LossCoefficient(request.voltageLevel, request.supplyPeriod.periodStart, request.supplyPeriod.periodEnd) !== null;
    const blockers = (cteRuntime?.blockers ?? []).filter((blocker) => !(lossCovered && blocker === "LOSS_REGULATORY_VALUE_MISSING"));
    if (cteRuntime && blockers.length > 0 && !request.sourceBill) throw new CalculationEngineError(blockers[0] ?? "REGULATORY_RUNTIME_VALUE_MISSING");
  }
  let regulated: Awaited<ReturnType<typeof calculateRegulatedEeSubset>> | null = null;
  let regulatedMissingReason = dependencies.regulatedUnavailableReason ?? "CONTEXT_MISSING";
  // A competitor bill without its technical readings (supply use, BTA6 power basis) is quoted on commercial costs only.
  if (request.vector === "EE" && request.sourceBill && dependencies.trustedElectricityContext) {
    const trustedElectricityContext = dependencies.trustedElectricityContext;
    const regulatoryBridge = dependencies.regulatoryBridge;
    if (!regulatoryBridge) throw new CalculationEngineError("REGULATORY_BRIDGE_REQUIRED");
    await assertNoKnownDomesticTierDivergence(dependencies.regulatoryRefreshState, request.tenantId);
    const execution: RegulatedEeExecutionContext = { trustedElectricityContext, regulatoryBridge };
    try {
      regulated = await calculateRegulatedEeSubset(request, execution);
    } catch (error) {
      // Customer scopes without official regulated tariffs on file (e.g. business BT other than BTA6) are quoted on commercial costs only.
      // Tony (27/10): a missing ARERA value never blocks the quote; the receipt says which table is missing.
      if (!(error instanceof Error) || !/^REGULATORY_(REFRESH_DOMAIN_UNREGISTERED|TIMELINE_GAP|TIMELINE_UNVERIFIED|TIMELINE_OVERLAP|TIMELINE_VARIANT_REQUIRED)/.test(error.message)) throw error;
      regulated = null;
      const scope = dependencies.trustedElectricityContext.regulatoryCustomerScope;
      regulatedMissingReason = error.message.startsWith("REGULATORY_REFRESH_DOMAIN_UNREGISTERED") ? `SCOPE_UNREGISTERED_${scope}` : error.message.startsWith("REGULATORY_TIMELINE_VARIANT_REQUIRED") ? `ASOS_CLASS_UNKNOWN_${scope}` : `${error.message.startsWith("REGULATORY_TIMELINE_OVERLAP") ? "TIMELINE_OVERLAP" : error.message.startsWith("REGULATORY_TIMELINE_UNVERIFIED") ? "TIMELINE_UNVERIFIED" : "TIMELINE_GAP"}_${error.message.split(":")[1] ?? "ARERA"}_${scope}`;
    }
  }
  const drafts: ComponentDraft[] = [];
  const totalQuantity = request.vector === "EE" ? add(add(fromNumber(request.consumption.f1), fromNumber(request.consumption.f2)), fromNumber(request.consumption.f3)) : multiply(fromNumber(request.consumption.smc), request.consumption.correctionCoefficient.value === undefined ? fromNumber(1) : fromNumber(request.consumption.correctionCoefficient.value));
  const months = monthCount(request);
  // The bill priced with this same CTE says how the index runs over time: a monorario bill takes the monthly PUN.
  const sameAsBill = dependencies.currentOffer !== undefined && isSameOffer({ billSupplier: dependencies.currentOffer.supplier, billOffer: dependencies.currentOffer.offer, offerSupplier: prepared.version.contract.supplier.name, offerCode: prepared.version.contract.offer.code, offerName: prepared.version.contract.offer.name });
  // Tony 23/12/2026: a CTE on the monthly PUN Index GME is priced on that index only (all kWh), never on the bands.
  if (request.vector === "EE") addElectricityEnergy(drafts, request, prepared.offer, prepared.markets, (sameAsBill && dependencies.currentOffer?.indexStructure === "MONO") || requiresMonthlyPunIndex(prepared.version.contract)); else addGasEnergy(drafts, request, prepared.offer, prepared.markets);
  addFeeComponents(drafts, prepared.offer.fixedFees, "FIXED_FEE", request, totalQuantity, months);
  // Tony (28/10, BPower BE Family Casa Protetta): "PUN Index GME + 0,03 €/kWh" was read as the spread and again as a
  // generic per-kWh fee ("Quote variabili 0,0300"). A per-kWh fee equal to the indexed spread, with no name of its own, is
  // that spread repeated.
  const indexedSpread = prepared.offer.pricing.mode === "INDEXED" ? prepared.offer.pricing.spread.amount : null;
  const repeatsSpread = (fee: CalculationReadyOffer["variableFees"][number]) => indexedSpread !== null && fee.unit === "EUR_PER_KWH" && Math.abs(fee.amount - indexedSpread) < 1e-9 && !/commercializ|sbilanc|dispacc|capacit|perdit|gestion|servizi|verde|green/i.test(fee.label);
  // Tony (18/12/2026, GAS FAMILY 26 «Totale corrispettivi a consumo del venditore PSV + 0,18 €/Smc»): the reading stored the
  // offer box as the spread and again as «Quote variabili 0,18 €/Smc». A per-Smc fee equal to the CTE's own spread, with no name
  // of its own, is that spread repeated (compared with the CTE's spread, before any company correttivo moves it). Gas only.
  const cteGasSpread = request.vector === "GAS" && prepared.version.contract.vector === "GAS" && prepared.version.contract.pricing.mode === "INDEXED" ? prepared.version.contract.pricing.spread.amount : null;
  const repeatsGasSpread = (fee: CalculationReadyOffer["variableFees"][number]) => cteGasSpread !== null && fee.unit === "EUR_PER_SMC" && Math.abs(fee.amount - cteGasSpread) < 1e-9 && /^\s*quot[ae]\s+variabil[ei]\s*$/i.test(fee.label ?? "");
  // Tony (29/10): "lo spread 0,03 è comprensivo di quello che prevede la norma". A household offer from 1 April 2026 has one
  // spread covering every cost outside the index, sbilanciamento and commercializzazione included (delibera 386/2025/R/com):
  // a per-kWh imbalance or commercialization charge read apart from it is the spread again, never a second charge.
  const householdSpreadOnly = request.vector === "EE" && indexedSpread !== null && dependencies.trustedElectricityContext?.regulatoryCustomerScope?.startsWith("DOMESTIC") === true && request.supplyPeriod.periodStart.slice(0, 10) >= "2026-04-01";
  const insideSpread = (fee: CalculationReadyOffer["variableFees"][number]) => householdSpreadOnly && fee.unit === "EUR_PER_KWH" && /commercializ|sbilanc/i.test(`${fee.label ?? ""} ${fee.feeId ?? ""}`);
  addFeeComponents(drafts, prepared.offer.variableFees.filter((fee) => !repeatsSpread(fee) && !insideSpread(fee) && !repeatsGasSpread(fee)), "VARIABLE_FEE", request, totalQuantity, months);
  if (!householdSpreadOnly) addDeclaredComponent(drafts, prepared.offer.imbalance, "IMBALANCE", request, totalQuantity, months);
  // Tony (28/10): "certamente il contributo una tantum solo sulla prima bolletta". A bill already issued with this CTE that
  // does not charge it is not the first one, so its simulation leaves the one-off fees out.
  const current = dependencies.currentOffer;
  const laterBill = current !== undefined && !current.oneOffBilled && isSameOffer({ billSupplier: current.supplier, billOffer: current.offer, offerSupplier: prepared.version.contract.supplier.name, offerCode: prepared.version.contract.offer.code, offerName: prepared.version.contract.offer.name });
  // Tony (18/12/2026, motore GAS; reading rule «voltura, subentro, costo pratica ... non sono spesa di fornitura»): a gas one-off
  // the CTE charges only on a voltura or subentro is not priced on a change of supplier; it is listed in the warnings. Gas only.
  // Tony 22/12/2026 15:31Z («costi obbligatori»): the same holds for electricity. BPower EE CTEs charge «€ 50,00 + Iva per
  // il costo pratica» only «In caso di Voltura … o Subentro»; a change of supplier is neither. Only the first item of a
  // label is read for EE, so «Gestione APP e servizi di €1,50; In caso di Voltura …» keeps its mandatory 1,50 €.
  const conditionalGasOneOff = (fee: CteFeeComponent) => request.vector === "GAS" ? /voltur|subentr|costo\s+pratica/i.test(fee.label ?? "") : /voltur|subentr|costo\s+pratica/i.test((fee.label ?? "").split(";")[0]);
  const skippedOneOffs = prepared.offer.oneOffFees.filter(conditionalGasOneOff);
  if (!laterBill) addOneOffComponents(drafts, prepared.offer.oneOffFees.filter((fee) => !conditionalGasOneOff(fee)));
  addFeeComponents(drafts, prepared.offer.commercialDiscounts, "DISCOUNT", request, totalQuantity, months);
  const bta6 = request.vector === "EE" && dependencies.trustedElectricityContext?.regulatoryCustomerScope === "NON_DOMESTIC_BT_BTA6";
  const contractual = bta6 ? evaluateContractualPassThrough(prepared.offer, request.supplyPeriod) : null;
  if (bta6) addPassThroughComponents(drafts, prepared.offer, request, totalQuantity);
  const missingOfficial: string[] = [];
  if (request.vector === "EE" && request.sourceBill) {
    // The monthly ARERA capacity charges the refresh stored, over the hand-checked table.
    const stored = dependencies.regulatoryBridge ? await dependencies.regulatoryBridge.list(request.tenantId, { componentCode: "CAPACITY_MARKET", customerScope: "ALL_ELECTRICITY", normalizedUnit: "EUR/KWH" }).catch(() => []) : [];
    const tide = dependencies.regulatoryBridge ? await dependencies.regulatoryBridge.list(request.tenantId, { componentCode: "DISPATCHING_TOTAL", regulatoryVariant: "TIDE" }).catch(() => []) : [];
    // Households other than residents: the month's CDISPD from the archive (one value for all households, TIV comma 48.9).
    const scope = dependencies.trustedElectricityContext?.regulatoryCustomerScope;
    // Tony (24/11/2026, decisione A): a domestic BT supply whose residence is not stated. The supply context stops on
    // DOMESTIC_RESIDENCE_REQUIRED only after reading the use as DOMESTIC in bassa tensione, so the household is verified;
    // business supplies never get here (Tony: "non estendere la regola ai clienti business").
    const householdWithoutResidence = !dependencies.trustedElectricityContext && dependencies.regulatedUnavailableReason === "DOMESTIC_RESIDENCE_REQUIRED" && request.customerCategory === "RESIDENTIAL";
    const cdispdMonths = ((scope?.startsWith("DOMESTIC") && scope !== "DOMESTIC_RESIDENT_BT") || householdWithoutResidence) && dependencies.regulatoryBridge
      ? [...await dependencies.regulatoryBridge.list(request.tenantId, { componentCode: "DISPATCHING_TOTAL", customerScope: "DOMESTIC_RESIDENT_BT", normalizedUnit: "EUR/KWH" }).catch(() => [])]
        // Household dispatching is only CDISPD; the latest reading of a month wins.
        .sort((left, right) => left.retrievedAt.localeCompare(right.retrievedAt))
        .map((record) => ({ month: record.effectiveFrom.slice(0, 7), centsPerKwh: record.normalizedValue * 100, resolution: `ARERA CDISPD ${record.effectiveFrom.slice(0, 7)}`, url: record.sourceReference }))
        .filter((month, index, all) => all.findLastIndex((other) => other.month === month.month) === index)
      : null;
    // Terna's quarterly capacity charges, whatever scope stored them: the same for every customer outside the TIV (Tony 30/10).
    const bridge = dependencies.regulatoryBridge;
    const ternaCapacity = bridge ? (await Promise.all((["CAPACITY_MARKET_PEAK", "CAPACITY_MARKET_OFF_PEAK"] as const).map((componentCode) => bridge.list(request.tenantId, { componentCode, normalizedUnit: "EUR/KWH" }).catch(() => [])))).flat() : [];
    addCtePassThroughs(drafts, request, prepared.offer, cteRuntime, totalQuantity, dependencies.trustedElectricityContext, missingOfficial, mergeAreraCapacityMonths(stored), mergeTernaTideQuarters(tide), regulated === null || scope !== "DOMESTIC_RESIDENT_BT" ? null : regulated.dispatchingMissing ? "MISSING" : "PRICED", cdispdMonths, mergeTernaCapacityQuarters(ternaCapacity), dependencies.billPeakEnergy ?? null, householdWithoutResidence);
  }
  // Tony: transport and system charges always come from the ARERA tables; when they can't, the receipt says why.
  if (request.vector === "EE" && request.sourceBill && regulated === null) missingOfficial.push(`REGULATED:${regulatedMissingReason}`);
  // Tony (27/11/2026, attività 06): a BTA6 month whose power the bill does not document leaves the power quota NON
  // DETERMINABILE: the total is provisional, no saving, no proposal (same path as dispatching and capacity, decision B 24/11).
  if (regulated?.bta6PowerQuotaMissing) missingOfficial.push(`BTA6_POWER_QUOTA:${regulated.bta6PowerQuotaMissing}`);
  // Tony (28/11/2026, decisione A): the informative checks of the BTA6 power (ingestion/bta6-power-basis.ts) travel with the
  // result, the same ones the reading shows; they never change an amount.
  const bta6PowerNotices = (regulated?.bta6PowerBasis?.checks ?? []).filter((check) => check.severity === "AVVISO").map((check) => `BTA6_POWER_CHECK:${check.code}:${check.month ?? "PERIODO"}`);
  const commercialComponents = convertDrafts(drafts);
  const regulatedComponents = regulated?.components ?? [];
  const components = [...commercialComponents, ...regulatedComponents];
  const totalCommercial = totalMinor(commercialComponents);
  const totalRegulated = regulated === null ? null : totalMinor(regulatedComponents);
  const totalPlusRegulated = totalRegulated === null ? null : totalCommercial + totalRegulated;
  if (totalQuantity.numerator < BigInt(0)) fail("CALCULATION_ZERO_CONSUMPTION");
  const unit: "EUR_PER_KWH" | "EUR_PER_SMC" = request.vector === "EE" ? "EUR_PER_KWH" : "EUR_PER_SMC";
  // Tony (5/11/2026, BPower settembre: "Consumi fatturati in questo documento 0 kWh"): a month billed at 0 kWh is still
  // simulated, on the fixed charges alone; the cost per kWh is then not meaningful and is shown as 0.
  const unitCost = { amount: totalQuantity.numerator === BigInt(0) ? 0 : toDecimal(divide(rational(BigInt(totalCommercial), BigInt(100)), totalQuantity), 6), unit, currency: "EUR" as const };
  const marketData = prepared.markets.map(referenceOf);
  const normalizedInput = request;
  const domesticComplete = request.vector === "EE" && dependencies.trustedElectricityContext?.regulatoryCustomerScope === "DOMESTIC_RESIDENT_BT" && regulated !== null && isDomesticNetOfTaxCompleteComponents(regulated.includedComponents);
  const bta6CompleteCandidate = isBta6CompleteCandidate(dependencies.trustedElectricityContext, regulated, contractual, request);
  const netOfTaxComplete = domesticComplete || bta6CompleteCandidate;
  const costScope = regulated === null ? "COMMERCIAL_ONLY" as const : netOfTaxComplete ? "COMMERCIAL_PLUS_REGULATED_NET_OF_TAX_COMPLETE" as const : "COMMERCIAL_PLUS_REGULATED_PARTIAL" as const;
  const baselineScope = request.baseline?.costScope ?? "COMMERCIAL_ONLY";
  const baselineComparable = request.baseline === undefined ? null : roundCents(fromNumber(baselineScope === "COMMERCIAL_ONLY" ? request.baseline.totalCommercialCost : request.baseline.comparisonCost ?? fail("CALCULATION_SAVINGS_INVALID")));
  const resultComparable = costScope === "COMMERCIAL_ONLY" ? totalCommercial : totalPlusRegulated ?? fail("CALCULATION_SAVINGS_INVALID");
  const comparableSavings = baselineComparable === null || baselineScope !== costScope ? null : money(baselineComparable - resultComparable);
  const contractualMetadata = contractual === null ? {} : { contractualPassThroughCompleteness: contractual.completeness, contractualPassThroughStates: contractual.states, bta6NetOfTaxCompleteCandidate: bta6CompleteCandidate };
  const payload = { schemaVersion: 1 as const, engineVersion: "1" as const, normalizedInput, sourceCte: { archiveId: prepared.record.archiveId, cteId: prepared.record.cteId, versionId: prepared.version.versionId, version: prepared.version.contract.version, supplier: prepared.version.contract.supplier.name, offerCode: prepared.offer.offerCode }, marketData, components, totalCommercialCost: money(totalCommercial), totalRegulatedSubsetCost: totalRegulated === null ? null : money(totalRegulated), totalCommercialPlusRegulatedSubsetCost: totalPlusRegulated === null ? null : money(totalPlusRegulated), costScope, regulatedComponentsIncluded: regulated === null ? [] : [...regulated.includedComponents], regulatoryData: { references: regulated?.references ?? [] }, unitCost, roundingPolicy: "ROUND_HALF_UP_TO_CENT_PER_COMPONENT" as const, ...contractualMetadata };
  const resultFingerprint = fingerprint(payload);
  return { ...payload, calculationId: `calc_${resultFingerprint.slice(0, 32)}`, fingerprint: resultFingerprint, calculatedAt: `${request.calculationDate}T00:00:00.000Z`, tenantId: request.tenantId, vector: request.vector, customerCategory: request.customerCategory, ...(request.vector === "EE" ? { voltageLevel: request.voltageLevel } : {}), calculationDate: request.calculationDate, supplyPeriod: request.supplyPeriod, currency: "EUR", taxTreatment: request.taxTreatment, savingsVsBaseline: comparableSavings, warnings: [...componentWarning(request), ...(regulated === null || netOfTaxComplete ? [] : [regulated.partialWarning]), ...(request.baseline !== undefined && baselineScope !== costScope ? ["BASELINE_COST_SCOPE_MISMATCH"] : []), ...missingOfficial.map((item) => `OFFICIAL_VALUE_MISSING:${item}`), ...bta6PowerNotices, ...skippedOneOffs.map((fee) => `${request.vector === "GAS" ? "GAS" : "EE"}_ONE_OFF_CONDITIONAL_EXCLUDED:${fee.feeId}`), ...(request.vector === "GAS" && request.sourceBill ? ["GAS_REGULATED_NOT_CALCULATED"] : [])] };
}

export async function calculateApprovedOffer(cteRepository: CteArchiveRepository, marketRepository: MarketArchiveRepository, request: SimulationRequest, archiveId: string, dependencies: CalculationDependencies = {}): Promise<CalculationResult> { const prepared = await prepareApprovedOffer(cteRepository, marketRepository, request, archiveId, dependencies.eligibilityOverriddenCteIds); return calculatePreparedOffer(request, prepared, dependencies); }

export function exclusionFor(record: CteArchiveRecord, code: CalculationExclusionCode, message: string): CalculationExclusion { const version = record.currentApprovedVersionId ? record.versions.find((candidate) => candidate.versionId === record.currentApprovedVersionId) : null; const contract = version?.contract ?? record.versions[0]?.contract; return { archiveId: record.archiveId, cteId: record.cteId, vector: record.vector, supplier: contract?.supplier.name ?? "", offerCode: contract?.offer.code ?? "", cteVersion: version?.contract.version ?? null, code, message }; }
