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

export const SUBSCRIPTION_LABEL: Readonly<Record<SubscriptionStatus, string>> = { PAGATO: "Pagato", NON_PAGATO: "Non pagato", SCADUTO: "Scaduto", DA_VERIFICARE: "Da verificare" };

/** The contract of a company as it will be recorded by the platform owner; every field may be missing. */
export interface CompanySubscription {
  readonly status: SubscriptionStatus | null;
  readonly startsOn: string | null;
  readonly renewsOn: string | null;
  readonly expiresOn: string | null;
  readonly maxAgents: number | null;
  readonly maxSubAgents: number | null;
  /** Tony (8/12/2026, "GESTIONE ABBONAMENTI"): free administrative notes of the platform owner. */
  readonly notes: string | null;
}

/** Tony (8/12/2026): every field the platform owner can set, in the order the history shows them. */
export const SUBSCRIPTION_FIELDS = ["status", "startsOn", "expiresOn", "renewsOn", "maxAgents", "maxSubAgents", "notes"] as const satisfies readonly (keyof CompanySubscription)[];
export const SUBSCRIPTION_FIELD_LABEL: Readonly<Record<keyof CompanySubscription, string>> = { status: "Stato del pagamento", startsOn: "Decorrenza", expiresOn: "Scadenza", renewsOn: "Rinnovo", maxAgents: "Massimo agenti", maxSubAgents: "Massimo subagenti", notes: "Note amministrative" };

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
