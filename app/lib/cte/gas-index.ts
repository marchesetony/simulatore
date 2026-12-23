/**
 * Tony (18/12/2026, «completamento del motore di simulazione GAS»): the gas calculation starts from the official market price
 * that the CTE formula names, and never puts another index in its place.
 *
 * The archived PSV is ARERA's CMEM,m («Valore CMEM,m», app/lib/market/arera-cmem-source.ts). TIVG art. 6 as replaced by
 * delibera 374/2022/R/gas defines it as the monthly average of the ICIS Heren ESGM «PSV Price Assessment»: on a working day the
 * mid of the bid/offer «Day-Ahead» prices, on a weekend or holiday the mid of the «Weekend» prices; €/MWh, published by ARERA in
 * €/MWh, €/GJ and €/Smc with PCS 0,038520 GJ/Smc.
 *
 * - A CTE that names the ARERA CMEM, or that defines its PSV with the same method (ICIS Heren, Day-Ahead and Weekend, monthly
 *   average), is calculated on the CMEM: «CORRESPONDING».
 * - A CTE whose definition differs or is incomplete (e.g. ICIS Heren Day-Ahead without the weekend rule) or that says only
 *   «PSV» is «non determinabile» until Tony confirms the correspondence: the CMEM is never used in its place automatically.
 * - A CTE that states its own PCS has the €/MWh index converted with that PCS (€/Smc = €/MWh × PCS ÷ 3,6); otherwise the ARERA
 *   €/Smc (PCS 0,038520) is used as published.
 *
 * The definition is read from the CTE itself (its stored reading, see cte/one-off-repair.ts), never assumed.
 */
export const ARERA_CMEM_PCS_GJ_PER_SMC = 0.03852;
export const GJ_PER_MWH = 3.6;

export type GasIndexMethodology = "CORRESPONDING" | "TO_CONFIRM" | "NOT_DEFINED";

export interface GasIndexDefinition {
  /** The CTE's own words on the index and the conversion, as read from the document. */
  readonly text: string;
  /** The PCS the CTE states, in GJ/Smc, or null when it states none. */
  readonly pcsGjPerSmc: number | null;
  readonly source: "CTE_READING";
}

export interface GasIndexVerification {
  readonly methodology: GasIndexMethodology;
  readonly reason: string;
  readonly definition: string | null;
}

/**
 * Offers whose PSV definition Tony confirmed as corresponding to the ARERA CMEM although their wording differs (offer code →
 * date and words of the confirmation). Empty: no confirmation given yet.
 */
export const CONFIRMED_GAS_INDEX_OFFERS: Readonly<Record<string, string>> = {};

const numeric = (raw: string): number | null => {
  const value = Number.parseFloat(raw.replace(/\s/g, "").replace(/\.(?=\d{3}(?:\D|$))/g, "").replace(",", "."));
  return Number.isFinite(value) ? value : null;
};

/** The PCS a text states, in GJ/Smc (also when written in MJ/Smc or kWh/Smc), or null. */
export function statedPcs(text: string): number | null {
  const match = text.match(/(?:PCS|potere\s+calorifico\s+superiore)[^0-9]{0,60}?(\d+(?:[.,]\d+)?)\s*(GJ|MJ|kWh)\s*\/\s*S?m[c3]/i);
  if (!match) return null;
  const value = numeric(match[1]);
  if (value === null || value <= 0) return null;
  const unit = match[2].toUpperCase();
  const gj = unit === "GJ" ? value : unit === "MJ" ? value / 1000 : value * GJ_PER_MWH / 1000;
  return gj > 0.03 && gj < 0.05 ? gj : null;
}

/** Whether the CTE's definition of the PSV is the method of the ARERA CMEM. */
export function verifyGasIndex(definition: GasIndexDefinition | undefined, offerCode: string): GasIndexVerification {
  const confirmed = CONFIRMED_GAS_INDEX_OFFERS[offerCode];
  const text = definition?.text.replace(/\s+/g, " ").trim() ?? "";
  if (confirmed) return { methodology: "CORRESPONDING", reason: `Corrispondenza con il CMEM ARERA confermata: ${confirmed}`, definition: text || null };
  if (!text) return { methodology: "NOT_DEFINED", reason: "la CTE non definisce l'indice PSV (fonte e metodo di calcolo non indicati)", definition: null };
  if (/\bCMEM\b|C\s*MEM\s*,?\s*m|materia\s+prima\s+gas[^.]{0,40}vulnerabil/i.test(text)) return { methodology: "CORRESPONDING", reason: "la CTE richiama il CMEM pubblicato da ARERA", definition: text };
  const icis = /ICIS[\s-]*Heren/i.test(text);
  const dayAhead = /day[\s-]*ahead/i.test(text);
  const weekend = /week[\s-]*end/i.test(text);
  const monthly = /media|mensil|mese/i.test(text);
  if (icis && dayAhead && weekend && monthly) return { methodology: "CORRESPONDING", reason: "la CTE definisce il PSV come media mensile delle quotazioni ICIS Heren Day-Ahead e Weekend: è il metodo del CMEM ARERA (TIVG art. 6, delibera 374/2022/R/gas)", definition: text };
  if (icis || dayAhead) {
    const missing = [!icis ? "fonte ICIS Heren" : null, !dayAhead ? "quotazioni Day-Ahead" : null, !weekend ? "regola dei giorni festivi e del fine settimana (quotazioni Weekend)" : null, !monthly ? "media mensile" : null].filter(Boolean);
    return { methodology: "TO_CONFIRM", reason: `la definizione del PSV nella CTE non coincide con il metodo del CMEM ARERA: non indica ${missing.join(", ")}`, definition: text };
  }
  return { methodology: "NOT_DEFINED", reason: "la CTE indica il PSV senza definirne fonte e metodo di calcolo", definition: text };
}

/** The words of a stored CTE reading that define the index and the conversion. */
export function gasIndexDefinitionFromReading(reading: unknown): GasIndexDefinition | null {
  if (!reading || typeof reading !== "object") return null;
  const item = reading as { readonly fields?: unknown; readonly extractionNotes?: unknown; readonly approvedSnapshot?: { readonly reviewFields?: unknown } };
  const texts: string[] = [];
  const consider = (field: unknown) => {
    if (!field || typeof field !== "object") return;
    const value = field as { readonly path?: unknown; readonly fieldKey?: unknown; readonly sourceText?: unknown; readonly sourceTextComplete?: unknown; readonly value?: unknown };
    const key = typeof value.path === "string" ? value.path : typeof value.fieldKey === "string" ? value.fieldKey : "";
    if (!/^pricing\.(?:reference|mode|spread)/.test(key)) return;
    for (const candidate of [value.sourceTextComplete, value.sourceText]) if (typeof candidate === "string" && candidate.trim()) texts.push(candidate.trim());
  };
  if (Array.isArray(item.fields)) item.fields.forEach(consider);
  if (Array.isArray(item.approvedSnapshot?.reviewFields)) item.approvedSnapshot.reviewFields.forEach(consider);
  // The reader's notes repeat the document's definition of the index and its PCS (e.g. «PSV Price Assessment Day Ahead, ICIS
  // Heren, PCS 0,03852 GJ/Smc»): only the notes that speak of the index or of the conversion are kept.
  if (Array.isArray(item.extractionNotes)) for (const note of item.extractionNotes) if (typeof note === "string" && /\bPSV\b|ICIS|Heren|day[\s-]*ahead|\bPCS\b|potere\s+calorifico/i.test(note)) texts.push(note.trim());
  const unique = [...new Set(texts)];
  // The bare offer box («PSV + 0,18 €/Smc») says nothing about the index: without a definition the text stays empty.
  const defining = unique.filter((text) => /ICIS|Heren|day[\s-]*ahead|week[\s-]*end|\bCMEM\b|media|quotazion|\bPCS\b|potere\s+calorifico|indice\s+PSV\s+[èe]/i.test(text));
  const text = defining.join(" | ");
  return { text, pcsGjPerSmc: statedPcs(text), source: "CTE_READING" };
}
