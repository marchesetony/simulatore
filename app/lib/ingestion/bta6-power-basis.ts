import type { PowerBillingBasis } from "./bill-supply-profile.ts";

/**
 * Tony (27/11/2026, 17:36, attività 06): the BTA6 power quota is priced month by month on the power that the tariff applies
 * to that month, potenza impegnata and potenza massima prelevata kept apart, no limiter presumed, never one peak spread over
 * several months, and «NON DETERMINABILE» (no amount invented) when the bill does not document a month.
 *
 * TIT 2024-2027 (Allegato A, 616/2023/R/eel) art. 1.1: the potenza impegnata of a BT supply is the contractual power where a
 * limiter is fitted (possible only up to 30 kW), otherwise the maximum power drawn in the month; art. 25.4: the power quota is
 * billed monthly as one twelfth of the annual rate on that month's power. One rule, used by the calculation
 * (calculation/regulated-ee.ts) and by the reading checks (reading/bill-field-trace.ts), so they cannot diverge.
 *
 * For each month of the period, in this order:
 *   a) the kW the bill bills that month's power quota on (its €/kW lines: one value; a one-month bill: every kW line, a bill
 *      of several months: the lines dated on that month) — what the distributor actually applied;
 *   b) the printed potenza massima prelevata, only for a one-month bill (one peak never stands for several months);
 *   c) the contractual committed power, only when the bill states that basis («potenza contrattualmente impegnata»: the
 *      limiter documented), the supply is up to 30 kW and neither a kW line nor a printed maximum above it contradicts it;
 *   d) otherwise the month is not determinable.
 * P12 (Tony 26/11): a kW quantity that is not a plain number («1l,4», «3l5», «13,4 x 2») is never read as a number: nothing
 * is determined from those lines and the text is kept in the reason.
 *
 * Tony (28/11/2026, 08:01, decisione A): a value is never correct only because the bill prints it. After the months are
 * decided, the same rule checks them (reading, calculation and scontrino read these checks, never their own):
 *   - against the printed maximum, only where it refers to that month: a one-month bill (the bill's own period, or the month
 *     its text names), or a period its text names that contains the month (a maximum of a period bounds each of its months).
 *     A maximum whose period is not identified (a bill of several months that names none, «ultimi 12 mesi», another month) is
 *     never given to a month: it is kept as printed and only signalled when it differs from what was billed.
 *       kW billed above the maximum of the same month (or of a period containing it), with no documented limiter billing the
 *       committed power: TIT art. 1.1 makes the impegnata the maximum drawn without a limiter, so the bill charges a power the
 *       rule does not give and the basis is not reliable → BLOCCANTE, the month is NON DETERMINABILE.
 *       kW billed below the maximum of the same month → AVVISO: the drawn power is the quarter-hour average and may be
 *       measured as 70% of the instantaneous peak (TIT art. 1.1, potenza prelevata), the billed kW stay the basis.
 *   - against the available power printed on the bill (supply data, taken as valid for the billed period): TIC art. 8.1
 *     forbids withdrawals above it, art. 8.2 lets the distributor charge the adjustment when it is systematic (two distinct
 *     months of a calendar year); no rule caps the billed impegnata at the available power or makes it void, so a month above
 *     it is an AVVISO, never NON DETERMINABILE by itself.
 */
export type Bta6PowerOrigin = "BILLED_KW_LINES" | "PRINTED_MAXIMUM" | "DOCUMENTED_LIMITER";
export interface Bta6MonthPower { readonly month: string; readonly kw: number; readonly origin: Bta6PowerOrigin }
export type Bta6PowerUndeterminedReason = "KW_QUANTITY_AMBIGUOUS" | "MAXIMUM_AMBIGUOUS" | "PERIOD_UNKNOWN" | "MONTH_VALUES_DIFFER" | "MONTH_NOT_DOCUMENTED" | "BILLED_ABOVE_PRINTED_MAXIMUM";
export type Bta6PowerCheckCode = "BILLED_ABOVE_PRINTED_MAXIMUM" | "BILLED_BELOW_PRINTED_MAXIMUM" | "PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED" | "PERIOD_MAXIMUM_NOT_BILLED" | "BILLED_ABOVE_AVAILABLE" | "MAXIMUM_ABOVE_AVAILABLE";
/** A check of the decided powers: AVVISO informs and never blocks, BLOCCANTE leaves the month NON DETERMINABILE. */
export interface Bta6PowerCheck { readonly code: Bta6PowerCheckCode; readonly severity: "AVVISO" | "BLOCCANTE"; readonly month: string | null; readonly kw: number | null; readonly referenceKw: number; readonly message: string }
export interface Bta6PowerBasis {
  /** Months with a power, in period order. */
  readonly months: readonly Bta6MonthPower[];
  /** Months without one: the power quota of these months is not determinable. */
  readonly undetermined: readonly { readonly month: string; readonly reason: Bta6PowerUndeterminedReason }[];
  /** Whole-bill reason, when nothing can be determined at all (ambiguous quantities, unknown period). */
  readonly blocked: { readonly reason: Bta6PowerUndeterminedReason; readonly texts: readonly string[] } | null;
  /** The printed maximum as a number, kept apart from the committed power, and the months it refers to (null: not identified). */
  readonly printedMaximumKw: number | null;
  readonly printedMaximumMonths: readonly string[] | null;
  /** The checks of the decided powers against the printed maximum and the available power, in month order. */
  readonly checks: readonly Bta6PowerCheck[];
}

export interface Bta6PowerLine { readonly unit: string; readonly quantity: string; readonly periodRaw?: string | null; readonly unitPrice?: string | null; readonly amount?: string | null }
export interface Bta6PowerEvidence {
  /** The €/kW lines of the bill (any charge line: only those billed per kW are used). */
  readonly lines: readonly Bta6PowerLine[];
  /** The potenza massima prelevata as printed (not completed from the lines); null when not printed. */
  readonly printedMaximum: string | null;
  /** The basis the bill states for the power quota, as printed; UNKNOWN when it states none. */
  readonly statedBasis: PowerBillingBasis;
  readonly committedKw: number;
  /** The potenza disponibile printed on the bill (never derived); absent: no check against it. */
  readonly availableKw?: number | null;
}

const LIMITER_MAX_KW = 30;
const TOLERANCE = 0.0005;
/** A plain kW quantity: «13,4», «13.4 kW», «13,4 kW per 1 mese». Anything else is not interpretable (P12). */
const PLAIN_KW = /^(\d+(?:[.,]\d+)?)(?:\s*kW)?(?:\s+per\s+1\s+mese)?$/i;
export function plainKw(text: string | null | undefined): number | null {
  const match = PLAIN_KW.exec((text ?? "").trim());
  if (!match) return null;
  const value = Number(match[1].replace(",", "."));
  return Number.isFinite(value) ? value : null;
}
export function isKwLine(line: { readonly unit?: string | null }): boolean { return /\bkw\b/i.test(line.unit ?? "") && !/kwh/i.test(line.unit ?? ""); }

/**
 * Tony (3/12/2026, collaudo di cbbdd72, problema 2): real bills print the kW of a monthly power charge with its month count,
 * «14,5000000 kW x 1,0000000 mese» (Mercuri, July 2026) or «9,26 / 1» (Pappalardo, September 2026). Both are one power for one
 * month and were blocked as ambiguous. They are read only where nothing else is possible:
 *   - «N kW x|per M mese/mesi»: the kW are written and the month count is exactly 1 (any zeros after the comma); another count
 *     («per 0 mesi», «x 2») stays ambiguous;
 *   - «N / 1»: no unit is written in the quantity, so it is read only when the line's own unit is per kW per month (€/kW/mese)
 *     and the line itself confirms one month: its printed period is one calendar month (a period of several months contradicts
 *     it), or, when it prints no period, quantity × unit price gives the amount printed on the line. Otherwise it stays ambiguous: a number followed by «/ 1» is never presumed to be a power.
 * Everything else that is not a plain kW quantity stays not interpretable (P12).
 */
const KW_PER_MONTHS = /^(\d+(?:[.,]\d+)?)\s*kW\s*(?:x|×|per)\s*(\d+(?:[.,]\d+)?)\s*mes[ei]$/i;
const KW_SLASH_MONTHS = /^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/;
const PER_KW_PER_MONTH = /\bkw\b[^/]*\/\s*mese\b|\/\s*kw\s*\/\s*mese\b|\bkw\/mese\b/i;
const italian = (text: string | null | undefined): number | null => {
  const cleaned = (text ?? "").replace(/€|eur(?:o)?/gi, "").trim();
  if (!/^-?\d{1,3}(?:\.\d{3})*(?:,\d+)?$|^-?\d+(?:[.,]\d+)?$/.test(cleaned)) return null;
  const value = Number(/,/.test(cleaned) ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned);
  return Number.isFinite(value) ? value : null;
};
const isOne = (text: string) => Number(text.replace(",", ".")) === 1;
/** The kW of a charge line billed per kW: a plain quantity, or one of the documented one-month forms above; otherwise null. */
export function lineKw(line: Bta6PowerLine): number | null {
  const quantity = (line.quantity ?? "").trim();
  const plain = plainKw(quantity);
  if (plain !== null) return plain;
  const perMonths = KW_PER_MONTHS.exec(quantity);
  if (perMonths) return isOne(perMonths[2]) ? Number(perMonths[1].replace(",", ".")) : null;
  const slash = KW_SLASH_MONTHS.exec(quantity);
  if (!slash || !isOne(slash[2]) || !PER_KW_PER_MONTH.test(line.unit ?? "")) return null;
  const kw = Number(slash[1].replace(",", "."));
  // A printed period decides: one month confirms «/ 1», several months contradict it. Without a period, the amount must confirm it.
  const months = lineMonths(line.periodRaw);
  if (months) return months.length === 1 ? kw : null;
  const price = italian(line.unitPrice), amount = italian(line.amount);
  return price !== null && amount !== null && Math.abs(Math.round(kw * price * 100) / 100 - amount) <= 0.01 ? kw : null;
}

function monthKey(year: number, month: number): string { return `${year}-${String(month).padStart(2, "0")}`; }
/**
 * Tony (3/12/2026, collaudo di cbbdd72, problema 1): the last billed day of a stored bill period. Stored periods keep two
 * forms (billing-period.ts): printed day dates keep the printed last day («01/08/2026 - 31/08/2026» → 2026-08-31), month
 * names end on the next month's first day («Agosto 2026» → 2026-09-01, exclusive). An end on the 1st after a later start is
 * the exclusive form: the last billed day is the day before. Same reading as the calculation (calculation/bill-driven.ts,
 * simulationPeriodOf). Partial periods («15/07/2026 - 14/08/2026») and printed multi-month ends are unchanged.
 */
export function lastBilledDay(from: string | null | undefined, to: string | null | undefined): string | null {
  const end = /^(\d{4})-(\d{2})-(\d{2})/.exec(to ?? "");
  if (!end) return to ?? null;
  const start = /^\d{4}-\d{2}-\d{2}/.exec(from ?? "")?.[0] ?? null;
  if (end[3] !== "01" || start === null || start >= end[0]) return end[0];
  return new Date(Date.UTC(Number(end[1]), Number(end[2]) - 1, 0)).toISOString().slice(0, 10);
}
/** The calendar months a stored bill period covers, from its start to its last billed day ("YYYY-MM"). */
export function billedMonths(from: string | null | undefined, to: string | null | undefined): string[] | null {
  return monthsBetween(from, lastBilledDay(from, to));
}
/** The calendar months from the month of `from` to the month of `to`, both included ("YYYY-MM"). */
export function monthsBetween(from: string | null | undefined, to: string | null | undefined): string[] | null {
  const a = /^(\d{4})-(\d{2})/.exec(from ?? ""), b = /^(\d{4})-(\d{2})/.exec(to ?? "");
  if (!a || !b) return null;
  const out: string[] = [];
  for (let year = Number(a[1]), month = Number(a[2]); year * 12 + month <= Number(b[1]) * 12 + Number(b[2]); month === 12 ? (year += 1, month = 1) : (month += 1)) out.push(monthKey(year, month));
  return out.length ? out : null;
}
const DATE = /(\d{4})-(\d{2})-\d{2}|(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/g;
/** The calendar months a printed line period covers ("01/08/2026 - 30/09/2026", ISO too); null when it names no date. */
export function lineMonths(period: string | null | undefined): string[] | null {
  const dates = [...(period ?? "").matchAll(DATE)].map((match) => match[1] ? `${match[1]}-${match[2]}-01` : `${match[5]}-${String(match[4]).padStart(2, "0")}-01`);
  return dates.length >= 2 ? monthsBetween(dates[0], dates[dates.length - 1]) : dates.length === 1 ? monthsBetween(dates[0], dates[0]) : null;
}

const MONTH_NAMES = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const NAMED_MONTH = new RegExp(`\\b(${MONTH_NAMES.join("|")})\\s+(\\d{4})\\b`, "gi");
/**
 * The printed maximum: its kW and the months it refers to. A plain value («18 kW») names no period: on a one-month bill it is
 * the maximum of the bill's own month, on a bill of several months its period is not identified (null). A value followed by
 * its period («18 kW dal 01/08/2026 al 31/08/2026», «18 kW agosto 2026») refers to those months; any other words («ultimi
 * 12 mesi», «anno») leave the period not identified. Anything else is not interpretable (P12): null.
 */
export function printedMaximumOf(text: string, months: readonly string[]): { readonly kw: number; readonly months: readonly string[] | null } | null {
  const plain = plainKw(text);
  if (plain !== null) return { kw: plain, months: months.length === 1 ? [...months] : null };
  const match = /^(\d+(?:[.,]\d+)?)\s*kW\b[\s,;:()\-–]*(.+)$/i.exec(text.trim());
  if (!match) return null;
  const kw = Number(match[1].replace(",", "."));
  if (!Number.isFinite(kw)) return null;
  const rest = match[2];
  const dated = lineMonths(rest);
  if (dated) return { kw, months: dated };
  const named = [...rest.matchAll(NAMED_MONTH)].map((item) => monthKey(Number(item[2]), MONTH_NAMES.indexOf(item[1].toLowerCase()) + 1));
  if (named.length) return { kw, months: monthsBetween(named[0], named[named.length - 1]) };
  if (/\b(?:mesi|mese|anno|annu\w*|ultim\w*|periodo)\b/i.test(rest)) return { kw, months: null };
  return null;
}

export function bta6PowerBasis(evidence: Bta6PowerEvidence, months: readonly string[] | null): Bta6PowerBasis {
  const kwLines = evidence.lines.filter((line) => isKwLine(line) && (line.quantity ?? "").trim());
  const ambiguous = kwLines.filter((line) => lineKw(line) === null).map((line) => line.quantity.trim());
  const printedText = (evidence.printedMaximum ?? "").trim();
  const printed = printedText ? printedMaximumOf(printedText, months ?? []) : null;
  const printedMaximumKw = printed?.kw ?? null;
  const printedMaximumMonths = printed?.months ?? null;
  const empty = { months: [], printedMaximumKw, printedMaximumMonths, checks: [] };
  if (ambiguous.length) return { ...empty, undetermined: (months ?? []).map((month) => ({ month, reason: "KW_QUANTITY_AMBIGUOUS" as const })), blocked: { reason: "KW_QUANTITY_AMBIGUOUS", texts: ambiguous } };
  if (printedText && (printed === null || printed.kw <= 0)) return { ...empty, undetermined: (months ?? []).map((month) => ({ month, reason: "MAXIMUM_AMBIGUOUS" as const })), blocked: { reason: "MAXIMUM_AMBIGUOUS", texts: [printedText] } };
  if (!months || !months.length) return { ...empty, undetermined: [], blocked: { reason: "PERIOD_UNKNOWN", texts: [] } };
  // A zero kW line bills nothing on power: it documents no basis.
  const billed = kwLines.map((line) => ({ kw: lineKw(line) as number, months: lineMonths(line.periodRaw) })).filter((line) => line.kw > 0);
  // The limiter is documented by the stated basis only; kW lines on another power, or a printed maximum above the committed
  // power, contradict it (the basis would then be the drawn power), and it never exists above 30 kW.
  const limiter = evidence.statedBasis === "CONTRACTUAL_COMMITTED" && evidence.committedKw > 0 && evidence.committedKw <= LIMITER_MAX_KW && billed.every((line) => Math.abs(line.kw - evidence.committedKw) < TOLERANCE) && (printedMaximumKw === null || printedMaximumKw <= evidence.committedKw + TOLERANCE);
  // The printed maximum is the month's own power only on a one-month bill and only when it refers to that month.
  const ownMaximum = months.length === 1 && printed !== null && printedMaximumMonths?.length === 1 && printedMaximumMonths[0] === months[0];
  const decided: Bta6MonthPower[] = [];
  const undetermined: { month: string; reason: Bta6PowerUndeterminedReason }[] = [];
  for (const month of months) {
    const values = [...new Set(billed.filter((line) => months.length === 1 ? !line.months || line.months.includes(month) : line.months?.includes(month) === true).map((line) => line.kw))];
    if (values.length === 1) decided.push({ month, kw: values[0], origin: "BILLED_KW_LINES" });
    else if (values.length > 1) undetermined.push({ month, reason: "MONTH_VALUES_DIFFER" });
    else if (ownMaximum) decided.push({ month, kw: printed.kw, origin: "PRINTED_MAXIMUM" });
    else if (limiter) decided.push({ month, kw: evidence.committedKw, origin: "DOCUMENTED_LIMITER" });
    else undetermined.push({ month, reason: "MONTH_NOT_DOCUMENTED" });
  }
  const checks: Bta6PowerCheck[] = [];
  const out: Bta6MonthPower[] = [];
  const unidentified: Bta6MonthPower[] = [];
  for (const item of decided) {
    const refersToMonth = printed !== null && printedMaximumMonths?.includes(item.month) === true;
    if (item.origin === "BILLED_KW_LINES" && printed !== null && refersToMonth) {
      const scope = printedMaximumMonths!.length === 1 ? "dello stesso mese" : `del periodo ${printedMaximumMonths!.map(MONTH).join("-")} che comprende il mese`;
      if (item.kw > printed.kw + TOLERANCE && !limiter) {
        checks.push({ code: "BILLED_ABOVE_PRINTED_MAXIMUM", severity: "BLOCCANTE", month: item.month, kw: item.kw, referenceKw: printed.kw, message: `${MONTH(item.month)}: kW fatturati ${KW(item.kw)} superiori alla potenza massima prelevata ${scope} (${KW(printed.kw)}) senza limitatore documentato: base tariffaria non affidabile (TIT art. 1.1), quota potenza non determinabile` });
        undetermined.push({ month: item.month, reason: "BILLED_ABOVE_PRINTED_MAXIMUM" });
        continue;
      }
      if (printedMaximumMonths!.length === 1 && item.kw < printed.kw - TOLERANCE) checks.push({ code: "BILLED_BELOW_PRINTED_MAXIMUM", severity: "AVVISO", month: item.month, kw: item.kw, referenceKw: printed.kw, message: `${MONTH(item.month)}: kW fatturati ${KW(item.kw)} inferiori alla potenza massima prelevata stampata (${KW(printed.kw)}); il calcolo usa i kW fatturati` });
    } else if (item.origin === "BILLED_KW_LINES" && printed !== null && Math.abs(item.kw - printed.kw) >= TOLERANCE) unidentified.push(item);
    out.push(item);
  }
  if (printed !== null && unidentified.length) {
    const where = printedMaximumMonths === null ? "periodo non identificato" : `periodo ${printedMaximumMonths.map(MONTH).join(", ")} diverso dai mesi confrontati`;
    checks.push({ code: "PRINTED_MAXIMUM_PERIOD_UNIDENTIFIED", severity: "AVVISO", month: null, kw: null, referenceKw: printed.kw, message: `potenza massima prelevata stampata ${KW(printed.kw)} (${where}): non attribuita a nessun mese, diversa dai kW fatturati (${unidentified.map((item) => `${MONTH(item.month)}: ${KW(item.kw)}`).join("; ")}); il calcolo usa i kW fatturati di ogni mese` });
  }
  // A maximum of several months is the highest of those months: when all of them are priced and none reaches it, say so.
  if (printed !== null && printedMaximumMonths !== null && printedMaximumMonths.length > 1 && printedMaximumMonths.every((month) => out.some((item) => item.month === month && item.origin === "BILLED_KW_LINES")) && !out.some((item) => printedMaximumMonths.includes(item.month) && Math.abs(item.kw - printed.kw) < TOLERANCE)) {
    checks.push({ code: "PERIOD_MAXIMUM_NOT_BILLED", severity: "AVVISO", month: null, kw: null, referenceKw: printed.kw, message: `potenza massima prelevata del periodo ${printedMaximumMonths.map(MONTH).join("-")} ${KW(printed.kw)}: nessun mese è fatturato su questo valore; il calcolo usa i kW fatturati di ogni mese` });
  }
  const available = evidence.availableKw ?? null;
  if (available !== null && available > 0) {
    const above = out.filter((item) => item.kw > available + TOLERANCE);
    const years = new Map<string, number>();
    above.forEach((item) => years.set(item.month.slice(0, 4), (years.get(item.month.slice(0, 4)) ?? 0) + 1));
    const systematic = [...years.values()].some((count) => count >= 2);
    for (const item of above) checks.push({ code: "BILLED_ABOVE_AVAILABLE", severity: "AVVISO", month: item.month, kw: item.kw, referenceKw: available, message: `${MONTH(item.month)}: ${KW(item.kw)} superiori alla potenza disponibile ${KW(available)}: prelievo oltre la disponibile non consentito (TIC art. 8.1)${systematic ? ", ripetuto in almeno due mesi dell'anno: il distributore può addebitare d'ufficio i contributi di adeguamento (TIC art. 8.2)" : ""}; il valore resta la base del calcolo, da verificare con il cliente` });
    if (printedMaximumKw !== null && printedMaximumKw > available + TOLERANCE) checks.push({ code: "MAXIMUM_ABOVE_AVAILABLE", severity: "AVVISO", month: null, kw: printedMaximumKw, referenceKw: available, message: `potenza massima prelevata stampata ${KW(printedMaximumKw)} superiore alla potenza disponibile ${KW(available)}: prelievo oltre la disponibile non consentito (TIC art. 8.1)` });
  }
  const order = (month: string | null) => month ?? "9999-99";
  checks.sort((a, b) => order(a.month).localeCompare(order(b.month)));
  undetermined.sort((a, b) => a.month.localeCompare(b.month));
  return { months: out, undetermined, blocked: null, printedMaximumKw, printedMaximumMonths, checks };
}

/** The one power of every month, when all months are determined on the same kW; otherwise null. */
export function singlePowerKw(basis: Bta6PowerBasis): number | null {
  if (basis.blocked || basis.undetermined.length || !basis.months.length) return null;
  const values = new Set(basis.months.map((item) => item.kw));
  return values.size === 1 ? basis.months[0].kw : null;
}

const KW = (value: number) => `${String(value).replace(".", ",")} kW`;
const MONTH = (value: string) => `${value.slice(5, 7)}/${value.slice(0, 4)}`;
const ORIGIN: Readonly<Record<Bta6PowerOrigin, string>> = { BILLED_KW_LINES: "fatturata in bolletta", PRINTED_MAXIMUM: "potenza massima prelevata stampata", DOCUMENTED_LIMITER: "impegnata, limitatore documentato" };
/** In words, for the screen and the register: each month with its power and origin, or why it is not determinable. */
export function describeBta6PowerBasis(basis: Bta6PowerBasis): string {
  if (basis.blocked?.reason === "KW_QUANTITY_AMBIGUOUS") return `quantità in kW non interpretabili (${basis.blocked.texts.map((text) => `«${text}»`).join(", ")})`;
  if (basis.blocked?.reason === "MAXIMUM_AMBIGUOUS") return `potenza massima prelevata non interpretabile («${basis.blocked.texts[0]}»)`;
  if (basis.blocked?.reason === "PERIOD_UNKNOWN") return "periodo fatturato non determinato";
  const known = basis.months.map((item) => `${MONTH(item.month)}: ${KW(item.kw)} (${ORIGIN[item.origin]})`);
  const missing = basis.undetermined.map((item) => `${MONTH(item.month)}: ${item.reason === "MONTH_VALUES_DIFFER" ? "righe in kW con valori diversi" : item.reason === "BILLED_ABOVE_PRINTED_MAXIMUM" ? "kW fatturati superiori alla potenza massima prelevata del mese" : "potenza del mese non documentata"}`);
  return [...known, ...missing].join("; ");
}
