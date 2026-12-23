/**
 * Tony (17/12/2026, 15:32Z): presentation only of the GME readings of «Prova a vuoto PUN» in the Control Room. One table
 * Mese | F1 | F2 | F3 | PUN Index GME (23/12/2026) | PUNop 300/05 | Stato, values in €/MWh as read by the service (never recomputed: only formatted for
 * display), a plain state, no technical codes; the official PDFs and the provenance are listed apart from the values.
 * Acquisition, sources, archive and publication are unchanged.
 */
export interface GmeDryRunMonth {
  readonly month: string;
  readonly state: string;
  readonly bands: { readonly f1: number; readonly f2: number; readonly f3: number; readonly url: string } | null;
  /** Tony 23/12/2026: the monthly PUN Index GME from the Newsletter GME, Tabella 1 (its own series, never derived). */
  readonly monthly?: { readonly value: number; readonly newsletter: string | null; readonly url: string } | null;
  readonly punop?: { readonly value: number | null; readonly label: string | null; readonly url: string | null; readonly errors: readonly string[] } | null;
  readonly errors: readonly string[];
}

export type GmeDryRunStatus = "Pronto" | "Parziale" | "Non disponibile";

export interface GmeDryRunRow {
  readonly month: string;
  readonly monthLabel: string;
  readonly f1: string;
  readonly f2: string;
  readonly f3: string;
  readonly punIndex: string;
  readonly punop: string;
  readonly status: GmeDryRunStatus;
}

export interface GmeDryRunSource {
  readonly month: string;
  readonly monthLabel: string;
  readonly documents: readonly { readonly label: string; readonly url: string }[];
  readonly outcome: string;
}

const MONTHS = ["Gen", "Feb", "Mar", "Apr", "Mag", "Giu", "Lug", "Ago", "Set", "Ott", "Nov", "Dic"] as const;
const MISSING = "—";

/** «2026-11» → «Nov 2026». */
export function gmeMonthLabel(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const index = match ? Number(match[2]) - 1 : -1;
  return match && index >= 0 && index < 12 ? `${MONTHS[index]} ${match[1]}` : month;
}

const MONTH_NAMES = ["Gennaio", "Febbraio", "Marzo", "Aprile", "Maggio", "Giugno", "Luglio", "Agosto", "Settembre", "Ottobre", "Novembre", "Dicembre"] as const;

/** «2026-11» → «Novembre 2026» (riquadro «Pubblica», Tony 17/12/2026 15:39Z). */
export function gmeMonthName(month: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const index = match ? Number(match[2]) - 1 : -1;
  return match && index >= 0 && index < 12 ? `${MONTH_NAMES[index]} ${match[1]}` : month;
}

/** The value as read, with the Italian decimal comma and two decimals (GME publishes two); missing → «—». */
export function gmePrice(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 5, useGrouping: false }) : MISSING;
}

/** Pronto: F1/F2/F3, PUN Index GME and PUNop 300/05 read; Parziale: only some of them; Non disponibile: none. */
export function gmeDryRunStatus(row: GmeDryRunMonth): GmeDryRunStatus {
  const bands = row.bands !== null && [row.bands.f1, row.bands.f2, row.bands.f3].every((value) => Number.isFinite(value));
  const punIndex = typeof row.monthly?.value === "number" && Number.isFinite(row.monthly.value);
  const punop = typeof row.punop?.value === "number" && Number.isFinite(row.punop.value);
  return bands && punIndex && punop ? "Pronto" : bands || punIndex || punop ? "Parziale" : "Non disponibile";
}

export function gmeDryRunRows(months: readonly GmeDryRunMonth[]): readonly GmeDryRunRow[] {
  return months.map((row) => ({
    month: row.month,
    monthLabel: gmeMonthLabel(row.month),
    f1: gmePrice(row.bands?.f1),
    f2: gmePrice(row.bands?.f2),
    f3: gmePrice(row.bands?.f3),
    punIndex: gmePrice(row.monthly?.value),
    punop: gmePrice(row.punop?.value),
    status: gmeDryRunStatus(row),
  }));
}

/** Official PDFs and provenance of each month, shown apart from the values (the service's outcome codes stay here). */
export function gmeDryRunSources(months: readonly GmeDryRunMonth[]): readonly GmeDryRunSource[] {
  return months.map((row) => ({
    month: row.month,
    monthLabel: gmeMonthLabel(row.month),
    documents: [
      ...(row.bands?.url ? [{ label: "GME – Prezzo medio per fasce (F1, F2, F3)", url: row.bands.url }] : []),
      ...(row.monthly?.url ? [{ label: `GME – Newsletter${row.monthly.newsletter ? ` n. ${row.monthly.newsletter}` : ""}, Tabella 1 (PUN Index GME)`, url: row.monthly.url }] : []),
      ...(row.punop?.url ? [{ label: `GME – Prezzo medio delibera 300/05${row.punop.label ? ` (${row.punop.label})` : ""}`, url: row.punop.url }] : []),
    ],
    outcome: [row.state, ...row.errors, ...(row.punop?.errors ?? [])].filter(Boolean).join(" · "),
  }));
}
