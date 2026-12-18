import type { CteContract, GasCteContract } from "./types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { gasIndexDefinitionFromReading } from "./gas-index.ts";

/**
 * Tony (18/12/2026, motore GAS): every read of an archived gas CTE gives the engine what the CTE itself says, without writing
 * anything (versions are immutable once stored, as for the one-off repair in one-off-repair.ts):
 * - the CTE's definition of the PSV and its PCS (cte/gas-index.ts), so the index is verified and never replaced;
 * - the fixed fee the CTE states per year («168 €/PdR/anno, fatturato in quote mensili pari a 14 €/mese», GAS FAMILY 26) that
 *   the review stored as 168 €/month: it is priced as 168 €/year, i.e. 14 €/month, when the reading says both.
 */
const numeric = (raw: string): number | null => {
  const value = Number.parseFloat(raw.replace(/\s/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", "."));
  return Number.isFinite(value) ? value : null;
};
const close = (left: number, right: number) => Math.abs(left - right) < 0.005;

interface ReadingField { readonly path?: string; readonly fieldKey?: string; readonly periodicity?: string; readonly sourceText?: string; readonly sourceTextComplete?: string; readonly value?: unknown; readonly description?: string }
function fixedFeeFields(reading: unknown): readonly ReadingField[] {
  const item = reading as { readonly fields?: unknown; readonly approvedSnapshot?: { readonly reviewFields?: unknown } } | null;
  const all = [...(Array.isArray(item?.fields) ? item.fields : []), ...(Array.isArray(item?.approvedSnapshot?.reviewFields) ? item.approvedSnapshot.reviewFields : [])] as ReadingField[];
  return all.filter((field) => (field.path ?? field.fieldKey) === "commercialTerms.fixedFees");
}

/** Whether the reading states this amount per year and its twelfth per month (the same fee, billed monthly). */
export function statedPerYear(amount: number, reading: unknown): boolean {
  return fixedFeeFields(reading).some((field) => {
    const text = [field.sourceTextComplete, field.sourceText, typeof field.value === "string" ? field.value : "", field.description].filter((value): value is string => typeof value === "string").join(" ");
    const yearly = [...text.matchAll(/(\d[\d.\s]*(?:,\d+)?)\s*(?:€|eur(?:o)?)\s*(?:\/\s*(?:pdr|pod|punto[^/]{0,20})\s*)?\/\s*anno/gi)].some((match) => { const value = numeric(match[1]); return value !== null && close(value, amount); });
    const monthly = [...text.matchAll(/(\d[\d.\s]*(?:,\d+)?)\s*(?:€|eur(?:o)?)\s*\/\s*mese/gi)].some((match) => { const value = numeric(match[1]); return value !== null && close(value, amount / 12); });
    return yearly && monthly;
  });
}

export function withGasReading(contract: CteContract, reading: unknown): CteContract {
  if (contract.vector !== "GAS" || !reading) return contract;
  let next: GasCteContract = contract;
  if (next.pricing.mode === "INDEXED" && !next.pricing.indexDefinition) {
    const definition = gasIndexDefinitionFromReading(reading);
    if (definition) next = { ...next, pricing: { ...next.pricing, indexDefinition: definition } };
  }
  const fixedFees = next.commercialTerms.fixedFees.map((fee) => fee.unit === "EUR_PER_MONTH" && statedPerYear(fee.amount, reading) ? { ...fee, unit: "EUR_PER_YEAR" as const } : fee);
  if (fixedFees.some((fee, index) => fee !== next.commercialTerms.fixedFees[index])) next = { ...next, commercialTerms: { ...next.commercialTerms, fixedFees } };
  return next;
}

/** Whether a gas contract still lacks what its reading can give. */
export function gasNeedsReading(contract: CteContract): boolean {
  return contract.vector === "GAS" && ((contract.pricing.mode === "INDEXED" && !contract.pricing.indexDefinition) || contract.commercialTerms.fixedFees.some((fee) => fee.unit === "EUR_PER_MONTH"));
}
