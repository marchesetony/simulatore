import type { AccessAccount, Company } from "./types";

/**
 * Tony (4/12/2026, "CONTROL ROOM — SOSPENSIONE AZIENDE"): what the platform owner sees for each client company: subscription
 * (paid, unpaid, expired, to verify), dates, contractual limits for agents and sub-agents, operational state (active or
 * suspended). In this phase nothing is stored or changed: data not recorded yet are shown as not available, never guessed;
 * suspension and reactivation are not enabled; the automatic suspension is defined but switched off.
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
}

/** Company record with the fields of the next phase; today none of them is stored. */
export type ManagedCompany = Company & { readonly operationalStatus?: CompanyOperationalStatus; readonly subscription?: CompanySubscription | null };

export interface CompanyManagementSummary {
  readonly tenantId: string;
  readonly name: string;
  /** "RECORDED" when the state is stored; "NOT_RECORDED" when no state exists yet: the company works as active. */
  readonly operational: { readonly status: CompanyOperationalStatus; readonly source: "RECORDED" | "NOT_RECORDED" };
  readonly subscription: CompanySubscription | null;
  readonly administrators: readonly { readonly displayName: string; readonly email: string; readonly status: AccessAccount["status"] }[];
  readonly agents: { readonly active: number; readonly limit: number | null; readonly overLimit: boolean };
  readonly subAgents: { readonly active: number; readonly limit: number | null; readonly overLimit: boolean };
  readonly accounts: number;
}

export function companyManagementSummary(company: ManagedCompany, accounts: readonly AccessAccount[]): CompanyManagementSummary {
  const subscription = company.subscription ?? null;
  const active = (level: AccessAccount["level"]) => accounts.filter((account) => account.level === level && account.status === "ACTIVE").length;
  const count = (level: AccessAccount["level"], limit: number | null) => { const value = active(level); return { active: value, limit, overLimit: limit !== null && value > limit }; };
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
