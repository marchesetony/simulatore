/**
 * Tony (17/12/2026, «CTE scadute»): the expiry that counts is the last day the OFFER can be subscribed («Offerta valida per adesioni
 * entro il …», «Validità offerta dal … al …»), never the duration of the economic conditions applied to a contract already signed
 * (commercialTerms.economicDuration, e.g. «12 mesi dall'inizio della somministrazione»), which plays no part here.
 *
 * - Dates are calendar days in Italy (Europe/Rome) and the last day is included: an offer «entro il 31/12/2026» can still be
 *   chosen on 31/12/2026 and is expired from 01/01/2027.
 * - EXPIRED: the CTE declares its expiry date and that day is past. Only these leave the operational archive automatically.
 * - EXPIRY_UNVERIFIABLE: no expiry declared and the validity window read from the CTE is past. The CTE is not used for new
 *   simulations (fail-closed) but is never removed automatically: it is reported for a check.
 * - ACTIVE: subscribable on that day (validity window and, when declared, expiry); `expiryVerified` false when no expiry is
 *   declared.
 */
export type CteSaleState = "NOT_YET_ACTIVE" | "ACTIVE" | "EXPIRED" | "EXPIRY_UNVERIFIABLE";

interface SaleWindowContract {
  readonly validity: { readonly periodStart: string; readonly periodEnd: string };
  readonly expiry: { readonly status: "EXPIRES_ON"; readonly date: string } | { readonly status: "NO_EXPIRY_DECLARED" };
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The calendar day in Italy of an instant (ISO date-time) or the day itself (ISO date). */
export function italianDay(at: string): string {
  if (ISO_DATE.test(at)) return at;
  const instant = new Date(at);
  if (!Number.isFinite(instant.getTime())) throw new Error("DATE_TIME_INVALID");
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Last day the offer can be subscribed, and whether the CTE declares it (expiry) or only its validity window. */
export function cteLastSaleDay(contract: SaleWindowContract): { readonly date: string; readonly verified: boolean } {
  return contract.expiry.status === "EXPIRES_ON" ? { date: contract.expiry.date, verified: true } : { date: contract.validity.periodEnd, verified: false };
}

export function cteSaleState(contract: SaleWindowContract, at: string): CteSaleState {
  const day = italianDay(at);
  const last = cteLastSaleDay(contract);
  if (contract.expiry.status === "EXPIRES_ON" && day > contract.expiry.date) return "EXPIRED";
  if (day > contract.validity.periodEnd) return last.verified ? "EXPIRED" : "EXPIRY_UNVERIFIABLE";
  if (day < contract.validity.periodStart) return "NOT_YET_ACTIVE";
  return "ACTIVE";
}
