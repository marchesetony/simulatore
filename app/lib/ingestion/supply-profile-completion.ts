import type { BillSupplyProfile } from "./bill-supply-profile.ts";
import type { StructuredBillExtraction } from "./structured-bill.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { customerTypeOf } from "./customer-type.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { isKwLine, plainKw } from "./bta6-power-basis.ts";

type Evidence = Pick<StructuredBillExtraction, "customerType" | "customerTaxIdentifier" | "extendedFacts" | "economicChargeLines" | "powerKw">;
const found = <T extends string>(rawValue: string, normalizedValue: T) => ({ rawValue, normalizedValue, status: "FOUND" as const });
const missing = (field: { readonly status: string }) => field.status !== "FOUND";

/**
 * Tony (29/10, fattura dettagliata BPower): the detailed bill does not print voltage, supply use, residence or contracted
 * power, yet it is a household bill. What the bill itself proves fills the gaps, so the ARERA tables still apply:
 * - the "Bonus sociale disagio economico" is given only to resident domestic supplies;
 * - a household without an oneri quota fissa is resident (non-residents pay ASOS/ARIM per POD);
 * - the billed power ("Potenza fatturata", quota potenza in kW) is the contracted power;
 * - a household, or a supply up to 30 kW, is in bassa tensione.
 * A value read on the bill is never replaced, except the maximum drawn power below.
 */
export function completeSupplyProfile(profile: BillSupplyProfile, extraction: Evidence): BillSupplyProfile {
  const lines = extraction.economicChargeLines ?? [];
  const texts = [...lines.map((line) => `${line.description} ${line.rawDescription ?? ""}`), ...(extraction.extendedFacts ?? []).filter((fact) => fact.status === "FOUND").map((fact) => fact.value)];
  const bonusSociale = texts.some((text) => /bonus\s+sociale/i.test(text));
  const householdRead = customerTypeOf({ customerType: extraction.customerType, customerTaxIdentifier: extraction.customerTaxIdentifier, extendedFacts: extraction.extendedFacts ?? [] }) === "RESIDENTIAL";
  let next = profile;
  if (missing(next.supplyUseCategory) && (householdRead || bonusSociale)) next = { ...next, supplyUseCategory: found("Domestico (dedotto dalla bolletta)", "DOMESTIC") };
  const domestic = next.supplyUseCategory.status === "FOUND" && next.supplyUseCategory.normalizedValue === "DOMESTIC";
  if (domestic && missing(next.domesticResidenceStatus)) {
    const fixedOneri = lines.some((line) => /oneri|asos|arim/i.test(`${line.description} ${line.rawDescription ?? ""}`) && /pod|mese|fiss/i.test(`${line.unit} ${line.description}`));
    if (bonusSociale || !fixedOneri) next = { ...next, domesticResidenceStatus: found("Residente (dedotto dalla bolletta)", "RESIDENT") };
  }
  const billedPower = extraction.powerKw?.status === "FOUND" && typeof extraction.powerKw.value === "number" && extraction.powerKw.value > 0 ? extraction.powerKw.value : null;
  if (missing(next.powerCommitted) && billedPower !== null) next = { ...next, powerCommitted: found(`${String(billedPower).replace(".", ",")} kW`, `${billedPower} kW`) };
  // Tony (30/10, Duferco FLEX BUSINESS, 22 kW impegnati: "ecco la bolletta leggi bene"): the network and oneri quota potenza
  // is billed on 13,4 kW, the power drawn in the month. A supply billed on less kW than its committed power has no limiter, so
  // by TIT art. 1 its potenza impegnata is the monthly maximum drawn: the kW of the €/kW lines are that measurement, and they
  // win over a "Massima" column that only repeats the contract.
  const committedKw = Number.parseFloat((/\d+(?:[.,]\d+)?/.exec(String(next.powerCommitted.normalizedValue ?? next.powerCommitted.rawValue ?? ""))?.[0] ?? "").replace(",", "."));
  // Tony (26-27/11/2026, P12, attività 06): a kW quantity that is not a plain number («1l,4», «3l5», «13,4 x 2») is never turned
  // into a number (before, the first digits were taken: «1l,4» became 1 kW). Nothing is derived from such lines: the printed
  // maximum stays as read and the basis is marked to review with the original text, so the anomaly is kept. Different kW
  // values (several months) are not one maximum either: the highest is no longer spread over the bill; the power of each
  // month is decided by ingestion/bta6-power-basis.ts from the lines themselves.
  const kwLines = lines.filter((line) => isKwLine(line) && (line.quantity ?? "").trim());
  const ambiguous = kwLines.filter((line) => plainKw(line.quantity) === null).map((line) => line.quantity.trim());
  if (ambiguous.length) {
    next = { ...next, powerBillingBasis: { rawValue: `Quantità in kW non interpretabili: ${ambiguous.map((text) => `«${text}»`).join(", ")}`, normalizedValue: "UNKNOWN", status: "NEEDS_REVIEW" } };
  }
  const billedKw = ambiguous.length ? [] : [...new Set(kwLines.map((line) => plainKw(line.quantity) as number).filter((value) => value > 0))];
  const drawnKw = billedKw.length === 1 ? billedKw[0] : null;
  if (drawnKw !== null && Number.isFinite(committedKw) && drawnKw < committedKw) {
    const text = `${String(drawnKw).replace(".", ",")} kW`;
    next = { ...next, powerMaximumDrawn: found(text, `${drawnKw} kW`), powerBillingBasis: found(`Potenza massima prelevata nel mese (${text} fatturati)`, "MONTHLY_MAX_DRAWN") };
  }
  // Attività 06 (27/11/2026): BT is deduced only when every power read is up to 30 kW; a committed power read above 30 kW
  // (e.g. 400 kW) keeps the voltage to read, whatever the billed power says. Before, the BTA6 power basis stopped such a
  // supply later on; that stop is gone (power quota NON DETERMINABILE instead), so the guard is here.
  if (missing(next.voltageClass) && missing(next.nominalVoltage) && (domestic || (billedPower !== null && billedPower <= 30 && (!Number.isFinite(committedKw) || committedKw <= 30)))) next = { ...next, voltageClass: found("BT (dedotta dalla bolletta)", "LV") };
  return next;
}
