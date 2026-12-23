// Tony (21/12/2026, "AUTORIZZO la correzione delle perdite di rete nel motore EE, limitatamente alle difformità
// documentate"): each CTE is applied with its own written formula, never with a rule generalised to every offer. Be Smile
// FLEX 25 writes "PUN Index GME*(1+λ) + 0,05942 €/kWh": the loss factor λ multiplies the index only and does not increase
// the spread. This module only reads what the CTE writes; a CTE that does not write such a formula keeps the existing
// treatment (Tony 15/11), and a CTE writing both shapes is not decided here.

const MULTIPLY = String.raw`[*×x·]`;
const LAMBDA = String.raw`\(\s*1\s*\+\s*(?:λ|lambda|L|perdite)\s*\)`;
/** "PUN [Index] [GME] × (1+λ) + <number>": λ attached to the index alone, a constant added after it. */
const INDEX_ONLY = new RegExp(String.raw`\bPUN(?:\s+Index)?(?:\s+GME)?\s*${MULTIPLY}\s*${LAMBDA}\s*\+\s*\d+(?:[.,]\d+)?(?:\s*(?:€|eur(?:o)?)\s*\/\s*kWh)?`, "iu");
/** "(PUN + spread) × (1+λ)": λ on the whole price, spread included. */
const WHOLE_PRICE = new RegExp(String.raw`\(\s*PUN[^()]*\+[^()]*\)\s*${MULTIPLY}\s*${LAMBDA}`, "iu");

/** The CTE's own formula that applies the loss factor to the index only, as written, or null when the CTE does not write it. */
export function cteIndexOnlyLossFormula(texts: readonly (string | null | undefined)[]): string | null {
  const text = texts.filter((value): value is string => typeof value === "string" && value.length > 0).join(" \n ");
  if (!text || WHOLE_PRICE.test(text)) return null;
  const match = INDEX_ONLY.exec(text);
  return match ? match[0].replace(/\s+/g, " ").trim() : null;
}
