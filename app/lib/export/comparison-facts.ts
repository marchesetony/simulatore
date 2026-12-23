import type { ProposalPresentation } from "../proposal/presentation";

/**
 * Tony (18–19/12/2026, «PDF di comparazione e norme ARERA»): what the comparison PDF must state beyond the screen figures,
 * read from the proposal's own snapshot (never from the bill): the index the engine really applied, its source, the CTE's
 * formula and the conditions applied, the components left undetermined, and the regulatory references.
 * Verified references (report /mnt/project-files/normativa/pdf-comparazione-arera-2026-12-18.md):
 * - 315/2024/R/com, Allegato A valido dall'1/7/2025 (mod. 12/2025, 64/2025, 46/2026/R/gas): structure of the bill (voci di
 *   spesa: vendita, rete, oneri, imposte; Tabelle 1–2). It is the seller's bill, not our document.
 * - Codice di condotta commerciale (366/2018/R/com, testo valido dall'1/11/2026) and 386/2025/R/com: pre-contractual
 *   documentation (Scheda sintetica, art. 9 and Allegato 1) and price communication (artt. 5–6). Our PDF is neither.
 */

/** Printed on every page and under the title (Tony 19/12/2026, correzione 3). */
export const COMPARISON_NATURE_NOTICE = "Prospetto di simulazione comparativa: non costituisce fattura fiscale né bolletta (del. ARERA 315/2024/R/com) e non sostituisce la Scheda sintetica né le condizioni contrattuali, che il venditore consegna prima della conclusione del contratto (Codice di condotta commerciale, del. 366/2018/R/com, art. 9).";
export const COMPARISON_NATURE_FOOTER = "Simulazione comparativa: non è una fattura né la Scheda sintetica contrattuale.";
/** Tony (19/12/2026, correzione 2): the bill's structure is 315/2024; the commercial documentation is CCC + 386/2025. */
export const REGULATORY_REFERENCES = "Riferimenti: struttura delle voci di spesa (vendita, rete, oneri generali di sistema, imposte) secondo la disciplina della bolletta, del. ARERA 315/2024/R/com e Allegato A vigente; tariffe di rete e oneri generali calcolati dai valori ARERA del periodo, non copiati dalla bolletta; documentazione precontrattuale del venditore secondo il Codice di condotta commerciale (del. 366/2018/R/com) e la del. 386/2025/R/com.";
export const PARTIAL_TITLE = "PROSPETTO TECNICO PARZIALE";
export const PARTIAL_NOTICE = "Confronto economico complessivo non determinabile: questo prospetto non è una proposta economica completa, non indica risparmi complessivi né la convenienza dell'offerta. Mostra solo le componenti verificate, quelle non determinabili e le partite escluse.";

const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
export function monthLabel(value: unknown): string { const text = String(value ?? ""); const match = /^(\d{4})-(\d{2})/.exec(text); return match ? `${MONTHS[Number(match[2]) - 1] ?? match[2]} ${match[1]}` : text; }
function italianDate(value: unknown): string { const text = String(value ?? ""); return /^\d{4}-\d{2}-\d{2}/.test(text) ? `${text.slice(8, 10)}/${text.slice(5, 7)}/${text.slice(0, 4)}` : text; }
const RATE = (digits: number) => new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: digits });
const number = (value: unknown, digits = 6) => { const parsed = Number(value); return Number.isFinite(parsed) ? RATE(digits).format(parsed) : "—"; };

/** The source of one archived market record, looked up by the server (read-only) from recordId and version. */
export interface MarketSourceInfo { readonly name: string; readonly url?: string; readonly publicationDate?: string | null; readonly sha256?: string }
export type MarketSources = Readonly<Record<string, MarketSourceInfo>>;
export const marketSourceKey = (recordId: unknown, version: unknown) => `${String(recordId ?? "")}@${String(version ?? "")}`;

/** The fields of a calculation component this module reads (snapshot or screen model). */
interface FactComponent { readonly category: string; readonly label: string; readonly formulaId: string; readonly formulaInputs?: Readonly<Record<string, string | number | boolean>> }
interface ProposalFacts {
  readonly vector?: "EE" | "GAS";
  readonly components?: readonly FactComponent[];
  readonly marketData?: readonly { readonly recordId: string; readonly version: string; readonly index: string; readonly month: string }[];
  readonly warnings?: readonly string[];
  readonly notCalculated?: readonly string[];
  readonly baseline?: unknown;
  readonly savings?: unknown;
  readonly taxTreatment?: string;
  readonly customer?: { readonly category?: string };
  readonly cte?: { readonly version?: string };
}

const energy = (proposal: ProposalFacts) => (proposal.components ?? []).filter((component) => component.category === "ENERGY");

/**
 * Tony (19/12/2026, correzioni 4–5): the index the engine applied, month by month (PUN GME for electricity, PSV for gas),
 * with its archive source; never the value printed on the bill. Fixed-price offers say that no market index applies.
 */
export function appliedIndexLines(proposal: ProposalFacts, sources: MarketSources = {}): readonly string[] {
  const lines: string[] = [];
  const sourceText = (inputs: Readonly<Record<string, unknown>>) => {
    const own = typeof inputs.marketSource === "string" && inputs.marketSource ? { name: inputs.marketSource, sha256: String(inputs.marketSourceSha256 ?? "") } : null;
    const found = sources[marketSourceKey(inputs.marketRecordId, inputs.marketVersion)] ?? own;
    const parts = [found?.name ? `fonte ${found.name}` : "fonte: archivio ufficiale del simulatore"];
    if (found && "publicationDate" in found && found.publicationDate) parts.push(`acquisito il ${italianDate(found.publicationDate)}`);
    if (inputs.marketRecordId) parts.push(`rif. archivio ${String(inputs.marketRecordId)} v. ${String(inputs.marketVersion ?? "")}`);
    if (found?.sha256) parts.push(`SHA-256 ${found.sha256.slice(0, 12)}...`);
    return parts.join(", ");
  };
  const seen = new Set<string>();
  for (const component of energy(proposal)) {
    const inputs = (component.formulaInputs ?? {}) as Readonly<Record<string, unknown>>;
    if (component.formulaId === "EE_PUN_MWH_TO_KWH_PLUS_SPREAD") {
      const band = String(inputs.band ?? "");
      const key = `EE:${String(inputs.month)}:${band}`;
      if (seen.has(key)) continue; seen.add(key);
      lines.push(`PUN GME ${band === "F0" ? "mensile (monorario)" : `fascia ${band}`} di ${monthLabel(inputs.month)}: ${number(inputs.punEurPerMwh, 2)} €/MWh (${number(Number(inputs.punEurPerMwh) / 1000, 6)} €/kWh) · ${sourceText(inputs)}`);
    } else if (component.formulaId === "GAS_PSV_PLUS_SPREAD_TIMES_SMC") {
      const key = `GAS:${String(inputs.month)}`;
      if (seen.has(key)) continue; seen.add(key);
      const pcs = inputs.pcsGjPerSmc ? `, PCS ${number(inputs.pcsGjPerSmc, 6)} GJ/Smc (${inputs.pcsOrigin === "CTE" ? "da CTE" : "ARERA"})` : "";
      lines.push(`PSV di ${monthLabel(inputs.month)}: ${number(inputs.psvEurPerSmc, 6)} €/Smc${inputs.psvEurPerMwh ? ` (${String(inputs.psvEurPerMwh)} €/MWh${pcs})` : ""} · ${sourceText(inputs)}`);
    }
  }
  if (!lines.length && energy(proposal).some((component) => /FIXED_PRICE/.test(component.formulaId))) lines.push("Offerta a prezzo fisso: nessun indice di mercato applicato.");
  return lines;
}

/** The CTE's price formula as the engine applied it (Tony 19/12/2026, correzione 6). */
export function cteFormula(proposal: ProposalFacts): string {
  const components = energy(proposal);
  const first = components[0];
  if (!first) return "non disponibile nello snapshot della proposta";
  const inputs = (first.formulaInputs ?? {}) as Readonly<Record<string, unknown>>;
  const fees = (proposal.components ?? []).filter((component) => component.category === "FIXED_FEE" && !/flex|opzion|servizi/i.test(component.label));
  const fee = fees.length ? "; quota fissa di vendita secondo la CTE" : "";
  switch (first.formulaId) {
    case "EE_PUN_MWH_TO_KWH_PLUS_SPREAD": return `Energia = (PUN GME ${components.some((component) => (component.formulaInputs as Record<string, unknown> | undefined)?.band === "F0") ? "mensile" : "mensile per fasce F1/F2/F3"} ÷ 1000 + spread ${number(inputs.spreadPerKwh)} €/kWh) × kWh${fee}`;
    case "EE_FIXED_PRICE_TIMES_KWH": return `Energia = prezzo fisso ${number(inputs.pricePerKwh)} €/kWh × kWh${fee}`;
    case "GAS_PSV_PLUS_SPREAD_TIMES_SMC": return `Gas = (PSV + spread ${number(inputs.spreadPerSmc)} €/Smc) × Smc × coefficiente C${fee}`;
    case "GAS_FIXED_PRICE_TIMES_SMC": return `Gas = prezzo fisso ${number(inputs.pricePerSmc)} €/Smc × Smc × coefficiente C${fee}`;
    default: return `formula ${first.formulaId}${fee}`;
  }
}

// Tony (21/12/2026, Be Smile FLEX 25): the losses line says what the factor was applied to, and quotes the CTE formula when
// the CTE writes one, instead of a generic "secondo la CTE".
function lossCondition(components: readonly { readonly formulaId: string; readonly formulaInputs?: Readonly<Record<string, unknown>> }[]): string {
  const losses = components.filter((component) => component.formulaId === "CTE_PASS_THROUGH_LOSSES_ON_ENERGY");
  if (!losses.length) return "Perdite di rete: nessuna voce separata (secondo la CTE incluse nel prezzo o non applicate).";
  const inputs = losses.map((component) => component.formulaInputs ?? {});
  const percent = inputs.map((input) => input.lossPercent).find((value) => value !== undefined);
  const factor = percent === undefined ? "fattore perdite" : `fattore perdite ${String(percent).replace(".", ",")}%`;
  const index = inputs.some((input) => Number(input.indexIncluded) === 1);
  const spread = inputs.some((input) => Number(input.spreadIncluded) === 1);
  const formula = inputs.map((input) => input.contractFormula).find((value): value is string => typeof value === "string" && value.length > 0);
  const base = index && spread ? "sull'indice e sullo spread" : index ? "sul solo indice, non sullo spread" : spread ? "sul solo spread" : "sul prezzo energia";
  return `Perdite di rete: voce separata, ${factor} ARERA del periodo applicato ${base}${formula ? ` (formula della CTE: ${formula.replace(/λ/gu, "lambda")}, lambda = fattore perdite)` : ""}.`;
}

/** Tony (21/12/2026, PDF: "Non dichiarare verificati importi ancora dipendenti da componenti normative non accertate"): the
 *  amounts that depend on a regulatory point not yet verified on the original document, with what they would be without it. */
export function unverifiedRegulatoryLines(proposal: Pick<ProposalFacts, "components">): readonly string[] {
  return (proposal.components ?? []).filter((component) => component.formulaInputs?.lossBasisVerification === "NOT_VERIFIED_ON_SOURCE").map((component) => {
    const inputs = component.formulaInputs ?? {};
    const official = Number(inputs.officialRate); const kwh = Number(inputs.basisQuantity); const charged = Number(inputs.feeRate);
    const without = Number.isFinite(official) && Number.isFinite(kwh) ? Math.round(official * kwh * 100) / 100 : null;
    const withFactor = Number.isFinite(charged) && Number.isFinite(kwh) ? Math.round(charged * kwh * 100) / 100 : null;
    const fmt = (value: number | null) => value === null ? "non calcolabile" : `${value.toFixed(2).replace(".", ",")} €`;
    return `${component.label}: valore ARERA ${Number.isFinite(official) ? official.toFixed(6).replace(/0+$/, "").replace(".", ",") : "non letto"} €/kWh (${String(inputs.source ?? "")}) maggiorato del fattore perdite come previsto dalla delibera 386/2025/R/com art. 3. Che il valore ARERA sia al netto delle perdite non è verificato sul documento originale: importo applicato ${fmt(withFactor)}, senza il fattore ${fmt(without)} (imposte escluse). Il risultato dipende da questo punto.`;
  });
}

/** The conditions the engine applied: losses, discounts, one-off fees, taxes (Tony 19/12/2026, correzione 6). */
export function appliedConditions(proposal: ProposalFacts, presentation: Pick<ProposalPresentation, "taxesIncluded">): readonly string[] {
  const components = proposal.components ?? [];
  const lines: string[] = [];
  if (proposal.vector !== "GAS" && energy(proposal).length) lines.push(lossCondition(components));
  const discounts = components.filter((component) => component.category === "DISCOUNT");
  if (discounts.length) lines.push(`Sconti applicati: ${discounts.map((component) => component.label).join("; ")}.`);
  const oneOff = components.filter((component) => component.category === "ONE_OFF_FEE");
  if (oneOff.length) lines.push(`Costi una tantum: ${oneOff.map((component) => component.label).join("; ")}.`);
  lines.push(presentation.taxesIncluded ? "Imposte: IVA e accise comprese, con la configurazione IVA della bolletta salvo verifica dei requisiti." : "Importi al netto di IVA e accise.");
  return lines;
}

const CONTRACTUAL: Record<string, string> = {
  CONTRACTUAL_DISPATCHING_NOT_QUANTIFIED: "dispacciamento non quantificabile dalla CTE",
  CONTRACTUAL_CAPACITY_MARKET_NOT_QUANTIFIED: "mercato della capacità non quantificabile dalla CTE",
  CONTRACTUAL_OTHER_PASS_THROUGH_NOT_QUANTIFIED: "altri corrispettivi passanti non quantificabili dalla CTE",
};

/**
 * Tony (19/12/2026, correzione 1): the server never issues the commercial PDF with a saving when the overall comparison is
 * not documented. Same rule as the screen (savingDetermined, decisione B del 24/11), checked again on the server from the
 * proposal's snapshot and the stored presentation. An empty list means the comparison is determinable.
 */
export function comparisonGaps(proposal: ProposalFacts, presentation: ProposalPresentation): readonly string[] {
  const gaps: string[] = [];
  const add = (text: string) => { if (!gaps.includes(text)) gaps.push(text); };
  if (!presentation.sameOffer && (presentation.currentTotal === null || presentation.offerTotal === null || presentation.savings === null)) add("totale della bolletta o dell'offerta non confrontabile");
  if (proposal.baseline === null && presentation.currentTotal === null) add("totale della bolletta non disponibile");
  for (const item of presentation.missing ?? []) add(item);
  for (const warning of proposal.warnings ?? []) {
    // Tony (19/12/2026, anomalia BTA6): the power quota is said to be not determinable, in words.
    if (warning.startsWith(BTA6_POWER_WARNING)) { if (!gaps.some((gap) => /^quota potenza bta6/i.test(gap))) add(`quota potenza BTA6 (rete, ARIM, ASOS) non determinabile: potenza dei mesi non documentata in bolletta (${warning.slice(BTA6_POWER_WARNING.length).toLowerCase().replace(/_/g, " ")})`); continue; }
    if (warning.startsWith("OFFICIAL_VALUE_MISSING:")) add(`valore ufficiale mancante: ${warning.slice("OFFICIAL_VALUE_MISSING:".length).replace(/_/g, " ").toLowerCase()}`);
    if (warning === "GAS_REGULATED_NOT_CALCULATED") add("rete, oneri e imposte del gas non calcolabili da fonti ufficiali");
  }
  for (const code of proposal.notCalculated ?? []) if (CONTRACTUAL[code]) add(CONTRACTUAL[code]);
  // A row left uncalculated counts even when the screen did not list it; listed once when the screen already names it.
  for (const row of presentation.rows) if (row.offer === null && row.note && /^non calcolato/i.test(row.note) && !gaps.some((gap) => gap.startsWith(row.label.toLowerCase()))) add(`${row.label.toLowerCase()} (${row.note.replace(/^non calcolato:\s*/i, "")})`);
  return gaps;
}

/** The engine's warning for a BTA6 power quota left NON DETERMINABILE (same text as proposal/service.ts). */
export const BTA6_POWER_WARNING = "OFFICIAL_VALUE_MISSING:BTA6_POWER_QUOTA:";
/** Tony (19/12/2026, anomalia BTA6): a proposal with an undetermined BTA6 power quota leaves the server only as the
 *  «prospetto tecnico parziale» PDF; JSON, CSV and HTML exports, which carry the totals, are refused. */
export function hasUndeterminedBta6Power(proposal: { readonly warnings?: readonly string[] }): boolean { return (proposal.warnings ?? []).some((warning) => warning.startsWith(BTA6_POWER_WARNING)); }

/**
 * The server's gate, used by api.ts for every export (also direct API calls): the commercial PDF needs a determinable
 * comparison; the partial prospect is always a PDF; other formats are refused with an undetermined BTA6 power quota.
 * Returns the gaps to print in the partial prospect.
 */
export function assertExportAllowed(format: string, proposal: ProposalFacts, presentation: ProposalPresentation | null): readonly string[] {
  if (format !== "PDF" || presentation === null) { if (hasUndeterminedBta6Power(proposal)) throw new Error("PROPOSAL_SAVING_NOT_DETERMINABLE"); return []; }
  const gaps = comparisonGaps(proposal, presentation);
  if (presentation.documentKind !== "TECHNICAL_PARTIAL" && gaps.length) throw new Error("PROPOSAL_SAVING_NOT_DETERMINABLE");
  return gaps;
}

export function customerCategoryLabel(category: unknown): string { return category === "RESIDENTIAL" ? "Domestico" : category === "NON_RESIDENTIAL" ? "Non domestico" : "non indicata"; }
