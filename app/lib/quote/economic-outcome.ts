import type { QuoteCostSummary } from "./annual-saving";

/**
 * Tony (3/12/2026, "INTERVENTO 2 — Confronto economico", bolletta ELIOS EE20365/2026: 62,90 € contro 67,04 € mostrato sotto
 * «Risparmio»): the outcome of a comparison is said in words, never as a signed amount under «Risparmio».
 * - the new offer costs less: «Risparmio» and the positive amount;
 * - it costs more: «Maggior costo» and the positive amount;
 * - same cost (within half a cent): «Nessuna differenza»;
 * - comparison not reliable or incomplete: «Confronto non determinabile», no claim of convenience.
 * The same rule for tables, cards, percentages, labels and the proposal. A table whose rows have different outcomes uses the
 * neutral heading «Differenza economica» and names the outcome on every row. Only words change: the amounts are the ones
 * calculated (saving = current − offer), never recomputed here.
 */
export type EconomicOutcome = "SAVING" | "EXTRA_COST" | "EQUAL" | "UNDETERMINED";

const HALF_CENT = 0.005;

export const OUTCOME_LABEL: Readonly<Record<EconomicOutcome, string>> = {
  SAVING: "Risparmio",
  EXTRA_COST: "Maggior costo",
  EQUAL: "Nessuna differenza",
  UNDETERMINED: "Confronto non determinabile",
};
export const NEUTRAL_HEADING = "Differenza economica";

/** The outcome of a saving (current − offer); `determined` false when components are missing or the comparison is not reliable. */
export function economicOutcome(saving: number | null | undefined, determined = true): EconomicOutcome {
  if (!determined || saving === null || saving === undefined || !Number.isFinite(saving)) return "UNDETERMINED";
  return saving >= HALF_CENT ? "SAVING" : saving <= -HALF_CENT ? "EXTRA_COST" : "EQUAL";
}

/** The positive amount of a saving or of an extra cost, or null when there is none to show. */
export function outcomeAmount(saving: number | null | undefined, determined = true): number | null {
  const outcome = economicOutcome(saving, determined);
  return outcome === "SAVING" || outcome === "EXTRA_COST" ? Math.abs(saving as number) : null;
}

/** The heading of a column of outcomes: their common label, or «Differenza economica» when they differ. */
export function outcomeHeading(outcomes: readonly EconomicOutcome[]): string {
  const distinct = new Set(outcomes);
  return distinct.size === 1 ? OUTCOME_LABEL[outcomes[0]] : NEUTRAL_HEADING;
}

/** One cell under that heading: the positive amount, with the outcome named when the heading is neutral. */
export function outcomeCell(saving: number | null | undefined, determined: boolean, neutralHeading: boolean, format: (value: number) => string): string {
  const outcome = economicOutcome(saving, determined);
  if (outcome === "EQUAL" || outcome === "UNDETERMINED") return OUTCOME_LABEL[outcome];
  const value = format(Math.abs(saving as number));
  return neutralHeading ? `${OUTCOME_LABEL[outcome]} ${value}` : value;
}

/** A title with its subject: «Risparmio annuo previsto», «Maggior costo annuo previsto», «Nessuna differenza annua prevista». */
export function outcomeTitle(outcome: EconomicOutcome, masculine: string, feminine = masculine): string {
  if (outcome === "EQUAL") return `${OUTCOME_LABEL.EQUAL}${feminine ? ` ${feminine}` : ""}`;
  return `${OUTCOME_LABEL[outcome]}${masculine ? ` ${masculine}` : ""}`;
}

/** The comparison table of the quote costs (period, recurring, comparable month, year), as shown and as tested. */
export interface QuoteCostTableRow { readonly key: "period" | "oneOff" | "recurring" | "monthly" | "annual"; readonly current: number | null; readonly offer: number; readonly difference: string }
export function quoteCostTable(costs: QuoteCostSummary, format: (value: number) => string): { readonly heading: string; readonly rows: readonly QuoteCostTableRow[] } {
  const savings: { readonly key: QuoteCostTableRow["key"]; readonly current: number | null; readonly offer: number; readonly saving: number | null }[] = [
    { key: "period", current: costs.periodCurrent, offer: costs.periodOffer, saving: costs.periodSaving },
    ...(costs.oneOff ? [{ key: "oneOff" as const, current: null, offer: costs.oneOff.total, saving: null }] : []),
    ...(costs.oneOff ? [{ key: "recurring" as const, current: costs.periodCurrent, offer: costs.periodOfferRecurring, saving: costs.periodRecurringSaving }] : []),
    { key: "monthly", current: costs.monthly.current, offer: costs.monthly.offer, saving: costs.monthly.saving },
    ...(costs.annual ? [{ key: "annual" as const, current: costs.annual.current, offer: costs.annual.offer, saving: costs.annual.saving }] : []),
  ];
  const compared = savings.filter((row) => row.saving !== null);
  const heading = outcomeHeading(compared.map((row) => economicOutcome(row.saving)));
  const neutral = heading === NEUTRAL_HEADING;
  return { heading, rows: savings.map((row) => ({ key: row.key, current: row.current, offer: row.offer, difference: row.saving === null ? "—" : outcomeCell(row.saving, true, neutral, format) })) };
}
