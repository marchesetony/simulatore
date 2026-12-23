import { AUTHORIZED_PUN_INDEX_SOURCES, PUN_INDEX_SOURCE_NOT_CONFIGURED } from "../market/pun-index-source";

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

/**
 * Tony (17/12/2026, regola definitiva): an indexed EE CTE is calculated on the F1/F2/F3 bands of GME «Prezzo medio per fasce» only
 * when its text defines the index per time band (monthly average for each band, or the PUN of F1/F2/F3). Any other PUN reference
 * (PUN Index GME without a band definition, monthly, single-rate or hourly PUN) needs the monthly PUN Index, whose source is not
 * configured: the CTE is «non determinabile», never calculated on the bands or on the 300/05 parameter in its place.
 * Tony (23/12/2026): the source is now the GME Newsletter, Tabella 1 (AUTHORIZED_PUN_INDEX_SOURCES). Such a CTE is calculated on
 * the monthly PUN Index of each month on all its kWh (requiresMonthlyPunIndex), and on nothing else: without the documented
 * monthly value of a month the calculation stops (MARKET_MONTHLY_PUN_MISSING), never on the bands.
 */
const PUN_BAND_DEFINITION = [
  /per\s+ciascuna\s+fascia\s+orari/i,
  /per\s+(?:ogni|ciascuna)\s+(?:delle\s+)?fasc[ei]\s+orari/i,
  /\bPUN\s*(?:per\s+fasce|F1\s*[,/-]\s*F2\s*[,/-]\s*F3|di\s+fascia)\b/i,
  /prezzo\s+medio\s+per\s+fasce/i,
];
const indexedOnPun = (contract: unknown): boolean => {
  const pricing = (contract as { readonly pricing?: { readonly mode?: unknown; readonly reference?: unknown } } | null)?.pricing;
  return pricing?.mode === "INDEXED" && pricing.reference === "PUN";
};

/** Whether the CTE is indexed to the monthly PUN Index GME (PUN without a per-band definition). */
export function requiresMonthlyPunIndex(contract: unknown): boolean {
  let text: string;
  try { text = JSON.stringify(contract) ?? ""; } catch { return false; }
  return indexedOnPun(contract) && !PUNOP_REFERENCE.some((pattern) => pattern.test(text)) && !PUN_BAND_DEFINITION.some((pattern) => pattern.test(text));
}

/** The unsupported index the CTE refers to, or null when its index is one the engine supports. */
export function unsupportedPriceIndex(contract: unknown): "PUNOP_300_05" | typeof PUN_INDEX_SOURCE_NOT_CONFIGURED | null {
  let text: string;
  try { text = JSON.stringify(contract) ?? ""; } catch { return "PUNOP_300_05"; }
  if (PUNOP_REFERENCE.some((pattern) => pattern.test(text))) return "PUNOP_300_05";
  if (AUTHORIZED_PUN_INDEX_SOURCES.length === 0 && indexedOnPun(contract) && !PUN_BAND_DEFINITION.some((pattern) => pattern.test(text))) return PUN_INDEX_SOURCE_NOT_CONFIGURED;
  return null;
}
/** The calculation code for an unsupported index. */
export const unsupportedIndexCode = (index: NonNullable<ReturnType<typeof unsupportedPriceIndex>>): "PRICE_INDEX_UNSUPPORTED" | typeof PUN_INDEX_SOURCE_NOT_CONFIGURED => index === "PUNOP_300_05" ? "PRICE_INDEX_UNSUPPORTED" : PUN_INDEX_SOURCE_NOT_CONFIGURED;
