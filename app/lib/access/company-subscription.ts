import type { AccessAccount, Company } from "./types";

/**
 * Tony (4/12/2026, "CONTROL ROOM — SOSPENSIONE AZIENDE"): what the platform owner sees for each client company: subscription
 * (paid, unpaid, expired, to verify), dates, contractual limits for agents and sub-agents, operational state (active or
 * suspended). Data not recorded are shown as not available, never guessed; suspension and reactivation are not enabled; the
 * automatic suspension is defined but switched off.
 * Tony (8/12/2026, "GESTIONE ABBONAMENTI"): the platform owner now records the contract (company-contract.ts). The commercial
 * state of the subscription stays separate from the operational state of the company: no payment state suspends anything.
 */

export type SubscriptionStatus = "PAGATO" | "NON_PAGATO" | "SCADUTO" | "DA_VERIFICARE";
export type CompanyOperationalStatus = "ACTIVE" | "SUSPENDED";
/** Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): how often the agreed fee is due. */
export type BillingPeriod = "MENSILE" | "TRIMESTRALE" | "SEMESTRALE" | "ANNUALE";
export const BILLING_PERIOD_LABEL: Readonly<Record<BillingPeriod, string>> = { MENSILE: "Mensile", TRIMESTRALE: "Trimestrale", SEMESTRALE: "Semestrale", ANNUALE: "Annuale" };
/** Euro cents shown the Italian way: 123456 → "1.234,56 €". */
export function euro(cents: number | null | undefined): string {
  if (cents === null || cents === undefined || !Number.isFinite(cents)) return "Non disponibile";
  const sign = cents < 0 ? "-" : ""; const abs = Math.abs(Math.trunc(cents));
  return `${sign}${Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${String(abs % 100).padStart(2, "0")} €`;
}

/**
 * An amount typed in euro, as cents: "1.234,56", "1234,56", "1234.56" and "1234" are accepted. Empty is null (not recorded).
 * Anything else is returned as typed, so the server refuses it with its own message instead of the screen guessing a number.
 */
export function parseEuro(value: string): number | string | null {
  const text = value.replace(/\s|€/g, "");
  if (text === "") return null;
  const normalized = text.includes(",") ? /^\d{1,3}(?:\.\d{3})*(?:,\d{1,2})?$|^\d+(?:,\d{1,2})?$/.test(text) ? text.replace(/\./g, "").replace(",", ".") : null
    : /^\d+(?:\.\d{1,2})?$/.test(text) ? text : /^\d{1,3}(?:\.\d{3})+$/.test(text) ? text.replace(/\./g, "") : null;
  if (normalized === null) return value;
  const [whole, decimals = ""] = normalized.split(".");
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : value;
}
/** Cents back to what the owner types: 123456 → "1234,56". */
export function euroInput(cents: number | null | undefined): string { return cents === null || cents === undefined ? "" : `${Math.trunc(cents / 100)},${String(cents % 100).padStart(2, "0")}`; }

/** Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): labels of the payment register (company-payments.ts), shared with the screen. */
export const PAYMENT_METHOD_LABEL = { BONIFICO: "Bonifico", SDD: "Addebito SDD", CARTA: "Carta", ASSEGNO: "Assegno", CONTANTI: "Contanti", ALTRO: "Altro" } as const;
export const PERIOD_STATE_LABEL = { NON_PAGATO: "Non pagato", PARZIALE: "Parzialmente pagato", PAGATO: "Pagato", SCADUTO: "Scaduto" } as const;
/**
 * Tony (10/12/2026, "STATO PAGAMENTO"): one payment state per company, from the registered periods and payments only. With no
 * valid period there are not enough data: «Da verificare». The state chosen by hand on older contracts stays stored (history and
 * compatibility) but is no longer shown next to this one.
 */
export type CompanyPaymentState = keyof typeof PERIOD_STATE_LABEL | "DA_VERIFICARE";
export const COMPANY_PAYMENT_STATE_LABEL: Readonly<Record<CompanyPaymentState, string>> = { ...PERIOD_STATE_LABEL, DA_VERIFICARE: "Da verificare" };
export function companyPaymentState(states: Readonly<Record<keyof typeof PERIOD_STATE_LABEL, number>>, paidCents: number): CompanyPaymentState {
  const periods = states.NON_PAGATO + states.PARZIALE + states.PAGATO + states.SCADUTO;
  if (periods === 0) return "DA_VERIFICARE";
  if (states.SCADUTO > 0) return "SCADUTO";
  if (states.NON_PAGATO + states.PARZIALE === 0) return "PAGATO";
  return paidCents > 0 ? "PARZIALE" : "NON_PAGATO";
}

export const SUBSCRIPTION_LABEL: Readonly<Record<SubscriptionStatus, string>> = { PAGATO: "Pagato", NON_PAGATO: "Non pagato", SCADUTO: "Scaduto", DA_VERIFICARE: "Da verificare" };

/** The contract of a company as it will be recorded by the platform owner; every field may be missing. */
export interface CompanySubscription {
  readonly status: SubscriptionStatus | null;
  readonly startsOn: string | null;
  readonly renewsOn: string | null;
  readonly expiresOn: string | null;
  readonly maxAgents: number | null;
  readonly maxSubAgents: number | null;
  /** Tony (8/12/2026, "GESTIONE ABBONAMENTI"): free administrative notes of the platform owner (9/12: notes and commercial terms). */
  readonly notes: string | null;
  /** Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): contract identifier, agreed fee in euro cents and its periodicity; optional. */
  readonly contractId?: string | null;
  readonly feeCents?: number | null;
  readonly billingPeriod?: BillingPeriod | null;
}

/** Tony (8/12/2026): every field the platform owner can set, in the order the history shows them. */
export const SUBSCRIPTION_FIELDS = ["contractId", "status", "feeCents", "billingPeriod", "startsOn", "expiresOn", "renewsOn", "maxAgents", "maxSubAgents", "notes"] as const satisfies readonly (keyof CompanySubscription)[];
export const SUBSCRIPTION_FIELD_LABEL: Readonly<Record<keyof CompanySubscription, string>> = { contractId: "Identificativo del contratto", status: "Stato indicato a mano (storico)", feeCents: "Canone concordato", billingPeriod: "Periodicità", startsOn: "Decorrenza", expiresOn: "Scadenza", renewsOn: "Rinnovo", maxAgents: "Massimo agenti", maxSubAgents: "Massimo subagenti", notes: "Note e condizioni commerciali" };

/** Company record with its subscription (stored separately by the platform owner) and, in a later phase, its operational state. */
export type ManagedCompany = Company & { readonly operationalStatus?: CompanyOperationalStatus; readonly subscription?: CompanySubscription | null };

/** Tony (8/12/2026): registered accounts of a level, active and suspended apart; only active ones use a seat of the limit. */
export interface SeatCount { readonly active: number; readonly suspended: number; readonly registered: number; readonly limit: number | null; readonly overLimit: boolean }

export interface CompanyManagementSummary {
  readonly tenantId: string;
  readonly name: string;
  /** "RECORDED" when the state is stored; "NOT_RECORDED" when no state exists yet: the company works as active. */
  readonly operational: { readonly status: CompanyOperationalStatus; readonly source: "RECORDED" | "NOT_RECORDED" };
  readonly subscription: CompanySubscription | null;
  readonly administrators: readonly { readonly displayName: string; readonly email: string; readonly status: AccessAccount["status"] }[];
  readonly agents: SeatCount;
  readonly subAgents: SeatCount;
  readonly accounts: number;
}

export function companyManagementSummary(company: ManagedCompany, accounts: readonly AccessAccount[]): CompanyManagementSummary {
  const subscription = company.subscription ?? null;
  const count = (level: AccessAccount["level"], limit: number | null): SeatCount => {
    const ofLevel = accounts.filter((account) => account.level === level);
    const active = ofLevel.filter((account) => account.status === "ACTIVE").length;
    return { active, suspended: ofLevel.length - active, registered: ofLevel.length, limit, overLimit: limit !== null && active > limit };
  };
  return {
    tenantId: company.tenantId, name: company.name,
    operational: company.operationalStatus ? { status: company.operationalStatus, source: "RECORDED" } : { status: "ACTIVE", source: "NOT_RECORDED" },
    subscription,
    administrators: accounts.filter((account) => account.level === "AMMINISTRATORE").map((account) => ({ displayName: account.displayName, email: account.email, status: account.status })),
    agents: count("AGENTE", subscription?.maxAgents ?? null),
    subAgents: count("SUB_AGENTE", subscription?.maxSubAgents ?? null),
    accounts: accounts.length,
  };
}

/**
 * Future automatic suspension for unpaid, not renewed or expired subscriptions. Switched off: it answers "never" until the
 * contractual rules and the payment checks are defined and the switch is turned on by an authorised change.
 */
export const AUTOMATIC_SUSPENSION_ENABLED = false as const;
export interface AutomaticSuspensionRules { readonly graceDaysAfterExpiry: number; readonly suspendOnUnpaid: boolean; readonly suspendOnNotRenewed: boolean }
export function automaticSuspensionDue(_subscription: CompanySubscription | null, rules: AutomaticSuspensionRules | null): { readonly due: false; readonly reason: "DISABLED" | "RULES_NOT_DEFINED" } {
  return { due: false, reason: rules === null ? "RULES_NOT_DEFINED" : "DISABLED" };
}
