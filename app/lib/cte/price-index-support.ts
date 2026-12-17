/**
 * Tony (17/12/2026): a CTE whose energy price is indexed to the parameter of art. 5.2 of ARERA deliberation 300/05 (GME «PUNop»)
 * is a different index from the PUN Index GME. The engine supports only the PUN Index (EE) and the PSV (gas), so such a CTE is
 * never calculated with the PUN Index in its place: the comparison is «non determinabile» until the engine supports the index.
 * The check reads the whole approved contract (pricing, rules and their source evidence), so a reference written anywhere in the
 * CTE stops the calculation on the server. CTEs on the PUN Index are not affected.
 */
export const PRICE_INDEX_UNSUPPORTED_MESSAGE = "Confronto non determinabile: la CTE è indicizzata al parametro PUNop della delibera ARERA 300/05, indice contrattuale non ancora supportato dal motore. Il PUN Index non viene usato al suo posto.";

const PUNOP_REFERENCE = [
  /\bPUN\s*[-_]?\s*op\b/i,
  /\bPUNop[A-Za-z]{0,3}\d{0,4}\b/i,
  /\b300\s*\/\s*0?5\b/,
  /\b300\s*[-_.]\s*0?5\s*\/\s*R\s*\/\s*eel\b/i,
  /delibera[^.]{0,60}\b300\s*\/\s*0?5/i,
];

/** The unsupported index the CTE refers to, or null when its index is one the engine supports. */
export function unsupportedPriceIndex(contract: unknown): "PUNOP_300_05" | null {
  let text: string;
  try { text = JSON.stringify(contract) ?? ""; } catch { return "PUNOP_300_05"; }
  return PUNOP_REFERENCE.some((pattern) => pattern.test(text)) ? "PUNOP_300_05" : null;
}
