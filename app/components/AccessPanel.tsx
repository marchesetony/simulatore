"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ErrorState, LoadingState } from "./UiStates";
import { requestJson, toUiError } from "../lib/ui/client";
import { PasswordInput } from "./PasswordInput";
import { BILLING_PERIOD_LABEL, COMPANY_PAYMENT_STATE_LABEL, PAYMENT_METHOD_LABEL, PERIOD_STATE_LABEL, SUBSCRIPTION_FIELD_LABEL, SUBSCRIPTION_LABEL, euro, euroInput, parseEuro, type BillingPeriod, type CompanyManagementSummary, type CompanySubscription, type SubscriptionStatus } from "../lib/access/company-subscription";
import type { PaymentLedgerEntry, PaymentLedgerView, PaymentMethod, PeriodState, PeriodValues, PeriodView, ReceiptValues } from "../lib/access/company-payments";

type Level = "AMMINISTRATORE" | "DIRETTORE" | "AREA_MANAGER" | "AGENTE" | "SUB_AGENTE";
type ChainLevel = "AZIENDA" | "DIRETTORE" | "AREA_MANAGER" | "AGENTE" | "SUB_AGENTE";
type Account = { readonly userId: string; readonly tenantId: string; readonly email: string; readonly displayName: string; readonly level: Level; readonly status: "ACTIVE" | "SUSPENDED"; readonly version?: number; readonly chainLevel?: ChainLevel | null; readonly parentUserId?: string | null; readonly manageable?: boolean };
type Company = { readonly tenantId: string; readonly name: string; readonly createdAt: string; readonly accounts: readonly Account[]; readonly management?: CompanyManagementSummary; readonly subscriptionVersion?: number | null };
type Scope = "COMPANY" | "BRANCH";
type Capabilities = { readonly userId: string; readonly platformOwner: boolean; readonly teamManager: boolean; readonly teamScope?: Scope | null; readonly manageableLevels?: readonly Level[] };
/** What the form may offer: the levels the server lets this person assign, and who is "directly under" by default. */
type Authority = { readonly scope: Scope; readonly levels: readonly Level[]; readonly selfUserId?: string };
const COMPANY_AUTHORITY: Authority = { scope: "COMPANY", levels: ["AMMINISTRATORE", "DIRETTORE", "AREA_MANAGER", "AGENTE", "SUB_AGENTE"] };
/** Tony (4/12/2026): «Area Manager» stays in the code for compatibility but is not offered in the Control Room (14/12/2026). */
const OWNER_AUTHORITY: Authority = { scope: "COMPANY", levels: ["AMMINISTRATORE", "DIRETTORE", "AGENTE", "SUB_AGENTE"] };
function directLabel(authority: Authority): string { return authority.scope === "BRANCH" ? "Direttamente sotto di te" : "Direttamente sotto l'azienda"; }
/** Responsabili the form offers: never the company root (the empty choice) nor, for a branch, the manager themselves. */
function shownParents(parents: readonly Account[], authority: Authority): readonly Account[] { return parents.filter((item) => item.chainLevel !== "AZIENDA" && item.userId !== authority.selfUserId); }

const LEVEL_LABEL: Readonly<Record<Level, string>> = { DIRETTORE: "Direttore", AREA_MANAGER: "Area Manager", AGENTE: "Agente", SUB_AGENTE: "Sub-agente", AMMINISTRATORE: "Amministratore" };
const CHAIN_ORDER: readonly ChainLevel[] = ["AZIENDA", "DIRETTORE", "AREA_MANAGER", "AGENTE", "SUB_AGENTE"];
const CHAIN_LABEL: Readonly<Record<ChainLevel, string>> = { AZIENDA: "Azienda", DIRETTORE: "Direttore", AREA_MANAGER: "Area Manager", AGENTE: "Agente", SUB_AGENTE: "Sub-agente" };

/** Who can be the responsabile of a new account: anybody in the chain above its level. */
function parentOptions(team: readonly Account[], level: Level): readonly Account[] {
  if (level === "AMMINISTRATORE") return [];
  const limit = CHAIN_ORDER.indexOf(level);
  return team.filter((account) => account.status === "ACTIVE" && account.chainLevel && CHAIN_ORDER.indexOf(account.chainLevel) < limit).sort((left, right) => CHAIN_ORDER.indexOf(left.chainLevel as ChainLevel) - CHAIN_ORDER.indexOf(right.chainLevel as ChainLevel) || left.displayName.localeCompare(right.displayName));
}

function errorText(cause: unknown): string { return toUiError(cause).message; }

function AccountFields({ idPrefix, withLevel, levels = COMPANY_AUTHORITY.levels, value, onChange }: { readonly idPrefix: string; readonly withLevel: boolean; readonly levels?: readonly Level[]; readonly value: { readonly displayName: string; readonly email: string; readonly password: string; readonly level: Level }; readonly onChange: (value: { readonly displayName: string; readonly email: string; readonly password: string; readonly level: Level }) => void }) {
  return <div className="form-grid">
    <div className="form-field"><label className="form-label" htmlFor={`${idPrefix}-name`}>Nome e cognome</label><input id={`${idPrefix}-name`} value={value.displayName} onChange={(event) => onChange({ ...value, displayName: event.target.value })} required /></div>
    <div className="form-field"><label className="form-label" htmlFor={`${idPrefix}-email`}>Email</label><input id={`${idPrefix}-email`} type="email" autoComplete="off" value={value.email} onChange={(event) => onChange({ ...value, email: event.target.value })} required /></div>
    {withLevel ? <div className="form-field"><label className="form-label" htmlFor={`${idPrefix}-level`}>Ruolo</label><select id={`${idPrefix}-level`} value={value.level} onChange={(event) => onChange({ ...value, level: event.target.value as Level })}>{levels.map((item) => <option key={item} value={item}>{LEVEL_LABEL[item]}</option>)}</select></div> : null}
    <div className="form-field"><label className="form-label" htmlFor={`${idPrefix}-password`}>Password provvisoria</label><input id={`${idPrefix}-password`} type="text" autoComplete="new-password" value={value.password} onChange={(event) => onChange({ ...value, password: event.target.value })} required minLength={10} aria-describedby={`${idPrefix}-password-hint`} /><small id={`${idPrefix}-password-hint`}>Almeno 10 caratteri con lettere e numeri. Comunicala alla persona: potrà cambiarla da Accessi.</small></div>
  </div>;
}

const EMPTY = { displayName: "", email: "", password: "", level: "DIRETTORE" as Level };

/** People below `userId` in the chain, from the responsabile links of the list: they cannot become its responsabile. */
function branchOf(accounts: readonly Account[], userId: string): ReadonlySet<string> {
  const branch = new Set([userId]);
  for (let grew = true; grew;) { grew = false; for (const account of accounts) if (account.parentUserId && branch.has(account.parentUserId) && !branch.has(account.userId)) { branch.add(account.userId); grew = true; } }
  return branch;
}

// Tony (24/11/2026, "PERMESSI GERARCHICI"): role and responsabile of a person already created; the server checks every rule.
function RoleEditor({ account, accounts, tenantId, authority, onDone, onCancel }: { readonly account: Account; readonly accounts: readonly Account[]; readonly tenantId?: string; readonly authority: Authority; readonly onDone: () => void; readonly onCancel: () => void }) {
  const [level, setLevel] = useState<Level>(account.level); const [parentUserId, setParentUserId] = useState(account.parentUserId ?? "");
  const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  const branch = branchOf(accounts, account.userId);
  const parents = parentOptions(accounts, level).filter((item) => !branch.has(item.userId));
  const parent = parents.some((item) => item.userId === parentUserId) ? parentUserId : "";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined);
    try { await requestJson("/api/access/team", { method: "PATCH", body: JSON.stringify({ userId: account.userId, level, ...(parent ? { parentUserId: parent } : {}), expectedVersion: account.version, ...(tenantId ? { tenantId } : {}) }) }); onDone(); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  }
  return <form onSubmit={(event) => void submit(event)} aria-label={`Ruolo di ${account.displayName}`}>
    <div className="form-grid">
      <div className="form-field"><label className="form-label" htmlFor={`role-${account.userId}`}>Ruolo</label><select id={`role-${account.userId}`} value={level} onChange={(event) => setLevel(event.target.value as Level)}>{[...authority.levels, ...(authority.levels.includes(account.level) ? [] : [account.level])].filter((item) => item !== "AMMINISTRATORE").map((item) => <option key={item} value={item}>{LEVEL_LABEL[item]}</option>)}</select></div>
      <div className="form-field"><label className="form-label" htmlFor={`parent-${account.userId}`}>Sotto a chi lavora</label><select id={`parent-${account.userId}`} value={parent} onChange={(event) => setParentUserId(event.target.value)}><option value="">{directLabel(authority)}</option>{shownParents(parents, authority).map((item) => <option key={item.userId} value={item.userId}>{item.displayName} · {CHAIN_LABEL[item.chainLevel as ChainLevel]}</option>)}</select></div>
    </div>
    <p className="muted">Se il ruolo cambia, la persona deve accedere di nuovo: le sessioni aperte con il ruolo precedente non valgono più.</p>
    <div className="button-row"><button className="button primary compact" type="submit" disabled={pending}>{pending ? "Salvataggio" : "Salva ruolo"}</button><button className="button secondary compact" type="button" onClick={onCancel} disabled={pending}>Annulla</button></div>
    {error ? <ErrorState message={error} /> : null}
  </form>;
}

function AccountList({ accounts, tenantId, selfUserId, authority = COMPANY_AUTHORITY, onChanged }: { readonly accounts: readonly Account[]; readonly tenantId?: string; readonly selfUserId?: string; readonly authority?: Authority; readonly onChanged: () => void }) {
  const [pending, setPending] = useState<string | null>(null); const [error, setError] = useState<string>(); const [editing, setEditing] = useState<string | null>(null);
  async function toggle(account: Account) {
    setPending(account.userId); setError(undefined);
    try { await requestJson("/api/access/team", { method: "PATCH", body: JSON.stringify({ userId: account.userId, status: account.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE", expectedVersion: account.version, ...(tenantId ? { tenantId } : {}) }) }); onChanged(); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(null); }
  }
  if (!accounts.length) return <p className="muted">Nessun accesso creato.</p>;
  return <>
    <div className="responsive-table"><table><thead><tr><th>Nome</th><th>Email</th><th>Ruolo</th><th>Responsabile</th><th>Stato</th><th></th></tr></thead>
      <tbody>{accounts.map((account) => <tr key={account.userId}><td><strong>{account.displayName}</strong></td><td>{account.email}</td><td>{LEVEL_LABEL[account.level]}</td><td>{account.parentUserId ? accounts.find((item) => item.userId === account.parentUserId)?.displayName ?? "In catena" : account.chainLevel === "AZIENDA" ? "Vertice azienda" : "—"}</td><td><span className={`status-badge ${account.status === "ACTIVE" ? "positive" : "negative"}`}>{account.status === "ACTIVE" ? "Attivo" : "Sospeso"}</span></td>
        <td>{account.version !== undefined && account.userId !== selfUserId && account.manageable !== false ? <span className="button-row">{account.level !== "AMMINISTRATORE" && account.status === "ACTIVE" ? <button className="button secondary compact" type="button" disabled={pending !== null} onClick={() => setEditing(editing === account.userId ? null : account.userId)}>Cambia ruolo</button> : null}<button className="button secondary compact" type="button" disabled={pending !== null} onClick={() => void toggle(account)}>{pending === account.userId ? "Salvataggio" : account.status === "ACTIVE" ? "Sospendi" : "Riattiva"}</button></span> : null}</td></tr>)}</tbody></table></div>
    {editing ? (() => { const account = accounts.find((item) => item.userId === editing); return account ? <section className="ui-card"><h4>Ruolo di {account.displayName}</h4><RoleEditor key={account.userId} account={account} accounts={accounts} tenantId={tenantId} authority={authority} onDone={() => { setEditing(null); onChanged(); }} onCancel={() => setEditing(null)} /></section> : null; })() : null}
    {error ? <ErrorState message={error} /> : null}
  </>;
}

function NewAccountForm({ title, tenantId, team, authority = COMPANY_AUTHORITY, onCreated }: { readonly title: string; readonly tenantId?: string; readonly team: readonly Account[]; readonly authority?: Authority; readonly onCreated: () => void }) {
  const [value, setValue] = useState({ ...EMPTY, level: authority.levels.includes(EMPTY.level) ? EMPTY.level : authority.levels[0] }); const [parentUserId, setParentUserId] = useState(""); const [pending, setPending] = useState(false); const [error, setError] = useState<string>(); const [message, setMessage] = useState<string>();
  const parents = parentOptions(team, value.level);
  const parent = parents.some((account) => account.userId === parentUserId) ? parentUserId : "";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined); setMessage(undefined);
    try { await requestJson("/api/access/team", { method: "POST", body: JSON.stringify({ ...value, ...(parent ? { parentUserId: parent } : {}), ...(tenantId ? { tenantId } : {}) }) }); setMessage(`Accesso creato per ${value.email}.`); setValue({ ...EMPTY, level: value.level }); onCreated(); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  }
  return <form onSubmit={(event) => void submit(event)}>
    <div className="card-heading"><h3>{title}</h3><button className="button primary" type="submit" disabled={pending}>{pending ? "Creazione" : "Crea accesso"}</button></div>
    <AccountFields idPrefix={`new-${tenantId ?? "team"}`} withLevel levels={authority.levels} value={value} onChange={setValue} />
    {value.level !== "AMMINISTRATORE" ? <div className="form-grid"><div className="form-field"><label className="form-label" htmlFor={`new-${tenantId ?? "team"}-parent`}>Sotto a chi lavora</label><select id={`new-${tenantId ?? "team"}-parent`} value={parent} onChange={(event) => setParentUserId(event.target.value)}><option value="">{directLabel(authority)}</option>{shownParents(parents, authority).map((account) => <option key={account.userId} value={account.userId}>{account.displayName} · {CHAIN_LABEL[account.chainLevel as ChainLevel]}</option>)}</select></div></div> : null}
    {error ? <ErrorState message={error} /> : null}{message ? <p className="inline-success" role="status">{message}</p> : null}
  </form>;
}

function Companies() {
  const [companies, setCompanies] = useState<readonly (Company & { readonly accounts: readonly Account[] })[] | null>(null);
  const [teams, setTeams] = useState<Readonly<Record<string, readonly Account[]>>>({});
  const [name, setName] = useState(""); const [admin, setAdmin] = useState(EMPTY);
  const [pending, setPending] = useState(false); const [error, setError] = useState<string>(); const [message, setMessage] = useState<string>();
  const [open, setOpen] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { const response = await requestJson<{ readonly companies: readonly Company[] }>("/api/access/companies"); setCompanies(response.companies); }
    catch (cause) { setError(errorText(cause)); }
  }, []);
  const loadTeam = useCallback(async (tenantId: string) => {
    const response = await requestJson<{ readonly accounts: readonly Account[] }>(`/api/access/team?tenantId=${encodeURIComponent(tenantId)}`);
    setTeams((current) => ({ ...current, [tenantId]: response.accounts }));
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined); setMessage(undefined);
    try { await requestJson("/api/access/companies", { method: "POST", body: JSON.stringify({ name, admin: { displayName: admin.displayName, email: admin.email, password: admin.password } }) }); setMessage(`Azienda ${name} creata. L'amministratore entra con ${admin.email}.`); setName(""); setAdmin(EMPTY); await load(); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  }
  return <>
    <section className="ui-card"><form onSubmit={(event) => void submit(event)}>
      <div className="card-heading"><h3>Nuova azienda</h3><button className="button primary" type="submit" disabled={pending}>{pending ? "Creazione" : "Crea azienda"}</button></div>
      <div className="form-grid"><div className="form-field"><label className="form-label" htmlFor="company-name">Ragione sociale</label><input id="company-name" value={name} onChange={(event) => setName(event.target.value)} required /></div></div>
      <p className="muted">Amministratore dell&apos;azienda: crea poi da solo direttori, agenti e sub-agenti.</p>
      <AccountFields idPrefix="company-admin" withLevel={false} value={admin} onChange={setAdmin} />
      {error ? <ErrorState message={error} /> : null}{message ? <p className="inline-success" role="status">{message}</p> : null}
    </form></section>
    <section className="ui-card"><div className="card-heading"><h3>Aziende</h3></div>
      {companies === null ? <LoadingState label="Caricamento aziende" /> : companies.length === 0 ? <p className="muted">Nessuna azienda ancora. Creane una qui sopra.</p> : <ul className="chain-list">{companies.map((company) => <li key={company.tenantId}>
        <div className={open === company.tenantId ? "chain-row company-row-open" : "chain-row"}><strong>{company.name}</strong><span className="muted">{company.accounts.length} {company.accounts.length === 1 ? "accesso" : "accessi"}</span><button className="button secondary compact" type="button" aria-expanded={open === company.tenantId} onClick={() => { const next = open === company.tenantId ? null : company.tenantId; setOpen(next); if (next) void loadTeam(next); }}>{open === company.tenantId ? "Chiudi scheda" : "Apri scheda"}</button></div>
        {open === company.tenantId ? company.management ? <CompanyDetail company={company} summary={company.management} version={company.subscriptionVersion ?? null} onSaved={() => void load()} onClose={() => setOpen(null)}>
          <AccountList accounts={teams[company.tenantId] ?? company.accounts} tenantId={company.tenantId} authority={OWNER_AUTHORITY} onChanged={() => { void loadTeam(company.tenantId); void load(); }} />
          <NewAccountForm title={`Nuovo accesso per ${company.name}`} tenantId={company.tenantId} team={teams[company.tenantId] ?? []} authority={OWNER_AUTHORITY} onCreated={() => { void loadTeam(company.tenantId); void load(); }} />
        </CompanyDetail> : <LoadingState label="Caricamento scheda azienda" /> : null}
      </li>)}</ul>}
    </section>
  </>;
}

const NOT_AVAILABLE = "Non disponibile";
const itDate = (value: string | null | undefined) => value ? value.slice(0, 10).split("-").reverse().join("/") : NOT_AVAILABLE;

/**
 * Tony (4/12/2026, "CONTROL ROOM — SOSPENSIONE AZIENDE"): subscription, dates, limits and operational state of a client company,
 * for the platform owner only. «Sospendi azienda» and «Riattiva azienda» stay disabled until the server-side block is authorised.
 * Tony (8/12/2026, "GESTIONE ABBONAMENTI"): the owner records and changes the contract here; the server keeps the history. What
 * is not recorded says «Non disponibile»; the payment state is only what the owner chose and never suspends or blocks anything.
 * Tony (9/12/2026, "ORGANIZZAZIONE CONTROL ROOM"): one contract sheet per company: a header that stays visible while scrolling
 * (name, tenant, operational state, administrator) and four separate sections: Azienda, Contratto e pagamenti, Servizi e
 * licenze, Stato operativo. Plans, amounts and additional services are not managed by the system, so none is shown.
 * Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): the contract now has its identifier, the agreed fee and its periodicity, recorded by
 * the owner (empty stays «Non disponibile»); below the sections, the register of periods due and payments received by hand.
 * Tony (10/12/2026, "STATO PAGAMENTO"): one payment state only, the one resulting from the registered periods and payments, or
 * «Da verificare» without them. The state once chosen by hand stays stored (history) but is neither shown here nor edited.
 */
function CompanyDetail({ company, summary, version, onSaved, onClose, children }: { readonly company: Company; readonly summary: CompanyManagementSummary; readonly version: number | null; readonly onSaved: () => void; readonly onClose: () => void; readonly children: ReactNode }) {
  const subscription = summary.subscription;
  const [editing, setEditing] = useState(false); const [showHistory, setShowHistory] = useState(false); const [saved, setSaved] = useState<string>();
  const payments = usePaymentLedger(summary.tenantId, version);
  const suspended = summary.operational.status === "SUSPENDED";
  const activeAdmins = summary.administrators.filter((admin) => admin.status === "ACTIVE");
  const mainAdmin = activeAdmins[0] ?? summary.administrators[0];
  // Tony (9/12/2026, "INTESTAZIONE SU TELEFONO"): on phones the full header scrolls away and a one-line bar with the company name
  // and its state takes its place while the sheet is scrolled; on computers the full header stays fixed (CSS decides which).
  const headRef = useRef<HTMLElement>(null); const [compact, setCompact] = useState(false);
  useEffect(() => {
    const head = headRef.current;
    if (!head || typeof IntersectionObserver === "undefined") return;
    const offset = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--app-header-height")) || 0;
    const observer = new IntersectionObserver(([entry]) => setCompact(!entry.isIntersecting && entry.boundingClientRect.top < offset), { rootMargin: `-${Math.round(offset)}px 0px 0px 0px` });
    observer.observe(head);
    return () => observer.disconnect();
  }, []);
  return <article className="company-detail" aria-label={`Scheda di ${summary.name}`}>
    <div className={compact ? "company-detail-bar visible" : "company-detail-bar"} aria-hidden={!compact}><div><strong>{summary.name}</strong><span className={suspended ? "status-pill suspended" : "status-pill active"}>{suspended ? "Sospesa" : "Attiva"}</span></div></div>
    <header className="company-detail-head" ref={headRef}>
      <div className="company-detail-title">
        <span className="company-detail-eyebrow">Azienda selezionata</span>
        <h3>{summary.name}</h3>
        <span className="company-detail-meta"><code>{summary.tenantId}</code> · Amministratore: {mainAdmin ? mainAdmin.displayName : "Nessuno"}</span>
      </div>
      <div className="company-detail-actions">
        <span className={suspended ? "status-pill suspended" : "status-pill active"}>{suspended ? "Sospesa" : "Attiva"}</span>
        <button className="button secondary compact" type="button" onClick={onClose}>Chiudi scheda</button>
      </div>
    </header>
    <div className="company-sections">
      <section className="company-section" aria-labelledby={`azienda-${summary.tenantId}`}>
        <h4 id={`azienda-${summary.tenantId}`}>Azienda</h4>
        <dl className="company-fields">
          <div><dt>Ragione sociale</dt><dd>{summary.name}</dd></div>
          <div><dt>Identificativo tenant</dt><dd><code>{summary.tenantId}</code></dd></div>
          <div><dt>Creata il</dt><dd>{itDate(company.createdAt)}</dd></div>
          <div><dt>{summary.administrators.length > 1 ? "Amministratori" : "Amministratore"}</dt><dd>{summary.administrators.length ? summary.administrators.map((admin) => <span key={admin.email} className="company-person">{admin.displayName}{admin.status === "ACTIVE" ? "" : " (sospeso)"}<small>{admin.email}</small></span>) : "Nessuno"}</dd></div>
          <div><dt>Accessi registrati</dt><dd>{summary.accounts}</dd></div>
        </dl>
      </section>

      <section className="company-section" aria-labelledby={`contratto-${summary.tenantId}`}>
        <div className="company-section-head"><h4 id={`contratto-${summary.tenantId}`}>Contratto e pagamenti</h4><button className="button primary compact" type="button" onClick={() => { setEditing(!editing); setSaved(undefined); }}>{editing ? "Chiudi modifica" : subscription ? "Aggiorna contratto" : "Registra contratto"}</button></div>
        <dl className="company-fields">
          <div><dt>Identificativo contratto</dt><dd>{subscription?.contractId ? <code>{subscription.contractId}</code> : NOT_AVAILABLE}</dd></div>
          <div><dt>Canone concordato</dt><dd>{subscription?.feeCents === null || subscription?.feeCents === undefined ? NOT_AVAILABLE : `${euro(subscription.feeCents)}${subscription.billingPeriod ? ` · ${BILLING_PERIOD_LABEL[subscription.billingPeriod].toLowerCase()}` : ""}`}</dd></div>
          <div><dt>Periodicità</dt><dd>{subscription?.billingPeriod ? BILLING_PERIOD_LABEL[subscription.billingPeriod] : NOT_AVAILABLE}</dd></div>
          <div><dt>Stato del pagamento</dt><dd><PaymentStateBadge view={payments.view} error={payments.error} /></dd></div>
          <div><dt>Decorrenza</dt><dd>{itDate(subscription?.startsOn)}</dd></div>
          <div><dt>Scadenza</dt><dd>{itDate(subscription?.expiresOn)}</dd></div>
          <div><dt>Rinnovo</dt><dd>{itDate(subscription?.renewsOn)}</dd></div>
          <div className="company-field-wide"><dt>Note e condizioni commerciali</dt><dd className="company-management-notes">{subscription?.notes ?? NOT_AVAILABLE}</dd></div>
        </dl>
        <p className="muted">Lo stato del pagamento risulta dai periodi e dagli incassi registrati sotto; senza periodi registrati è «Da verificare». Non sospende né blocca nulla.</p>
        {saved ? <p className="inline-success" role="status">{saved}</p> : null}
        {editing ? <SubscriptionForm key={version ?? 0} companyName={summary.name} tenantId={summary.tenantId} subscription={subscription} version={version} onSaved={(next) => { setEditing(false); setSaved(`Contratto di ${summary.name} salvato (versione ${next}).`); onSaved(); }} /> : null}
      </section>

      <section className="company-section" aria-labelledby={`licenze-${summary.tenantId}`}>
        <h4 id={`licenze-${summary.tenantId}`}>Servizi e licenze</h4>
        <div className="responsive-table company-licenses"><table><thead><tr><th>Licenza</th><th>Attivi</th><th>Sospesi</th><th>Massimo autorizzato</th><th>Posti disponibili</th><th>Stato</th></tr></thead>
          <tbody>{([["Agenti", summary.agents], ["Subagenti", summary.subAgents]] as const).map(([label, seat]) => <tr key={label}><td><strong>{label}</strong></td><td>{seat.active}</td><td>{seat.suspended ?? 0}</td><td>{seat.limit === null ? NOT_AVAILABLE : seat.limit}</td><td>{seat.limit === null ? NOT_AVAILABLE : Math.max(seat.limit - seat.active, 0)}</td><td><SeatState seat={seat} /></td></tr>)}</tbody></table></div>
        <p className="muted">Il limite è controllato dal server a ogni nuovo accesso, riattivazione o cambio di ruolo, anche con richieste contemporanee; chi è già attivo non viene sospeso. Servizi aggiuntivi: nessuno gestito dal sistema.</p>
      </section>

      <section className="company-section" aria-labelledby={`stato-${summary.tenantId}`}>
        <h4 id={`stato-${summary.tenantId}`}>Stato operativo</h4>
        <dl className="company-fields">
          <div><dt>Azienda</dt><dd><span className={suspended ? "status-pill suspended" : "status-pill active"}>{suspended ? "Sospesa" : "Attiva"}</span>{summary.operational.source === "NOT_RECORDED" ? <small className="muted"> nessuno stato registrato</small> : null}</dd></div>
        </dl>
        <div className="button-row">
          <button className="button secondary compact" type="button" disabled>Sospendi azienda</button>
          <button className="button secondary compact" type="button" disabled>Riattiva azienda</button>
          <button className="button secondary compact" type="button" aria-expanded={showHistory} onClick={() => setShowHistory(!showHistory)}>{showHistory ? "Nascondi storico" : "Storico modifiche"}</button>
        </div>
        <p className="muted">Sospensione e riattivazione restano disattivate finché il blocco lato server non è autorizzato. Nessuna sospensione o rinnovo automatico.</p>
        {showHistory ? <SubscriptionHistory key={`h-${version ?? 0}`} tenantId={summary.tenantId} companyName={summary.name} /> : null}
      </section>
    </div>
    <PaymentRegister tenantId={summary.tenantId} companyName={summary.name} view={payments.view} error={payments.error} reload={payments.reload} />
    <section className="company-section company-people" aria-label={`Accessi di ${summary.name}`}><h4>Accessi di {summary.name}</h4>{children}</section>
  </article>;
}

function SeatState({ seat }: { readonly seat: CompanyManagementSummary["agents"] }) {
  if (seat.limit === null) return <span className="muted">Nessun limite registrato</span>;
  if (seat.active > seat.limit) return <span className="status-badge negative">Oltre il limite di {seat.active - seat.limit}</span>;
  if (seat.active === seat.limit) return <span className="status-badge warning">Limite raggiunto</span>;
  return <span className="status-badge positive">{seat.limit - seat.active} disponibili</span>;
}

type SubscriptionDraft = { readonly contractId: string; readonly fee: string; readonly billingPeriod: BillingPeriod | ""; readonly status: SubscriptionStatus | ""; readonly startsOn: string; readonly expiresOn: string; readonly renewsOn: string; readonly maxAgents: string; readonly maxSubAgents: string; readonly notes: string };
function draftOf(subscription: CompanySubscription | null): SubscriptionDraft {
  return { contractId: subscription?.contractId ?? "", fee: euroInput(subscription?.feeCents), billingPeriod: subscription?.billingPeriod ?? "", status: subscription?.status ?? "", startsOn: subscription?.startsOn ?? "", expiresOn: subscription?.expiresOn ?? "", renewsOn: subscription?.renewsOn ?? "", maxAgents: subscription?.maxAgents === null || subscription?.maxAgents === undefined ? "" : String(subscription.maxAgents), maxSubAgents: subscription?.maxSubAgents === null || subscription?.maxSubAgents === undefined ? "" : String(subscription.maxSubAgents), notes: subscription?.notes ?? "" };
}
/** Empty stays empty (not recorded); numbers are sent as typed and checked by the server. */
function limitValue(value: string): number | string | null { const trimmed = value.trim(); return trimmed === "" ? null : /^\d+$/.test(trimmed) ? Number(trimmed) : trimmed; }

function SubscriptionForm({ companyName, tenantId, subscription, version, onSaved }: { readonly companyName: string; readonly tenantId: string; readonly subscription: CompanySubscription | null; readonly version: number | null; readonly onSaved: (version: number) => void }) {
  const [draft, setDraft] = useState(() => draftOf(subscription)); const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  const field = (key: keyof SubscriptionDraft) => (event: { readonly target: { readonly value: string } }) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined);
    // The state chosen by hand on older contracts is sent back unchanged: kept in the record and its history, never edited here.
    const body = { tenantId, expectedVersion: version, subscription: { contractId: draft.contractId.trim() || null, feeCents: parseEuro(draft.fee), billingPeriod: draft.billingPeriod || null, status: draft.status || null, startsOn: draft.startsOn || null, expiresOn: draft.expiresOn || null, renewsOn: draft.renewsOn || null, maxAgents: limitValue(draft.maxAgents), maxSubAgents: limitValue(draft.maxSubAgents), notes: draft.notes.trim() || null } };
    try { const result = await requestJson<{ readonly version: number }>("/api/access/companies/subscription", { method: "PUT", body: JSON.stringify(body) }); onSaved(result.version); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  }
  const id = `sub-${tenantId}`;
  return <form className="company-contract-form" onSubmit={(event) => void submit(event)} aria-label={`Contratto di ${companyName}`}>
    <p className="company-target">Stai modificando il contratto di <strong>{companyName}</strong> <code>{tenantId}</code></p>
    <div className="form-grid">
      <div className="form-field"><label className="form-label" htmlFor={`${id}-contract`}>Identificativo del contratto</label><input id={`${id}-contract`} maxLength={60} placeholder={NOT_AVAILABLE} value={draft.contractId} onChange={field("contractId")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-fee`}>Canone in euro</label><input id={`${id}-fee`} inputMode="decimal" placeholder={NOT_AVAILABLE} value={draft.fee} onChange={field("fee")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-period`}>Periodicità</label><select id={`${id}-period`} value={draft.billingPeriod} onChange={field("billingPeriod")}><option value="">{NOT_AVAILABLE}</option>{(Object.keys(BILLING_PERIOD_LABEL) as BillingPeriod[]).map((item) => <option key={item} value={item}>{BILLING_PERIOD_LABEL[item]}</option>)}</select></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-start`}>Data di decorrenza</label><input id={`${id}-start`} type="date" value={draft.startsOn} onChange={field("startsOn")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-expiry`}>Data di scadenza</label><input id={`${id}-expiry`} type="date" value={draft.expiresOn} onChange={field("expiresOn")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-renewal`}>Data di rinnovo</label><input id={`${id}-renewal`} type="date" value={draft.renewsOn} onChange={field("renewsOn")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-agents`}>Numero massimo di agenti</label><input id={`${id}-agents`} inputMode="numeric" placeholder={NOT_AVAILABLE} value={draft.maxAgents} onChange={field("maxAgents")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${id}-subagents`}>Numero massimo di subagenti</label><input id={`${id}-subagents`} inputMode="numeric" placeholder={NOT_AVAILABLE} value={draft.maxSubAgents} onChange={field("maxSubAgents")} /></div>
    </div>
    <div className="form-field"><label className="form-label" htmlFor={`${id}-notes`}>Note e condizioni commerciali</label><textarea id={`${id}-notes`} rows={3} maxLength={2000} value={draft.notes} onChange={field("notes")} /></div>
    <p className="muted">Lascia vuoto ciò che non è noto: resterà «{NOT_AVAILABLE}». Un limite vuoto non blocca nessuno.</p>
    <div className="button-row"><button className="button primary compact" type="submit" disabled={pending}>{pending ? "Salvataggio" : `Salva contratto di ${companyName}`}</button></div>
    {error ? <ErrorState message={error} /> : null}
  </form>;
}

type HistoryEntry = { readonly subscriptionVersion: number; readonly changedAt: string; readonly changedBy: { readonly userId: string; readonly tenantId?: string }; readonly changedFields: readonly (keyof CompanySubscription)[]; readonly previous: CompanySubscription | null; readonly next: CompanySubscription; readonly entryHash: string };
type ContractView = { readonly history: readonly HistoryEntry[]; readonly verification: { readonly verified: boolean; readonly problems: readonly string[] } };
function shownValue(field: keyof CompanySubscription, value: CompanySubscription[keyof CompanySubscription] | undefined): string {
  if (value === null || value === undefined || value === "") return NOT_AVAILABLE;
  if (field === "status") return SUBSCRIPTION_LABEL[value as SubscriptionStatus];
  if (field === "startsOn" || field === "expiresOn" || field === "renewsOn") return itDate(value as string);
  if (field === "feeCents") return euro(value as number);
  if (field === "billingPeriod") return BILLING_PERIOD_LABEL[value as BillingPeriod] ?? String(value);
  return String(value);
}
const PLATFORM_TENANT = "tenant_piattaforma";

/** Tony (9/12/2026): each change reads as "when, who, what changed from what to what", newest first, for the named company. */
function SubscriptionHistory({ tenantId, companyName }: { readonly tenantId: string; readonly companyName: string }) {
  const [view, setView] = useState<ContractView | null>(null); const [error, setError] = useState<string>();
  useEffect(() => { requestJson<ContractView>(`/api/access/companies/subscription?tenantId=${encodeURIComponent(tenantId)}`).then(setView, (cause) => setError(errorText(cause))); }, [tenantId]);
  if (error) return <ErrorState message={error} />;
  if (!view) return <LoadingState label="Caricamento storico" />;
  return <div className="company-history" aria-label={`Storico del contratto di ${companyName}`}>
    <p className={view.verification.verified ? "inline-success" : "warning-text"} role="status">{view.verification.verified ? `Storico del contratto di ${companyName}: ${view.history.length} ${view.history.length === 1 ? "modifica" : "modifiche"}, catena coerente con il contratto attuale (controllo di integrità, non immutabilità).` : `Storico di ${companyName} NON verificabile (${view.verification.problems.join(", ")}).`}</p>
    {view.history.length === 0 ? <p className="muted">Nessuna modifica registrata.</p> : <ol className="company-history-list">{view.history.map((entry) => <li key={entry.subscriptionVersion}>
      <div className="company-history-head"><strong>{new Date(entry.changedAt).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}</strong><span>{entry.changedBy.tenantId === PLATFORM_TENANT ? "Proprietario piattaforma" : "Operatore"} · <code>{entry.changedBy.userId}</code></span><span className="muted">{entry.previous ? `versione ${entry.subscriptionVersion}` : "prima registrazione"}</span></div>
      {entry.changedFields.length ? <ul>{entry.changedFields.map((field) => <li key={field}><span>{SUBSCRIPTION_FIELD_LABEL[field]}</span><span className="company-history-change">{entry.previous ? shownValue(field, entry.previous[field]) : NOT_AVAILABLE} <span aria-hidden="true">→</span><span className="visually-hidden"> diventa </span> <strong>{shownValue(field, entry.next[field])}</strong></span></li>)}</ul> : <p className="muted">Contratto registrato senza dati.</p>}
    </li>)}</ol>}
  </div>;
}

/**
 * Tony (9/12/2026, "CONTRATTO E PAGAMENTI"): what a company owes and what was received, period by period. Every payment is
 * typed by the owner and shown as a manual registration, never as a bank check; nothing is charged, renewed, suspended or
 * deleted: a mistake is fixed with a correction that keeps its reason, its author and the values before and after.
 */
const PERIOD_STATE_CLASS: Readonly<Record<PeriodState, string>> = { PAGATO: "positive", PARZIALE: "warning", NON_PAGATO: "", SCADUTO: "negative" };
const MANUAL_BADGE = "Registrazione manuale · non verificata in banca";
type Receipt = PeriodView["receipts"][number];
type PaymentTarget = { readonly kind: "PERIODO"; readonly period: PeriodView } | { readonly kind: "INCASSO"; readonly receipt: Receipt; readonly period: PeriodView };
type PaymentForm = { readonly kind: "PERIODO" } | { readonly kind: "INCASSO"; readonly periodEntryId: string } | { readonly kind: "RETTIFICA"; readonly target: PaymentTarget };
const periodLabel = (values: PeriodValues) => `${itDate(values.periodFrom)} – ${itDate(values.periodTo)}`;
const optionalText = (value: string) => value.trim() || null;
const iso = (value: string) => value || null;

/** The payment register of a company, read once for the contract state and the payments section (same data, same state). */
function usePaymentLedger(tenantId: string, contractVersion: number | null) {
  const [view, setView] = useState<PaymentLedgerView | null>(null); const [error, setError] = useState<string>();
  const reload = useCallback(() => requestJson<PaymentLedgerView>(`/api/access/companies/payments?tenantId=${encodeURIComponent(tenantId)}`).then((next) => { setView(next); setError(undefined); }, (cause) => setError(errorText(cause))), [tenantId]);
  useEffect(() => { void reload(); }, [reload, contractVersion]);
  return { view, error, reload };
}

const COMPANY_STATE_CLASS: Readonly<Record<keyof typeof COMPANY_PAYMENT_STATE_LABEL, string>> = { PAGATO: "positive", PARZIALE: "warning", NON_PAGATO: "", SCADUTO: "negative", DA_VERIFICARE: "" };
function PaymentStateBadge({ view, error }: { readonly view: PaymentLedgerView | null; readonly error?: string }) {
  if (error) return <span className="muted">{NOT_AVAILABLE}</span>;
  if (!view) return <span className="muted">Caricamento</span>;
  const state = view.totals.state;
  return <><span className={`status-badge ${COMPANY_STATE_CLASS[state]}`}>{COMPANY_PAYMENT_STATE_LABEL[state]}</span><small className="muted"> {state === "DA_VERIFICARE" ? "nessun periodo registrato" : "dai periodi e incassi registrati"}</small></>;
}

function PaymentRegister({ tenantId, companyName, view, error, reload }: { readonly tenantId: string; readonly companyName: string; readonly view: PaymentLedgerView | null; readonly error?: string; readonly reload: () => Promise<void> }) {
  const [form, setForm] = useState<PaymentForm | null>(null); const [saved, setSaved] = useState<string>(); const [showLog, setShowLog] = useState(false);
  const done = (message: string) => { setForm(null); setSaved(message); void reload(); };
  const open = (next: PaymentForm) => { setSaved(undefined); setForm(next); };
  const id = `pagamenti-${tenantId}`;
  const contractId = view?.contract?.contractId ?? null;
  const openPeriods = view?.periods.filter((period) => !period.annulled) ?? [];
  const receipts = view?.periods.flatMap((period) => period.receipts.map((receipt) => ({ receipt, period }))).sort((left, right) => right.receipt.values.paidOn.localeCompare(left.receipt.values.paidOn)) ?? [];
  return <section className="company-section company-payments" aria-labelledby={id}>
    <div className="company-section-head"><h4 id={id}>Pagamenti di {companyName}</h4>
      <div className="button-row">
        <button className="button primary compact" type="button" disabled={!contractId} onClick={() => open({ kind: "PERIODO" })}>Nuovo periodo</button>
        <button className="button secondary compact" type="button" disabled={!openPeriods.length} onClick={() => open({ kind: "INCASSO", periodEntryId: openPeriods[0]?.entryId ?? "" })}>Registra incasso</button>
      </div>
    </div>
    <p className="muted">Contratto {contractId ? <code>{contractId}</code> : NOT_AVAILABLE}. Gli incassi sono registrati a mano dal proprietario della piattaforma e non sono verifiche bancarie. Nessun incasso, addebito, rinnovo o sospensione automatica. L&apos;applicazione non cancella registrazioni: gli errori si correggono con una rettifica motivata.</p>
    {error ? <ErrorState message={error} /> : !view ? <LoadingState label="Caricamento pagamenti" /> : <>
      {!contractId ? <p className="warning-text">Per registrare i periodi dovuti serve l&apos;identificativo del contratto di {companyName}: inseriscilo con «{view.contract ? "Aggiorna contratto" : "Registra contratto"}».</p> : null}
      <div className="metric-grid compact-metrics">
        <div className="metric-card"><span>Totale dovuto</span><strong>{euro(view.totals.dueCents)}</strong><small>{openPeriods.length} {openPeriods.length === 1 ? "periodo" : "periodi"} registrati</small></div>
        <div className="metric-card"><span>Totale incassato</span><strong>{euro(view.totals.paidCents)}</strong><small>registrazioni manuali</small></div>
        <div className={view.totals.balanceCents > 0 ? "metric-card warning" : "metric-card positive"}><span>Saldo residuo</span><strong>{euro(view.totals.balanceCents)}</strong><small>{view.totals.balanceCents < 0 ? "incassato più del dovuto" : "dovuto meno incassato"}</small></div>
        <div className="metric-card"><span>Stato del pagamento</span><strong>{COMPANY_PAYMENT_STATE_LABEL[view.totals.state]}</strong><small>{(Object.keys(PERIOD_STATE_LABEL) as PeriodState[]).filter((state) => view.totals.states[state]).map((state) => `${PERIOD_STATE_LABEL[state]}: ${view.totals.states[state]}`).join(" · ") || "nessun periodo"}</small></div>
      </div>
      {saved ? <p className="inline-success" role="status">{saved}</p> : null}
      {form?.kind === "PERIODO" && contractId ? <PeriodForm tenantId={tenantId} companyName={companyName} contractId={contractId} contract={view.contract} onDone={done} onCancel={() => setForm(null)} /> : null}
      {form?.kind === "INCASSO" ? <ReceiptForm tenantId={tenantId} companyName={companyName} periods={openPeriods} periodEntryId={form.periodEntryId} onDone={done} onCancel={() => setForm(null)} /> : null}
      {form?.kind === "RETTIFICA" ? <CorrectionForm key={form.target.kind === "PERIODO" ? form.target.period.entryId : form.target.receipt.entryId} tenantId={tenantId} companyName={companyName} target={form.target} onDone={done} onCancel={() => setForm(null)} /> : null}
      <h5>Periodi dovuti</h5>
      {view.periods.length === 0 ? <p className="muted">Nessun periodo registrato per {companyName}.</p> : <div className="responsive-table company-payment-table"><table><thead><tr><th>Periodo di competenza</th><th>Dovuto</th><th>Incassato</th><th>Saldo</th><th>Scadenza pagamento</th><th>Stato</th><th><span className="visually-hidden">Azioni</span></th></tr></thead>
        <tbody>{view.periods.map((period) => <tr key={period.entryId} className={period.annulled ? "annulled" : undefined}>
          <td><strong>{periodLabel(period.values)}</strong>{period.values.notes ? <small className="muted">{period.values.notes}</small> : null}</td>
          <td>{euro(period.dueCents)}</td><td>{euro(period.paidCents)}</td><td>{euro(period.balanceCents)}</td><td>{itDate(period.values.dueOn)}</td>
          <td>{period.state ? <span className={`status-badge ${PERIOD_STATE_CLASS[period.state]}`}>{PERIOD_STATE_LABEL[period.state]}</span> : <span className="status-badge">Annullato</span>}{period.revision ? <small className="muted">rettificato {period.revision} {period.revision === 1 ? "volta" : "volte"}</small> : null}</td>
          <td><div className="button-row">{period.annulled ? null : <button className="button secondary compact" type="button" onClick={() => open({ kind: "INCASSO", periodEntryId: period.entryId })}>Incasso</button>}<button className="button secondary compact" type="button" onClick={() => open({ kind: "RETTIFICA", target: { kind: "PERIODO", period } })}>Rettifica</button></div></td>
        </tr>)}</tbody></table></div>}
      <h5>Incassi registrati</h5>
      {receipts.length === 0 ? <p className="muted">Nessun incasso registrato per {companyName}.</p> : <div className="responsive-table company-payment-table"><table><thead><tr><th>Data incasso</th><th>Periodo</th><th>Importo</th><th>Modalità e riferimento</th><th>Registrazione</th><th><span className="visually-hidden">Azioni</span></th></tr></thead>
        <tbody>{receipts.map(({ receipt, period }) => <tr key={receipt.entryId} className={receipt.annulled ? "annulled" : undefined}>
          <td>{itDate(receipt.values.paidOn)}</td><td>{periodLabel(period.values)}</td><td><strong>{euro(receipt.values.amountCents)}</strong></td>
          <td>{PAYMENT_METHOD_LABEL[receipt.values.method]}{receipt.values.reference ? <small className="muted">{receipt.values.reference}</small> : null}{receipt.values.notes ? <small className="muted">{receipt.values.notes}</small> : null}</td>
          <td><span className="status-badge">{MANUAL_BADGE}</span>{receipt.annulled ? <span className="status-badge negative">Annullato</span> : null}<small className="muted">{new Date(receipt.createdAt).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })} · <code>{receipt.createdBy}</code>{receipt.revision ? ` · rettificato ${receipt.revision} ${receipt.revision === 1 ? "volta" : "volte"}` : ""}</small></td>
          <td><button className="button secondary compact" type="button" onClick={() => open({ kind: "RETTIFICA", target: { kind: "INCASSO", receipt, period } })}>Rettifica</button></td>
        </tr>)}</tbody></table></div>}
      <div className="button-row"><button className="button secondary compact" type="button" aria-expanded={showLog} onClick={() => setShowLog(!showLog)}>{showLog ? "Nascondi registro" : "Registro delle operazioni"}</button></div>
      {showLog ? <PaymentLog view={view} companyName={companyName} /> : null}
    </>}
  </section>;
}

function PaymentLog({ view, companyName }: { readonly view: PaymentLedgerView; readonly companyName: string }) {
  const kindLabel = (entry: PaymentLedgerEntry) => entry.kind === "PERIODO" ? "Periodo registrato" : entry.kind === "INCASSO" ? "Incasso registrato a mano" : entry.action === "ANNULLA" ? `Annullamento (rettifica ${entry.revision})` : `Correzione (rettifica ${entry.revision})`;
  const describe = (entry: PaymentLedgerEntry) => entry.kind === "PERIODO" ? `${periodLabel(entry.values)} · dovuto ${euro(entry.values.amountDueCents)}` : entry.kind === "INCASSO" ? `${euro(entry.values.amountCents)} del ${itDate(entry.values.paidOn)} · ${PAYMENT_METHOD_LABEL[entry.values.method]}` : `Motivo: ${entry.reason}`;
  return <div className="company-history" aria-label={`Registro dei pagamenti di ${companyName}`}>
    <p className={view.integrity.verified ? "inline-success" : "warning-text"} role="status">{view.integrity.verified ? `Registro dei pagamenti di ${companyName}: ${view.log.length} ${view.log.length === 1 ? "operazione" : "operazioni"}, sequenza completa e impronte coerenti. È un controllo di integrità: rivela modifiche e rimozioni, ma non le impedisce a chi può scrivere direttamente nel database.` : `Registro di ${companyName} NON verificabile (${view.integrity.problems.join(", ")}).`}</p>
    {view.log.length === 0 ? <p className="muted">Nessuna operazione registrata.</p> : <ol className="company-history-list">{view.log.map((entry) => <li key={entry.entryId}>
      <div className="company-history-head"><strong>{new Date(entry.createdAt).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" })}</strong><span>{kindLabel(entry)} · <code>{entry.createdBy}</code></span></div>
      <p className="muted">{describe(entry)}</p>
      {entry.kind === "RETTIFICA" ? <ul>{correctionChanges(entry.previous, entry.next).map(([label, before, after]) => <li key={label}><span>{label}</span><span className="company-history-change">{before} <span aria-hidden="true">→</span><span className="visually-hidden"> diventa </span> <strong>{after}</strong></span></li>)}</ul> : null}
    </li>)}</ol>}
  </div>;
}

/** What a correction changed, field by field, as the owner reads it. */
function correctionChanges(previous: { readonly values: PeriodValues | ReceiptValues; readonly annulled: boolean }, next: { readonly values: PeriodValues | ReceiptValues; readonly annulled: boolean }): readonly (readonly [string, string, string])[] {
  const shown = (key: string, value: unknown): string => value === null || value === undefined || value === "" ? NOT_AVAILABLE : key.endsWith("Cents") ? euro(value as number) : key.endsWith("On") || key.startsWith("period") ? itDate(value as string) : key === "method" ? PAYMENT_METHOD_LABEL[value as PaymentMethod] : String(value);
  const labels: Readonly<Record<string, string>> = { amountDueCents: "Importo dovuto", dueOn: "Scadenza pagamento", notes: "Note", amountCents: "Importo incassato", paidOn: "Data incasso", method: "Modalità", reference: "Riferimento" };
  const before = previous.values as unknown as Record<string, unknown>; const after = next.values as unknown as Record<string, unknown>;
  const rows: (readonly [string, string, string])[] = Object.keys(labels).filter((key) => key in after && before[key] !== after[key]).map((key) => [labels[key], shown(key, before[key]), shown(key, after[key])] as const);
  if (previous.annulled !== next.annulled) rows.push(["Stato", previous.annulled ? "Annullato" : "Valido", next.annulled ? "Annullato" : "Valido"]);
  return rows;
}

function PeriodForm({ tenantId, companyName, contractId, contract, onDone, onCancel }: { readonly tenantId: string; readonly companyName: string; readonly contractId: string; readonly contract: PaymentLedgerView["contract"]; readonly onDone: (message: string) => void; readonly onCancel: () => void }) {
  const [draft, setDraft] = useState({ periodFrom: "", periodTo: "", amount: "", dueOn: "", notes: "" }); const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  const field = (key: keyof typeof draft) => (event: { readonly target: { readonly value: string } }) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined);
    const body = { action: "PERIODO", tenantId, period: { periodFrom: draft.periodFrom, periodTo: draft.periodTo, amountDueCents: parseEuro(draft.amount), dueOn: iso(draft.dueOn), notes: optionalText(draft.notes) } };
    try { await requestJson("/api/access/companies/payments", { method: "POST", body: JSON.stringify(body) }); onDone(`Periodo ${itDate(draft.periodFrom)} – ${itDate(draft.periodTo)} registrato per ${companyName}.`); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  }
  const pid = `per-${tenantId}`;
  return <form className="company-contract-form" onSubmit={(event) => void submit(event)} aria-label={`Nuovo periodo di ${companyName}`}>
    <p className="company-target">Nuovo periodo dovuto per <strong>{companyName}</strong> · contratto <code>{contractId}</code></p>
    <div className="form-grid">
      <div className="form-field"><label className="form-label" htmlFor={`${pid}-from`}>Competenza dal</label><input id={`${pid}-from`} type="date" required value={draft.periodFrom} onChange={field("periodFrom")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${pid}-to`}>Competenza al</label><input id={`${pid}-to`} type="date" required value={draft.periodTo} onChange={field("periodTo")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${pid}-amount`}>Importo dovuto in euro</label><input id={`${pid}-amount`} inputMode="decimal" required value={draft.amount} onChange={field("amount")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${pid}-due`}>Scadenza del pagamento</label><input id={`${pid}-due`} type="date" value={draft.dueOn} onChange={field("dueOn")} /></div>
    </div>
    <div className="form-field"><label className="form-label" htmlFor={`${pid}-notes`}>Note</label><textarea id={`${pid}-notes`} rows={2} maxLength={1000} value={draft.notes} onChange={field("notes")} /></div>
    <p className="muted">Canone del contratto: {contract?.feeCents === null || contract?.feeCents === undefined ? NOT_AVAILABLE : euro(contract.feeCents)}{contract?.billingPeriod ? ` · ${BILLING_PERIOD_LABEL[contract.billingPeriod as BillingPeriod].toLowerCase()}` : ""}. L&apos;importo dovuto va scritto a mano: il sistema non lo calcola. Senza scadenza il periodo non diventa mai «Scaduto».</p>
    <div className="button-row"><button className="button primary compact" type="submit" disabled={pending}>{pending ? "Salvataggio" : `Registra periodo per ${companyName}`}</button><button className="button secondary compact" type="button" onClick={onCancel}>Annulla</button></div>
    {error ? <ErrorState message={error} /> : null}
  </form>;
}

function ReceiptForm({ tenantId, companyName, periods, periodEntryId, onDone, onCancel }: { readonly tenantId: string; readonly companyName: string; readonly periods: readonly PeriodView[]; readonly periodEntryId: string; readonly onDone: (message: string) => void; readonly onCancel: () => void }) {
  // One identifier per opened form: sending it twice (double click, network retry) registers the payment once.
  const [requestId] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState({ periodEntryId, amount: "", paidOn: "", method: "", reference: "", notes: "" }); const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  const [duplicate, setDuplicate] = useState(false); const [confirmDuplicate, setConfirmDuplicate] = useState(false);
  const field = (key: keyof typeof draft) => (event: { readonly target: { readonly value: string } }) => { setDuplicate(false); setConfirmDuplicate(false); setDraft((current) => ({ ...current, [key]: event.target.value })); };
  const period = periods.find((item) => item.entryId === draft.periodEntryId);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined);
    const body = { action: "INCASSO", tenantId, requestId, periodEntryId: draft.periodEntryId, confirmDuplicate, receipt: { amountCents: parseEuro(draft.amount), paidOn: draft.paidOn, method: draft.method, reference: optionalText(draft.reference), notes: optionalText(draft.notes) } };
    try { await requestJson("/api/access/companies/payments", { method: "POST", body: JSON.stringify(body) }); onDone(`Incasso di ${euro(typeof body.receipt.amountCents === "number" ? body.receipt.amountCents : null)} registrato a mano per ${companyName}.`); }
    catch (cause) { const failure = toUiError(cause); setDuplicate(failure.code === "ACCESS_PAYMENT_DUPLICATE"); setError(failure.message); } finally { setPending(false); }
  }
  const rid = `inc-${tenantId}`;
  return <form className="company-contract-form" onSubmit={(event) => void submit(event)} aria-label={`Incasso di ${companyName}`}>
    <p className="company-target">Incasso ricevuto da <strong>{companyName}</strong> <span className="status-badge">{MANUAL_BADGE}</span></p>
    <div className="form-grid">
      <div className="form-field"><label className="form-label" htmlFor={`${rid}-period`}>Periodo di competenza</label><select id={`${rid}-period`} required value={draft.periodEntryId} onChange={field("periodEntryId")}>{periods.map((item) => <option key={item.entryId} value={item.entryId}>{periodLabel(item.values)} · saldo {euro(item.balanceCents)}</option>)}</select></div>
      <div className="form-field"><label className="form-label" htmlFor={`${rid}-amount`}>Importo incassato in euro</label><input id={`${rid}-amount`} inputMode="decimal" required value={draft.amount} onChange={field("amount")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${rid}-date`}>Data dell&apos;incasso</label><input id={`${rid}-date`} type="date" required value={draft.paidOn} onChange={field("paidOn")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${rid}-method`}>Modalità</label><select id={`${rid}-method`} required value={draft.method} onChange={field("method")}><option value="">Scegli</option>{(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((item) => <option key={item} value={item}>{PAYMENT_METHOD_LABEL[item]}</option>)}</select></div>
      <div className="form-field"><label className="form-label" htmlFor={`${rid}-reference`}>Riferimento (CRO, numero, causale)</label><input id={`${rid}-reference`} maxLength={120} value={draft.reference} onChange={field("reference")} /></div>
    </div>
    <div className="form-field"><label className="form-label" htmlFor={`${rid}-notes`}>Note</label><textarea id={`${rid}-notes`} rows={2} maxLength={1000} value={draft.notes} onChange={field("notes")} /></div>
    <p className="muted">{period ? `Dovuto ${euro(period.dueCents)}, già incassato ${euro(period.paidCents)}. ` : ""}La registrazione resta manuale: non verifica l&apos;accredito in banca e non cambia lo stato dell&apos;azienda.</p>
    {duplicate ? <label className="check-field"><input type="checkbox" checked={confirmDuplicate} onChange={(event) => setConfirmDuplicate(event.target.checked)} /> Confermo che è un secondo pagamento distinto per {companyName}</label> : null}
    <div className="button-row"><button className="button primary compact" type="submit" disabled={pending || (duplicate && !confirmDuplicate)}>{pending ? "Salvataggio" : `Registra incasso per ${companyName}`}</button><button className="button secondary compact" type="button" onClick={onCancel}>Annulla</button></div>
    {error ? <ErrorState message={error} /> : null}
  </form>;
}

function CorrectionForm({ tenantId, companyName, target, onDone, onCancel }: { readonly tenantId: string; readonly companyName: string; readonly target: PaymentTarget; readonly onDone: (message: string) => void; readonly onCancel: () => void }) {
  const isPeriod = target.kind === "PERIODO";
  const entry = isPeriod ? target.period : target.receipt;
  const period = isPeriod ? target.period.values : null; const receipt = isPeriod ? null : target.receipt.values;
  const [action, setAction] = useState<"CORREGGI" | "ANNULLA">("CORREGGI");
  const [draft, setDraft] = useState({ amount: euroInput(period ? period.amountDueCents : receipt?.amountCents), date: (period ? period.dueOn : receipt?.paidOn) ?? "", method: receipt?.method ?? "", reference: receipt?.reference ?? "", notes: (period ? period.notes : receipt?.notes) ?? "", reason: "" });
  const [pending, setPending] = useState(false); const [error, setError] = useState<string>();
  const field = (key: keyof typeof draft) => (event: { readonly target: { readonly value: string } }) => setDraft((current) => ({ ...current, [key]: event.target.value }));
  const what = isPeriod ? `del periodo ${periodLabel(target.period.values)}` : `dell'incasso del ${itDate(target.receipt.values.paidOn)} (${euro(target.receipt.values.amountCents)})`;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setPending(true); setError(undefined);
    const values = action === "ANNULLA" ? undefined : isPeriod ? { amountDueCents: parseEuro(draft.amount), dueOn: iso(draft.date), notes: optionalText(draft.notes) } : { amountCents: parseEuro(draft.amount), paidOn: draft.date, method: draft.method, reference: optionalText(draft.reference), notes: optionalText(draft.notes) };
    const body = { action: "RETTIFICA", correction: action, tenantId, targetEntryId: entry.entryId, expectedRevision: entry.revision, reason: draft.reason, values };
    try { await requestJson("/api/access/companies/payments", { method: "POST", body: JSON.stringify(body) }); onDone(`${action === "ANNULLA" ? "Annullamento" : "Correzione"} ${what} registrata per ${companyName}.`); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  }
  const cid = `ret-${tenantId}`;
  return <form className="company-contract-form" onSubmit={(event) => void submit(event)} aria-label={`Rettifica per ${companyName}`}>
    <p className="company-target">Rettifica {what} di <strong>{companyName}</strong>{entry.annulled ? " · oggi annullato" : ""}</p>
    <div className="form-field"><span className="form-label">Operazione</span><div className="button-row" role="radiogroup" aria-label="Operazione">
      <label className="check-field"><input type="radio" name={`${cid}-action`} checked={action === "CORREGGI"} onChange={() => setAction("CORREGGI")} /> {entry.annulled ? "Ripristina con questi valori" : "Correggi i valori"}</label>
      {entry.annulled ? null : <label className="check-field"><input type="radio" name={`${cid}-action`} checked={action === "ANNULLA"} onChange={() => setAction("ANNULLA")} /> Annulla la registrazione</label>}
    </div></div>
    {action === "CORREGGI" ? <div className="form-grid">
      <div className="form-field"><label className="form-label" htmlFor={`${cid}-amount`}>{isPeriod ? "Importo dovuto in euro" : "Importo incassato in euro"}</label><input id={`${cid}-amount`} inputMode="decimal" required value={draft.amount} onChange={field("amount")} /></div>
      <div className="form-field"><label className="form-label" htmlFor={`${cid}-date`}>{isPeriod ? "Scadenza del pagamento" : "Data dell'incasso"}</label><input id={`${cid}-date`} type="date" required={!isPeriod} value={draft.date} onChange={field("date")} /></div>
      {isPeriod ? null : <div className="form-field"><label className="form-label" htmlFor={`${cid}-method`}>Modalità</label><select id={`${cid}-method`} required value={draft.method} onChange={field("method")}><option value="">Scegli</option>{(Object.keys(PAYMENT_METHOD_LABEL) as PaymentMethod[]).map((item) => <option key={item} value={item}>{PAYMENT_METHOD_LABEL[item]}</option>)}</select></div>}
      {isPeriod ? null : <div className="form-field"><label className="form-label" htmlFor={`${cid}-reference`}>Riferimento</label><input id={`${cid}-reference`} maxLength={120} value={draft.reference} onChange={field("reference")} /></div>}
      <div className="form-field"><label className="form-label" htmlFor={`${cid}-notes`}>Note</label><input id={`${cid}-notes`} maxLength={1000} value={draft.notes} onChange={field("notes")} /></div>
    </div> : <p className="muted">L&apos;annullamento non cancella nulla: la registrazione resta nel registro con il motivo e non conta più nei totali.{isPeriod ? " Un periodo con incassi validi non si annulla: annulla prima gli incassi." : ""}</p>}
    {isPeriod && action === "CORREGGI" ? <p className="muted">Il periodo di competenza non si cambia: per un periodo sbagliato annullalo e registrane uno nuovo.</p> : null}
    <div className="form-field"><label className="form-label" htmlFor={`${cid}-reason`}>Motivo della rettifica</label><textarea id={`${cid}-reason`} rows={2} required minLength={3} maxLength={500} value={draft.reason} onChange={field("reason")} /></div>
    <div className="button-row"><button className="button primary compact" type="submit" disabled={pending}>{pending ? "Salvataggio" : `Registra rettifica per ${companyName}`}</button><button className="button secondary compact" type="button" onClick={onCancel}>Annulla</button></div>
    {error ? <ErrorState message={error} /> : null}
  </form>;
}

function Team({ selfUserId, authority }: { readonly selfUserId: string; readonly authority: Authority }) {
  const [accounts, setAccounts] = useState<readonly Account[] | null>(null); const [error, setError] = useState<string>();
  const load = useCallback(() => requestJson<{ readonly accounts: readonly Account[] }>("/api/access/team").then((response) => setAccounts(response.accounts), (cause) => setError(errorText(cause))), []);
  useEffect(() => { void load(); }, [load]);
  return <>
    <section className="ui-card"><NewAccountForm title="Nuovo accesso" team={accounts ?? []} authority={authority} onCreated={() => void load()} /></section>
    <section className="ui-card"><div className="card-heading"><h3>{authority.scope === "BRANCH" ? "Il tuo ramo" : "La tua squadra"}</h3></div>
      <p className="muted">{authority.scope === "BRANCH" ? "Vedi te stesso e le persone che lavorano sotto di te. Puoi gestire solo i ruoli sotto il tuo." : "Ogni accesso entra subito nella catena sotto il responsabile scelto. Limiti e CTE di ogni ramo si regolano da Catena e CTE."}</p>
      {error ? <ErrorState message={error} /> : accounts === null ? <LoadingState label="Caricamento squadra" /> : <AccountList accounts={accounts} selfUserId={selfUserId} authority={authority} onChanged={() => void load()} />}
    </section>
  </>;
}

function ChangePassword() {
  const [current, setCurrent] = useState(""); const [next, setNext] = useState(""); const [repeat, setRepeat] = useState("");
  const [pending, setPending] = useState(false); const [error, setError] = useState<string>(); const [message, setMessage] = useState<string>();
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(undefined); setMessage(undefined);
    if (next !== repeat) { setError("Le due password nuove non coincidono."); return; }
    setPending(true);
    try { await requestJson("/api/access/password", { method: "POST", body: JSON.stringify({ currentPassword: current, newPassword: next }) }); setMessage("Password cambiata."); setCurrent(""); setNext(""); setRepeat(""); }
    catch (cause) { setError(errorText(cause)); } finally { setPending(false); }
  }
  return <section className="ui-card"><form onSubmit={(event) => void submit(event)}>
    <div className="card-heading"><h3>Cambia la tua password</h3><button className="button primary" type="submit" disabled={pending}>{pending ? "Salvataggio" : "Cambia password"}</button></div>
    <div className="form-grid">
      <div className="form-field"><label className="form-label" htmlFor="password-current">Password attuale</label><PasswordInput id="password-current" autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} required /></div>
      <div className="form-field"><label className="form-label" htmlFor="password-new">Nuova password</label><PasswordInput id="password-new" autoComplete="new-password" value={next} onChange={(event) => setNext(event.target.value)} required minLength={10} /></div>
      <div className="form-field"><label className="form-label" htmlFor="password-repeat">Ripeti la nuova password</label><PasswordInput id="password-repeat" autoComplete="new-password" value={repeat} onChange={(event) => setRepeat(event.target.value)} required minLength={10} /></div>
    </div>
    {error ? <ErrorState message={error} /> : null}{message ? <p className="inline-success" role="status">{message}</p> : null}
  </form></section>;
}

export default function AccessPanel() {
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null); const [error, setError] = useState<string>();
  useEffect(() => { requestJson<Capabilities>("/api/access/capabilities").then(setCapabilities, (cause) => setError(errorText(cause))); }, []);
  if (error) return <ErrorState message={error} />;
  if (!capabilities) return <LoadingState label="Caricamento accessi" />;
  const branch = capabilities.teamScope === "BRANCH";
  const authority: Authority = branch ? { scope: "BRANCH", levels: capabilities.manageableLevels ?? [], selfUserId: capabilities.userId } : COMPANY_AUTHORITY;
  const detail = capabilities.platformOwner ? "Crea le aziende clienti e il loro amministratore, gestisci contratti, pagamenti e accessi. Ogni azienda crea poi gli accessi della propria squadra." : branch ? `Crei e gestisci gli accessi del tuo ramo: ${authority.levels.map((item) => LEVEL_LABEL[item].toLowerCase()).join(" e ")}.` : capabilities.teamManager ? "Crei gli accessi per direttori, area manager, agenti e sub-agenti della tua azienda, ognuno sotto il suo responsabile." : "Gestisci la tua password.";
  return <div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">{capabilities.platformOwner ? "CONTROL ROOM" : "ACCESSI"}</p><h2>{capabilities.platformOwner ? "Aziende" : branch ? "Il tuo ramo" : capabilities.teamManager ? "Squadra e accessi" : "Il tuo accesso"}</h2><p className="section-detail">{detail}</p></div></div>
    {capabilities.platformOwner ? <Companies /> : capabilities.teamManager && authority.levels.length ? <Team selfUserId={capabilities.userId} authority={authority} /> : null}
    <ChangePassword />
  </div>;
}
