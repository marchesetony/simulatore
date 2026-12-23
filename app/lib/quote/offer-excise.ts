// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { electricityTaxes, type ExciseLine } from "../calculation/electricity-taxes.ts";

/** The offer's excise on electricity, computed from the law on the simulated supply (D.Lgs. 504/1995 art. 52, Allegato I), or
 *  why it cannot be. Tony 15/11/2026 («Accise calcolate autonomamente, mai dalla fattura») and collaudo economico 23/12/2026
 *  (D8): the offer column never copies the excise printed on the competitor's bill. */
export type OfferExcise =
  | { readonly status: "DETERMINED"; readonly amount: number; readonly lines: readonly ExciseLine[]; readonly source: string }
  | { readonly status: "NOT_DETERMINABLE"; readonly reason: string };

export interface OfferExciseInput {
  readonly vector: "EE" | "GAS";
  readonly domestic: boolean;
  readonly resident?: boolean | null;
  readonly committedPowerKw?: number | null;
  /** Start inclusive, end exclusive, as the calculation's supply period. */
  readonly supplyPeriod: { readonly periodStart: string; readonly periodEnd: string } | null | undefined;
  readonly bands: { readonly f1?: number | null; readonly f2?: number | null; readonly f3?: number | null } | null | undefined;
  readonly monthlyProfile?: readonly { readonly month?: string; readonly f1: number; readonly f2: number; readonly f3: number }[] | null;
}

export function offerExcise(input: OfferExciseInput): OfferExcise | null {
  // Gas excise and the regional surcharge are not computed by the engine: the gas receipt already lists them as missing.
  if (input.vector !== "EE") return null;
  const bands = input.bands;
  if (!input.supplyPeriod || !bands || ![bands.f1, bands.f2, bands.f3].every((value) => typeof value === "number" && Number.isFinite(value))) return { status: "NOT_DETERMINABLE", reason: "consumo del periodo non disponibile" };
  const months = [...(input.monthlyProfile ?? [])].sort((a, b) => (a.month ?? "").localeCompare(b.month ?? ""));
  // The excise does not depend on the VAT base: a zero base only keeps the VAT reasons out of the excise outcome.
  const result = electricityTaxes({ domestic: input.domestic, resident: input.resident ?? null, committedPowerKw: input.committedPowerKw ?? null, periodStart: input.supplyPeriod.periodStart, periodEnd: input.supplyPeriod.periodEnd, totalKwh: (bands.f1 as number) + (bands.f2 as number) + (bands.f3 as number), monthlyKwh: months.length ? months.map((month) => month.f1 + month.f2 + month.f3) : null, taxableSupply: 0 });
  const reasons = result.reasons.filter((reason) => !reason.startsWith("IVA:"));
  if (!result.excise || reasons.length) return { status: "NOT_DETERMINABLE", reason: reasons.join("; ") || "accisa non determinabile" };
  return { status: "DETERMINED", amount: result.excise.amount, lines: result.excise.lines, source: result.excise.source };
}
