import type { ElectricitySupplyContext } from "./trusted-ee-supply-context.ts";
import type { ElectricitySimulationRequest, CalculationComponent, RegulatoryDataReference, RegulatedComponentIncluded } from "./types.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { DOMESTIC_NET_OF_TAX_COMPLETE_COMPONENTS } from "./types.ts";
import type { RegulatoryCustomerScope, RegulatoryVariant } from "../foundation/regulatory-types.ts";
import type { ProductionRegulatoryPersistenceBridge } from "../regulatory-bridge.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { resolveRegulatoryTimeline, type RegulatoryTimeline, type RegulatoryTimelineSegment } from "./regulatory-timeline.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { add, divide, fromNumber, multiply, roundCents, toDecimal, type Rational } from "./decimal.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { monthsInSimulationPeriod } from "./input.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { assertCalculatedRegulatoryDomain, CALCULATED_REGULATORY_DOMAINS } from "../regulatory-refresh/registry.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { DOMESTIC_EQUAL_RATE_APPLICATION_BASIS } from "../foundation/arera-electricity-regulatory.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { bta6PowerBasis, type Bta6MonthPower, type Bta6PowerBasis } from "../ingestion/bta6-power-basis.ts";

export const REGULATED_COMPONENTS_INCLUDED = ["UC3_ENERGY", "UC6_ENERGY", "UC6_POWER", "NETWORK_FIXED", "NETWORK_POWER", "TRANSMISSION_ENERGY", "DISPATCHING_TOTAL_ENERGY"] as const;
export const REGULATED_SUBSET_PARTIAL_WARNING = "REGULATED_SUBSET_PARTIAL_NETWORK_UC3_UC6_ONLY" as const;
export const BTA6_REGULATED_COMPONENTS_INCLUDED = ["NETWORK_FIXED", "NETWORK_POWER", "NETWORK_ENERGY", "METERING_FIXED", "TRANSMISSION_ENERGY", "UC3_ENERGY", "UC6_ENERGY", "UC6_FIXED", "ARIM_FIXED", "ARIM_POWER", "ARIM_ENERGY", "ASOS_FIXED", "ASOS_POWER", "ASOS_ENERGY"] as const;
export const BTA6_REGULATED_SUBSET_PARTIAL_WARNING = "REGULATED_SUBSET_PARTIAL_BTA6_NETWORK_METERING_TRANSMISSION_UC3_UC6_ARIM_ASOS_ONLY" as const;
export const BTA6_ASOS_EXCLUDED_CLASS_UNKNOWN = "BTA6_ASOS_EXCLUDED_CLASS_UNKNOWN" as const;
export const BTA1_5_REGULATED_SUBSET_PARTIAL_WARNING = "REGULATED_SUBSET_PARTIAL_BTA1_5_NETWORK_METERING_TRANSMISSION_UC3_UC6_ARIM_ASOS_ONLY" as const;
export const DOMESTIC_RESIDENT_REGULATED_SUBSET_PARTIAL_WARNING = "REGULATED_SUBSET_PARTIAL_DOMESTIC_NETWORK_UC3_UC6_ASOS_ARIM_ONLY" as const;
export const DOMESTIC_NON_RESIDENT_REGULATED_SUBSET_PARTIAL_WARNING = "REGULATED_SUBSET_PARTIAL_DOMESTIC_NON_RESIDENT_NETWORK_UC3_UC6_ASOS_ARIM_ONLY" as const;
export { CALCULATED_REGULATORY_DOMAINS };

function canonicalComponentSet(values: readonly RegulatedComponentIncluded[]): readonly RegulatedComponentIncluded[] { return [...new Set(values)].sort() as RegulatedComponentIncluded[]; }
export function isDomesticNetOfTaxCompleteComponents(values: readonly RegulatedComponentIncluded[]): boolean {
  return canonicalComponentSet(values).join("|") === canonicalComponentSet(DOMESTIC_NET_OF_TAX_COMPLETE_COMPONENTS).join("|");
}

export interface RegulatedEeExecutionContext {
  readonly trustedElectricityContext: ElectricitySupplyContext;
  readonly regulatoryBridge: Pick<ProductionRegulatoryPersistenceBridge, "list">;
}

export interface RegulatedEeCalculation {
  readonly components: readonly CalculationComponent[];
  readonly references: readonly RegulatoryDataReference[];
  readonly includedComponents: readonly RegulatedComponentIncluded[];
  readonly partialWarning: string;
  /** Domestic only: the month's CDISPD is not in the archive, so dispatching is left out and the rest is still priced. */
  readonly dispatchingMissing?: boolean;
  /**
   * BTA6 only (Tony 27/11/2026, attività 06): the bill does not document the power of every month, so the power quota of
   * network, ARIM and ASOS is NON DETERMINABILE and left out (no amount invented); the rest is still priced. The code says why.
   */
  readonly bta6PowerQuotaMissing?: string;
  /** BTA6 only: the power of each month the power quota was priced on, or why it could not be. */
  readonly bta6PowerBasis?: Bta6PowerBasis;
}

const fail = (code: string): never => { throw new Error(code); };
const money = (minorUnits: number) => ({ amount: minorUnits / 100, minorUnits, currency: "EUR" as const });

function monthBoundary(value: string): string {
  const date = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-01$/.test(date) || value !== `${date}T00:00:00.000Z`) return fail("REGULATORY_PRORATION_UNSUPPORTED");
  return date;
}

function assertMonthAligned(timeline: RegulatoryTimeline): void {
  timeline.segments.forEach((segment) => { monthBoundary(segment.segmentStart); monthBoundary(segment.segmentEnd); });
}

function quantityForSegment(request: ElectricitySimulationRequest, segment: RegulatoryTimelineSegment, segmentCount: number): Rational {
  if (segmentCount === 1) return add(add(fromNumber(request.consumption.f1), fromNumber(request.consumption.f2)), fromNumber(request.consumption.f3));
  const profile = request.consumption.monthlyProfile;
  if (!profile) return fail("REGULATORY_CONSUMPTION_ALLOCATION_REQUIRED");
  const months = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) });
  return months.reduce((total, month) => {
    const item = profile.find((candidate) => candidate.month === month);
    if (!item) return fail("REGULATORY_CONSUMPTION_ALLOCATION_REQUIRED");
    return add(total, add(add(fromNumber(item.f1), fromNumber(item.f2)), fromNumber(item.f3)));
  }, fromNumber(0));
}

function referenceOf(segment: RegulatoryTimelineSegment): RegulatoryDataReference {
  return {
    componentCode: segment.componentCode,
    customerScope: segment.customerScope,
    normalizedUnit: segment.normalizedUnit,
    ...(segment.regulatoryVariant === undefined ? {} : { regulatoryVariant: segment.regulatoryVariant }),
    normalizedValue: segment.normalizedValue,
    regulatoryRecordId: segment.regulatoryRecordId,
    checksum: segment.checksum,
    officialIdentifier: segment.officialIdentifier,
    sourceReference: segment.sourceReference,
    applicationBasis: segment.applicationBasis,
    segmentStart: segment.segmentStart,
    segmentEnd: segment.segmentEnd,
    ...(segment.sourceSha256 === undefined ? {} : { sourceSha256: segment.sourceSha256 }),
    ...(segment.publicationDate === undefined ? {} : { publicationDate: segment.publicationDate }),
  };
}

function energyComponent(
  segment: RegulatoryTimelineSegment,
  quantity: Rational,
  componentId: string,
  label: string,
  formulaId: string,
): CalculationComponent {
  const value = multiply(fromNumber(segment.normalizedValue), quantity);
  return {
    componentId,
    category: "REGULATED_ENERGY",
    label,
    sign: "CHARGE",
    amount: money(roundCents(value)),
    formulaId,
    formulaInputs: {
      componentCode: segment.componentCode,
      rateEurPerKwh: segment.normalizedValue,
      quantityKwh: toDecimal(quantity, 6),
      customerScope: segment.customerScope,
      ...(segment.regulatoryVariant === undefined ? {} : { regulatoryVariant: segment.regulatoryVariant }),
      regulatoryRecordId: segment.regulatoryRecordId,
      regulatoryChecksum: segment.checksum,
      applicationBasis: segment.applicationBasis,
      segmentStart: segment.segmentStart,
      segmentEnd: segment.segmentEnd,
    },
  };
}

function powerComponent(segment: RegulatoryTimelineSegment, context: ElectricitySupplyContext, componentId: string, monthsApplied: number, bta6: boolean, network = false, named?: { readonly label: string; readonly formulaId: string }, monthly?: readonly Bta6MonthPower[]): CalculationComponent {
  if (!Number.isSafeInteger(monthsApplied) || monthsApplied < 1) return fail("REGULATORY_PRORATION_UNSUPPORTED");
  // Tony (27/11/2026, attività 06), TIT art. 25.4: a BTA6 power quota is one twelfth of the annual rate on the power of each
  // month (ingestion/bta6-power-basis.ts), summed over the months of the tariff segment; other supplies keep the committed power.
  if (bta6 && (!monthly || monthly.length !== monthsApplied || monthly.some((item) => !Number.isFinite(item.kw) || item.kw <= 0))) return fail("REGULATORY_TRUST_CONTEXT_INVALID");
  if (!bta6 && (!Number.isFinite(context.contractedPowerKw) || context.contractedPowerKw <= 0)) return fail("REGULATORY_TRUST_CONTEXT_INVALID");
  const kwMonths = bta6 ? monthly!.reduce((total, item) => add(total, fromNumber(item.kw)), fromNumber(0)) : multiply(fromNumber(context.contractedPowerKw), fromNumber(monthsApplied));
  const kinds = bta6 ? [...new Set(monthly!.map((item) => item.origin))] : [];
  const kws = bta6 ? [...new Set(monthly!.map((item) => item.kw))] : [];
  const arim = bta6 && segment.componentCode === "ARIM";
  const asos = bta6 && segment.componentCode === "ASOS";
  const value = multiply(multiply(fromNumber(segment.normalizedValue), kwMonths), divide(fromNumber(1), fromNumber(12)));
  return {
    componentId,
    category: "REGULATED_POWER",
    label: named ? named.label : asos ? "BTA6 ASOS quota potenza regolata" : arim ? "BTA6 ARIM quota potenza regolata" : bta6 ? "BTA6 quota potenza regolata" : network ? "Rete quota potenza regolata" : "UC6 potenza regolata",
    sign: "CHARGE",
    amount: money(roundCents(value)),
    formulaId: named ? named.formulaId : asos ? "REGULATED_BTA6_ASOS_POWER_RATE_TIMES_REGULATORY_KW_TIME" : arim ? "REGULATED_BTA6_ARIM_POWER_RATE_TIMES_REGULATORY_KW_TIME" : bta6 ? "REGULATED_BTA6_NETWORK_POWER_RATE_TIMES_ENGAGED_KW_TIME" : network ? "REGULATED_NETWORK_POWER_RATE_TIMES_KW_TIME" : "REGULATED_UC6_POWER_RATE_TIMES_KW_TIME",
    formulaInputs: {
      componentCode: segment.componentCode,
      rateEurPerKwYear: segment.normalizedValue,
      ...(bta6 ? { powerBasisKind: kinds.length === 1 ? kinds[0] : "PER_MONTH", ...(kws.length === 1 ? { powerBasisKw: kws[0] } : {}), powerBasisByMonth: monthly!.map((item) => `${item.month}=${item.kw} kW ${item.origin}`).join("; "), kwMonths: toDecimal(kwMonths, 6) } : { contractedPowerKw: context.contractedPowerKw }),
      monthsApplied,
      annualDivisor: 12,
      customerScope: segment.customerScope,
      ...(segment.regulatoryVariant === undefined ? {} : { regulatoryVariant: segment.regulatoryVariant }),
      regulatoryRecordId: segment.regulatoryRecordId,
      regulatoryChecksum: segment.checksum,
      segmentStart: segment.segmentStart,
      segmentEnd: segment.segmentEnd,
    },
  };
}

function fixedComponent(segment: RegulatoryTimelineSegment, componentId: string, monthsApplied: number, label?: string, formulaId?: string): CalculationComponent {
  if (!Number.isSafeInteger(monthsApplied) || monthsApplied < 1) return fail("REGULATORY_PRORATION_UNSUPPORTED");
  const value = multiply(fromNumber(segment.normalizedValue), divide(fromNumber(monthsApplied), fromNumber(12)));
  return {
    componentId,
    category: "REGULATED_FIXED",
    label: label ?? (segment.componentCode === "ASOS" ? "BTA6 ASOS quota fissa regolata" : "Rete quota fissa regolata"),
    sign: "CHARGE",
    amount: money(roundCents(value)),
    formulaId: formulaId ?? (segment.componentCode === "ASOS" ? "REGULATED_BTA6_ASOS_FIXED_RATE_TIMES_TIME" : "REGULATED_NETWORK_FIXED_RATE_TIMES_TIME"),
    formulaInputs: {
      componentCode: segment.componentCode,
      rateEurPerPodYear: segment.normalizedValue,
      monthsApplied,
      annualDivisor: 12,
      customerScope: segment.customerScope,
      ...(segment.regulatoryVariant === undefined ? {} : { regulatoryVariant: segment.regulatoryVariant }),
      regulatoryRecordId: segment.regulatoryRecordId,
      regulatoryChecksum: segment.checksum,
      segmentStart: segment.segmentStart,
      segmentEnd: segment.segmentEnd,
    },
  };
}

function timelineFor(
  request: ElectricitySimulationRequest,
  context: ElectricitySupplyContext,
  bridge: Pick<ProductionRegulatoryPersistenceBridge, "list">,
  componentCode: "UC3" | "UC6" | "ARIM" | "ASOS" | "DISPATCHING_TOTAL" | "NETWORK_FIXED" | "NETWORK_POWER" | "NETWORK_ENERGY" | "METERING_FIXED" | "TRANSMISSION_ENERGY",
  normalizedUnit: "EUR/KWH" | "EUR/KW/YEAR" | "EUR/POD/YEAR",
  regulatoryVariant?: RegulatoryVariant,
  customerScope: RegulatoryCustomerScope = context.regulatoryCustomerScope,
): Promise<RegulatoryTimeline> {
  assertCalculatedRegulatoryDomain({ componentCode, customerScope, normalizedUnit, ...(regulatoryVariant === undefined ? {} : { regulatoryVariant }) });
  // Name the component whose official values are missing, so the quote can say which ARERA table to load.
  return resolveRegulatoryTimeline(bridge, {
    tenantId: request.tenantId,
    componentCode,
    customerScope,
    normalizedUnit,
    ...(regulatoryVariant === undefined ? {} : { regulatoryVariant }),
    periodStart: request.supplyPeriod.periodStart,
    periodEnd: request.supplyPeriod.periodEnd,
    verifiedApplicability: true,
  }).catch((error: unknown) => {
    if (error instanceof Error && error.message.startsWith("REGULATORY_TIMELINE_")) error.message = `${error.message.split(":")[0]}:${componentCode}`;
    throw error;
  });
}

function assertDomesticEqualRateSegment(segment: RegulatoryTimelineSegment): void {
  if (segment.customerScope === "DOMESTIC_RESIDENT_BT" && (segment.componentCode === "ASOS" || segment.componentCode === "ARIM") && !segment.applicationBasis.includes(DOMESTIC_EQUAL_RATE_APPLICATION_BASIS)) {
    fail("DOMESTIC_TIER_RATE_DIVERGENCE_UNSUPPORTED");
  }
}

export async function calculateRegulatedEeSubset(
  request: ElectricitySimulationRequest,
  execution: RegulatedEeExecutionContext,
): Promise<RegulatedEeCalculation> {
  if (request.taxTreatment !== "EXCLUDED") return fail("REGULATORY_TAX_TREATMENT_UNSUPPORTED");
  if (execution.trustedElectricityContext.vector !== "EE" || !Number.isFinite(execution.trustedElectricityContext.contractedPowerKw) || execution.trustedElectricityContext.contractedPowerKw <= 0) return fail("REGULATORY_TRUST_CONTEXT_INVALID");

  const { trustedElectricityContext: context, regulatoryBridge: bridge } = execution;
  if (context.regulatoryCustomerScope === "NON_DOMESTIC_BT_BTA6") {
    // Tony (27/11/2026, 17:36, attività 06): the power of each month of the period, decided by one rule shared with the reading
    // checks (ingestion/bta6-power-basis.ts). Before, one value was applied to every month (a printed maximum, or the committed
    // power with a limiter presumed) and a dead variable said otherwise (registro §7.5, E1). A period with a month the bill does
    // not document keeps every other charge and leaves the power quota NON DETERMINABILE; above 30 kW too, never a stop.
    const evidence = context.bta6PowerEvidence;
    if (!evidence) return fail("REGULATORY_TRUST_CONTEXT_INVALID");
    const powerBasis = bta6PowerBasis(evidence, monthsInSimulationPeriod(request.supplyPeriod));
    const powerMissing = powerBasis.blocked?.reason ?? powerBasis.undetermined[0]?.reason ?? null;
    const monthPower = new Map(powerBasis.months.map((item) => [item.month, item] as const));
    const monthsOf = (segment: RegulatoryTimelineSegment) => monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) });
    const powerOf = (segment: RegulatoryTimelineSegment) => monthsOf(segment).map((month) => monthPower.get(month) ?? fail("REGULATORY_TRUST_CONTEXT_INVALID"));
    const networkFixed = await timelineFor(request, context, bridge, "NETWORK_FIXED", "EUR/POD/YEAR");
    const networkPower = await timelineFor(request, context, bridge, "NETWORK_POWER", "EUR/KW/YEAR");
    const networkEnergy = await timelineFor(request, context, bridge, "NETWORK_ENERGY", "EUR/KWH");
    const meteringFixed = await timelineFor(request, context, bridge, "METERING_FIXED", "EUR/POD/YEAR");
    const transmissionEnergy = await timelineFor(request, context, bridge, "TRANSMISSION_ENERGY", "EUR/KWH");
    const uc3 = await timelineFor(request, context, bridge, "UC3", "EUR/KWH");
    const uc6Energy = await timelineFor(request, context, bridge, "UC6", "EUR/KWH");
    const uc6Fixed = await timelineFor(request, context, bridge, "UC6", "EUR/POD/YEAR");
    const arimFixed = await timelineFor(request, context, bridge, "ARIM", "EUR/POD/YEAR");
    const arimPower = await timelineFor(request, context, bridge, "ARIM", "EUR/KW/YEAR");
    const arimEnergy = await timelineFor(request, context, bridge, "ARIM", "EUR/KWH");
    // Tony (30/10, Duferco FLEX BUSINESS BTA6: "secondo me stiamo commettendo errori di applicazione delle tabelle"): oneri
    // 7,78 € against 46,55 € on the bill because ASOS was left out when the bill names no class. As for BT up to 16,5 kW, a
    // bill silent on the class is a customer without agevolazione: classe 0.
    const asosVariant: RegulatoryVariant | undefined = context.asosClassTemporalStatus === "VALID" && context.asosClass !== "UNKNOWN" ? context.asosClass : "ASOS_CLASS_0";
    const asosFixed = asosVariant === undefined ? null : await timelineFor(request, context, bridge, "ASOS", "EUR/POD/YEAR", asosVariant);
    const asosPower = asosVariant === undefined ? null : await timelineFor(request, context, bridge, "ASOS", "EUR/KW/YEAR", asosVariant);
    const asosEnergy = asosVariant === undefined ? null : await timelineFor(request, context, bridge, "ASOS", "EUR/KWH", asosVariant);
    [networkFixed, networkPower, networkEnergy, meteringFixed, transmissionEnergy, uc3, uc6Energy, uc6Fixed, arimFixed, arimPower, arimEnergy, asosFixed, asosPower, asosEnergy].filter((timeline): timeline is RegulatoryTimeline => timeline !== null).forEach(assertMonthAligned);
    const components: CalculationComponent[] = [];
    networkFixed.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(fixedComponent(segment, `regulated:bta6-network-fixed:${segment.regulatoryRecordId}`, monthsApplied, "BTA6 quota fissa distribuzione regolata", "REGULATED_BTA6_NETWORK_FIXED_RATE_TIMES_TIME")); });
    networkPower.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; if (powerMissing === null) components.push(powerComponent(segment, context, `regulated:bta6-network-power:${segment.regulatoryRecordId}`, monthsApplied, true, false, undefined, powerOf(segment))); });
    for (const [timeline, componentId, label, formulaId] of [[networkEnergy, "regulated:bta6-network-energy", "BTA6 energia distribuzione regolata", "REGULATED_BTA6_NETWORK_ENERGY_RATE_TIMES_KWH"], [transmissionEnergy, "regulated:bta6-transmission-energy", "BTA6 energia trasmissione regolata", "REGULATED_TRANSMISSION_RATE_TIMES_KWH"]] as const) timeline.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, timeline.segments.length), `${componentId}:${segment.regulatoryRecordId}`, label, formulaId)));
    meteringFixed.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(fixedComponent(segment, `regulated:bta6-metering-fixed:${segment.regulatoryRecordId}`, monthsApplied, "BTA6 quota misura regolata", "REGULATED_BTA6_METERING_FIXED_RATE_TIMES_TIME")); });
    for (const [timeline, componentId, label, formulaId] of [[uc3, "regulated:bta6-uc3", "BTA6 UC3 energia regolata", "REGULATED_UC3_RATE_TIMES_KWH"], [uc6Energy, "regulated:bta6-uc6-energy", "BTA6 UC6 energia regolata", "REGULATED_UC6_ENERGY_RATE_TIMES_KWH"]] as const) timeline.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, timeline.segments.length), `${componentId}:${segment.regulatoryRecordId}`, label, formulaId)));
    uc6Fixed.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(fixedComponent(segment, `regulated:bta6-uc6-fixed:${segment.regulatoryRecordId}`, monthsApplied, "BTA6 UC6 quota fissa regolata", "REGULATED_BTA6_UC6_FIXED_RATE_TIMES_TIME")); });
    arimFixed.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(fixedComponent(segment, `regulated:bta6-arim-fixed:${segment.regulatoryRecordId}`, monthsApplied, "BTA6 ARIM quota fissa regolata", "REGULATED_BTA6_ARIM_FIXED_RATE_TIMES_TIME")); });
    arimPower.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; if (powerMissing === null) components.push(powerComponent(segment, context, `regulated:bta6-arim-power:${segment.regulatoryRecordId}`, monthsApplied, true, false, undefined, powerOf(segment))); });
    arimEnergy.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, arimEnergy.segments.length), `regulated:bta6-arim-energy:${segment.regulatoryRecordId}`, "BTA6 ARIM quota energia regolata", "REGULATED_BTA6_ARIM_ENERGY_RATE_TIMES_KWH")));
    asosFixed?.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(fixedComponent(segment, `regulated:bta6-asos-fixed:${segment.regulatoryRecordId}`, monthsApplied)); });
    asosPower?.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; if (powerMissing === null) components.push(powerComponent(segment, context, `regulated:bta6-asos-power:${segment.regulatoryRecordId}`, monthsApplied, true, false, undefined, powerOf(segment))); });
    asosEnergy?.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, asosEnergy.segments.length), `regulated:bta6-asos-energy:${segment.regulatoryRecordId}`, "BTA6 ASOS quota energia regolata", "REGULATED_BTA6_ASOS_ENERGY_RATE_TIMES_KWH")));
    const timelines = [networkFixed, networkPower, networkEnergy, meteringFixed, transmissionEnergy, uc3, uc6Energy, uc6Fixed, arimFixed, arimPower, arimEnergy, asosFixed, asosPower, asosEnergy].filter((timeline): timeline is RegulatoryTimeline => timeline !== null);
    const included = (asosVariant === undefined ? [...BTA6_REGULATED_COMPONENTS_INCLUDED].filter((component) => !component.startsWith("ASOS_")) as typeof BTA6_REGULATED_COMPONENTS_INCLUDED[number][] : [...BTA6_REGULATED_COMPONENTS_INCLUDED]).filter((component) => powerMissing === null || !component.endsWith("_POWER"));
    return { components, references: timelines.flatMap((timeline) => timeline.segments.map(referenceOf)), includedComponents: included, partialWarning: asosVariant === undefined ? BTA6_ASOS_EXCLUDED_CLASS_UNKNOWN : BTA6_REGULATED_SUBSET_PARTIAL_WARNING, bta6PowerBasis: powerBasis, ...(powerMissing === null ? {} : { bta6PowerQuotaMissing: powerMissing }) };
  }

  // Tony (30/10, AZIENDA PROTETTA 3 kW): "credo ci siano errori ancora", rete and oneri "non verificato su ARERA". BT other
  // uses up to 16,5 kW are priced on the ARERA tables of their class (BTA1-BTA5), the quota potenza on the committed power.
  if (context.regulatoryCustomerScope === "NON_DOMESTIC_BT" && context.regulatoryTariffClass !== undefined) {
    const scope = "NON_DOMESTIC_BT_BTA1_5" as const;
    const tariffClass = context.regulatoryTariffClass;
    const oneriClass = context.regulatoryOneriTariffClass ?? tariffClass;
    const of = (componentCode: Parameters<typeof timelineFor>[3], normalizedUnit: Parameters<typeof timelineFor>[4], variant?: RegulatoryVariant) => timelineFor(request, context, bridge, componentCode, normalizedUnit, variant, scope);
    const networkFixed = await of("NETWORK_FIXED", "EUR/POD/YEAR", tariffClass);
    const networkPower = await of("NETWORK_POWER", "EUR/KW/YEAR", tariffClass);
    const networkEnergy = await of("NETWORK_ENERGY", "EUR/KWH", tariffClass);
    const meteringFixed = await of("METERING_FIXED", "EUR/POD/YEAR");
    const transmissionEnergy = await of("TRANSMISSION_ENERGY", "EUR/KWH");
    const uc3 = await of("UC3", "EUR/KWH", oneriClass);
    const uc6Energy = await of("UC6", "EUR/KWH", oneriClass);
    const uc6Fixed = await of("UC6", "EUR/POD/YEAR", oneriClass);
    const uc6Power = await of("UC6", "EUR/KW/YEAR", oneriClass);
    const arimFixed = await of("ARIM", "EUR/POD/YEAR", oneriClass);
    const arimPower = await of("ARIM", "EUR/KW/YEAR", oneriClass);
    const arimEnergy = await of("ARIM", "EUR/KWH", oneriClass);
    // A bill silent on the ASOS class is a customer without agevolazione: classe 0 (Tony 30/10).
    // Tony (30/10, "ancora errori"): UC, ARIM and ASOS rows are split by BTA class too, so the ASOS variant pairs both.
    const asosClass = (context.asosClassTemporalStatus === "VALID" && context.asosClass !== "UNKNOWN" ? context.asosClass : "ASOS_CLASS_0") as "ASOS_CLASS_0" | "ASOS_CLASS_1" | "ASOS_CLASS_2" | "ASOS_CLASS_3";
    const asosVariant: RegulatoryVariant = `${asosClass}_${oneriClass}`;
    const asosFixed = await of("ASOS", "EUR/POD/YEAR", asosVariant);
    const asosPower = await of("ASOS", "EUR/KW/YEAR", asosVariant);
    const asosEnergy = await of("ASOS", "EUR/KWH", asosVariant);
    const timelines = [networkFixed, networkPower, networkEnergy, meteringFixed, transmissionEnergy, uc3, uc6Energy, uc6Fixed, uc6Power, arimFixed, arimPower, arimEnergy, asosFixed, asosPower, asosEnergy];
    timelines.forEach(assertMonthAligned);
    const monthsOf = (segment: RegulatoryTimelineSegment) => monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length;
    const components: CalculationComponent[] = [];
    for (const [timeline, componentId, label, formulaId] of [
      [networkFixed, "regulated:bta1-5-network-fixed", `${tariffClass} quota fissa distribuzione regolata`, "REGULATED_BTA1_5_NETWORK_FIXED_RATE_TIMES_TIME"],
      [meteringFixed, "regulated:bta1-5-metering-fixed", `${tariffClass} quota misura regolata`, "REGULATED_BTA1_5_METERING_FIXED_RATE_TIMES_TIME"],
      [uc6Fixed, "regulated:bta1-5-uc6-fixed", `${tariffClass} UC6 quota fissa regolata`, "REGULATED_BTA1_5_UC6_FIXED_RATE_TIMES_TIME"],
      [arimFixed, "regulated:bta1-5-arim-fixed", `${tariffClass} ARIM quota fissa regolata`, "REGULATED_BTA1_5_ARIM_FIXED_RATE_TIMES_TIME"],
      [asosFixed, "regulated:bta1-5-asos-fixed", `${tariffClass} ASOS quota fissa regolata`, "REGULATED_BTA1_5_ASOS_FIXED_RATE_TIMES_TIME"],
    ] as const) timeline.segments.forEach((segment) => components.push(fixedComponent(segment, `${componentId}:${segment.regulatoryRecordId}`, monthsOf(segment), label, formulaId)));
    for (const [timeline, componentId, label, formulaId] of [
      [networkPower, "regulated:bta1-5-network-power", `${tariffClass} quota potenza distribuzione regolata`, "REGULATED_BTA1_5_NETWORK_POWER_RATE_TIMES_COMMITTED_KW_TIME"],
      [uc6Power, "regulated:bta1-5-uc6-power", `${tariffClass} UC6 quota potenza regolata`, "REGULATED_BTA1_5_UC6_POWER_RATE_TIMES_COMMITTED_KW_TIME"],
      [arimPower, "regulated:bta1-5-arim-power", `${tariffClass} ARIM quota potenza regolata`, "REGULATED_BTA1_5_ARIM_POWER_RATE_TIMES_COMMITTED_KW_TIME"],
      [asosPower, "regulated:bta1-5-asos-power", `${tariffClass} ASOS quota potenza regolata`, "REGULATED_BTA1_5_ASOS_POWER_RATE_TIMES_COMMITTED_KW_TIME"],
    ] as const) timeline.segments.forEach((segment) => components.push(powerComponent(segment, context, `${componentId}:${segment.regulatoryRecordId}`, monthsOf(segment), false, true, { label, formulaId })));
    for (const [timeline, componentId, label, formulaId] of [
      [networkEnergy, "regulated:bta1-5-network-energy", `${tariffClass} energia distribuzione regolata`, "REGULATED_BTA1_5_NETWORK_ENERGY_RATE_TIMES_KWH"],
      [transmissionEnergy, "regulated:bta1-5-transmission-energy", `${tariffClass} energia trasmissione regolata`, "REGULATED_TRANSMISSION_RATE_TIMES_KWH"],
      [uc3, "regulated:bta1-5-uc3", `${tariffClass} UC3 energia regolata`, "REGULATED_UC3_RATE_TIMES_KWH"],
      [uc6Energy, "regulated:bta1-5-uc6-energy", `${tariffClass} UC6 energia regolata`, "REGULATED_UC6_ENERGY_RATE_TIMES_KWH"],
      [arimEnergy, "regulated:bta1-5-arim-energy", `${tariffClass} ARIM quota energia regolata`, "REGULATED_BTA1_5_ARIM_ENERGY_RATE_TIMES_KWH"],
      [asosEnergy, "regulated:bta1-5-asos-energy", `${tariffClass} ASOS quota energia regolata`, "REGULATED_BTA1_5_ASOS_ENERGY_RATE_TIMES_KWH"],
    ] as const) timeline.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, timeline.segments.length), `${componentId}:${segment.regulatoryRecordId}`, label, formulaId)));
    return { components, references: timelines.flatMap((timeline) => timeline.segments.map(referenceOf)), includedComponents: [...BTA6_REGULATED_COMPONENTS_INCLUDED, "UC6_POWER"], partialWarning: BTA1_5_REGULATED_SUBSET_PARTIAL_WARNING };
  }

  if (context.regulatoryCustomerScope === "DOMESTIC_RESIDENT_BT" || context.regulatoryCustomerScope === "DOMESTIC_NON_RESIDENT_BT") {
    // Tony (29/10, BE FAMILY FAST 26): non-resident households are priced on the same ARERA tables, with the oneri quota
    // fissa ASOS/ARIM of their own row; their CDISPD is charged with the offer's pass-throughs (TIV comma 48.9).
    const nonResident = context.regulatoryCustomerScope === "DOMESTIC_NON_RESIDENT_BT";
    // Tony (28/10, bolletta Minniti): "voci non verificate su ARERA non deve esistere". CDISPD is published month by month
    // (TIV comma 48.9) while transport and system charges are fixed for the year: a month of CDISPD not yet in the archive
    // leaves only dispatching out, never transport and oneri.
    const cdispd = nonResident ? null : await timelineFor(request, context, bridge, "DISPATCHING_TOTAL", "EUR/KWH").catch((error: unknown) => {
      if (error instanceof Error && /^REGULATORY_TIMELINE_(?:GAP|UNVERIFIED)/.test(error.message)) return null;
      throw error;
    });
    const uc3 = await timelineFor(request, context, bridge, "UC3", "EUR/KWH");
    const uc6Energy = await timelineFor(request, context, bridge, "UC6", "EUR/KWH");
    const uc6Power = await timelineFor(request, context, bridge, "UC6", "EUR/KW/YEAR");
    const networkFixed = await timelineFor(request, context, bridge, "NETWORK_FIXED", "EUR/POD/YEAR");
    const networkPower = await timelineFor(request, context, bridge, "NETWORK_POWER", "EUR/KW/YEAR");
    const transmissionEnergy = await timelineFor(request, context, bridge, "TRANSMISSION_ENERGY", "EUR/KWH");
    const asosEnergy = await timelineFor(request, context, bridge, "ASOS", "EUR/KWH");
    const arimEnergy = await timelineFor(request, context, bridge, "ARIM", "EUR/KWH");
    const asosFixed = nonResident ? await timelineFor(request, context, bridge, "ASOS", "EUR/POD/YEAR") : null;
    const arimFixed = nonResident ? await timelineFor(request, context, bridge, "ARIM", "EUR/POD/YEAR") : null;
    const timelines = [cdispd, uc3, uc6Energy, uc6Power, networkFixed, networkPower, transmissionEnergy, asosEnergy, arimEnergy, asosFixed, arimFixed].filter((timeline): timeline is RegulatoryTimeline => timeline !== null);
    timelines.forEach(assertMonthAligned);
    asosEnergy.segments.forEach(assertDomesticEqualRateSegment);
    arimEnergy.segments.forEach(assertDomesticEqualRateSegment);
    const components: CalculationComponent[] = [];
    for (const [timeline, componentId, label, formulaId] of [
      ...(cdispd === null ? [] : [[cdispd, "regulated:domestic-cdispd", "Dispacciamento e mercato della capacità (CDISPD)", "REGULATED_DOMESTIC_CDISPD_RATE_TIMES_KWH"] as const]),
      [uc3, "regulated:domestic-uc3", "UC3 energia regolata", "REGULATED_UC3_RATE_TIMES_KWH"],
      [uc6Energy, "regulated:domestic-uc6-energy", "UC6 energia regolata", "REGULATED_UC6_ENERGY_RATE_TIMES_KWH"],
      [asosEnergy, "regulated:domestic-asos-energy", `ASOS energia domestica ${nonResident ? "non residente" : "residente"} regolata`, "REGULATED_DOMESTIC_ASOS_ENERGY_RATE_TIMES_KWH"],
      [arimEnergy, "regulated:domestic-arim-energy", `ARIM energia domestica ${nonResident ? "non residente" : "residente"} regolata`, "REGULATED_DOMESTIC_ARIM_ENERGY_RATE_TIMES_KWH"],
    ] as const) timeline.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, timeline.segments.length), `${componentId}:${segment.regulatoryRecordId}`, label, formulaId)));
    uc6Power.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(powerComponent(segment, context, `regulated:domestic-uc6-power:${segment.regulatoryRecordId}`, monthsApplied, false)); });
    networkFixed.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(fixedComponent(segment, `regulated:domestic-network-fixed:${segment.regulatoryRecordId}`, monthsApplied)); });
    networkPower.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(powerComponent(segment, context, `regulated:domestic-network-power:${segment.regulatoryRecordId}`, monthsApplied, false, true)); });
    transmissionEnergy.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, transmissionEnergy.segments.length), `regulated:domestic-transmission-energy:${segment.regulatoryRecordId}`, "Trasmissione energia regolata", "REGULATED_TRANSMISSION_RATE_TIMES_KWH")));
    for (const [timeline, componentId, label, formulaId] of [[asosFixed, "regulated:domestic-asos-fixed", "ASOS quota fissa domestica non residente regolata", "REGULATED_DOMESTIC_ASOS_FIXED_RATE_TIMES_TIME"], [arimFixed, "regulated:domestic-arim-fixed", "ARIM quota fissa domestica non residente regolata", "REGULATED_DOMESTIC_ARIM_FIXED_RATE_TIMES_TIME"]] as const) timeline?.segments.forEach((segment) => { const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length; components.push(fixedComponent(segment, `${componentId}:${segment.regulatoryRecordId}`, monthsApplied, label, formulaId)); });
    if (nonResident) return { components, references: timelines.flatMap((timeline) => timeline.segments.map(referenceOf)), includedComponents: [...REGULATED_COMPONENTS_INCLUDED.filter((component) => component !== "DISPATCHING_TOTAL_ENERGY"), "ASOS_ENERGY", "ARIM_ENERGY", "ASOS_FIXED", "ARIM_FIXED"], partialWarning: DOMESTIC_NON_RESIDENT_REGULATED_SUBSET_PARTIAL_WARNING };
    const included = [...REGULATED_COMPONENTS_INCLUDED, "ASOS_ENERGY", "ARIM_ENERGY"] as RegulatedComponentIncluded[];
    return { components, references: timelines.flatMap((timeline) => timeline.segments.map(referenceOf)), includedComponents: cdispd === null ? included.filter((component) => component !== "DISPATCHING_TOTAL_ENERGY") : included, partialWarning: DOMESTIC_RESIDENT_REGULATED_SUBSET_PARTIAL_WARNING, ...(cdispd === null ? { dispatchingMissing: true } : {}) };
  }

  const uc3 = await timelineFor(request, context, bridge, "UC3", "EUR/KWH");
  const uc6Energy = await timelineFor(request, context, bridge, "UC6", "EUR/KWH");
  const uc6Power = await timelineFor(request, context, bridge, "UC6", "EUR/KW/YEAR");
  const networkFixed = await timelineFor(request, context, bridge, "NETWORK_FIXED", "EUR/POD/YEAR");
  const networkPower = await timelineFor(request, context, bridge, "NETWORK_POWER", "EUR/KW/YEAR");
  const transmissionEnergy = await timelineFor(request, context, bridge, "TRANSMISSION_ENERGY", "EUR/KWH");
  [uc3, uc6Energy, uc6Power, networkFixed, networkPower, transmissionEnergy].forEach(assertMonthAligned);

  const components: CalculationComponent[] = [];
  for (const [timeline, componentId, label, formulaId] of [
    [uc3, "regulated:uc3", "UC3 energia regolata", "REGULATED_UC3_RATE_TIMES_KWH"],
    [uc6Energy, "regulated:uc6-energy", "UC6 energia regolata", "REGULATED_UC6_ENERGY_RATE_TIMES_KWH"],
  ] as const) {
    timeline.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, timeline.segments.length), `${componentId}:${segment.regulatoryRecordId}`, label, formulaId)));
  }
  uc6Power.segments.forEach((segment) => {
    const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length;
    components.push(powerComponent(segment, context, `regulated:uc6-power:${segment.regulatoryRecordId}`, monthsApplied, false));
  });
  networkFixed.segments.forEach((segment) => {
    const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length;
    components.push(fixedComponent(segment, `regulated:network-fixed:${segment.regulatoryRecordId}`, monthsApplied));
  });
  networkPower.segments.forEach((segment) => {
    const monthsApplied = monthsInSimulationPeriod({ periodStart: segment.segmentStart.slice(0, 10), periodEnd: segment.segmentEnd.slice(0, 10) }).length;
    components.push(powerComponent(segment, context, `regulated:network-power:${segment.regulatoryRecordId}`, monthsApplied, false, true));
  });
  transmissionEnergy.segments.forEach((segment) => components.push(energyComponent(segment, quantityForSegment(request, segment, transmissionEnergy.segments.length), `regulated:transmission-energy:${segment.regulatoryRecordId}`, "Trasmissione energia regolata", "REGULATED_TRANSMISSION_RATE_TIMES_KWH")));

  return { components, references: [uc3, uc6Energy, uc6Power, networkFixed, networkPower, transmissionEnergy].flatMap((timeline) => timeline.segments.map(referenceOf)), includedComponents: [...REGULATED_COMPONENTS_INCLUDED], partialWarning: REGULATED_SUBSET_PARTIAL_WARNING };
}
