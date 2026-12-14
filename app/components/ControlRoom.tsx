"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ErrorState, LoadingState } from "./UiStates";
import OfficialDataPanel, { type ControlRoomOfficialModel, type OfficialDataShared } from "./OfficialDataPanel";
import OfficialArchivesPanel, { type ControlRoomArchivesModel } from "./OfficialArchivesPanel";
import ArchiveCleanupPanel from "./ArchiveCleanupPanel";
import { requestJson, toUiError } from "../lib/ui/client";
import { groupOfficialIssues, issueCounts, ISSUE_LEVEL_LABEL, pendingUpdates, periodName, type IssueGroup, type IssueLevel } from "../lib/ui/control-room";
import type { CompanyManagementSummary } from "../lib/access/company-subscription";
import type { ReadinessModel, VerifiedContextModel } from "../lib/ui/models";
import type { CoverageReport } from "../lib/official-monitor/coverage";
import type { OfficialDataOverview } from "../lib/official-monitor/service-overview";

/**
 * Control Room semplificata (Tony 14/12/2026). Four sections for the platform owner: Riepilogo, Aziende, Dati ufficiali,
 * Manutenzione. Only what the server returns is shown: no state is invented, nothing is recalculated or written by these screens.
 * The technical data (runtime, readiness, identifiers, complete service reports) stay one click away in expandable panels.
 */
export type ControlRoomSection = "dashboard" | "access" | "official" | "system";

const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" }) : "—";
const message = (cause: unknown) => { const safe = toUiError(cause); return `${safe.message} (codice ${safe.code})`; };
const LEVEL_TONE: Readonly<Record<IssueLevel, string>> = { URGENT: "negative", CHECK: "warning", INFO: "" };

type Load<T> = { readonly value: T | null; readonly error: string | null; readonly loading: boolean };
function useJson<T>(url: string, enabled = true): Load<T> & { readonly reload: (quiet?: boolean) => Promise<void> } {
  const [state, setState] = useState<Load<T>>({ value: null, error: null, loading: enabled });
  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setState((current) => ({ ...current, loading: true, error: null }));
    try { const value = await requestJson<T>(url); setState({ value, error: null, loading: false }); }
    catch (cause) { setState((current) => quiet ? { ...current, loading: false } : { value: current.value, error: message(cause), loading: false }); }
  }, [url]);
  useEffect(() => { if (enabled) void reload(); }, [enabled, reload]);
  return { ...state, reload };
}

type CompanyRow = { readonly tenantId: string; readonly name: string; readonly management?: CompanyManagementSummary };
type TablesAlert = { readonly code: string; readonly year: number; readonly title: string };

function StatusPill({ level, children }: { readonly level: IssueLevel | "OK"; readonly children: ReactNode }) {
  return <span className={`status-badge ${level === "OK" ? "positive" : LEVEL_TONE[level]}`}>{children}</span>;
}

function worstLevel(groups: readonly IssueGroup[]): IssueLevel | "OK" {
  if (groups.some((group) => group.level === "URGENT")) return "URGENT";
  if (groups.some((group) => group.level === "CHECK")) return "CHECK";
  return "OK";
}
const levelText = (level: IssueLevel | "OK") => level === "OK" ? "In ordine" : ISSUE_LEVEL_LABEL[level];

/** One card per problem: source, period, what is wrong, what to do; the original messages stay in the details. */
function IssueCard({ group }: { readonly group: IssueGroup }) {
  return <article className={`cr-issue cr-issue-${group.level.toLowerCase()}`}>
    <header><StatusPill level={group.level}>{ISSUE_LEVEL_LABEL[group.level]}</StatusPill><span className="cr-issue-source">{group.source}</span></header>
    <h4>{group.title}</h4>
    <dl className="cr-issue-facts">
      {group.periodLabel ? <div><dt>Periodo</dt><dd>{group.periodLabel}</dd></div> : null}
      {group.companies.length ? <div><dt>Archivi interessati</dt><dd>{group.companies.join(", ")}</dd></div> : null}
      <div><dt>Problema</dt><dd>{group.problem}</dd></div>
      <div><dt>Azione</dt><dd>{group.action}{group.link ? <> <a href={group.link} target="_blank" rel="noreferrer">Fonte ufficiale</a></> : null}</dd></div>
    </dl>
    {group.details.length > 1 || group.details[0] !== group.problem ? <details className="cr-more"><summary>Dettagli ({group.details.length} {group.details.length === 1 ? "segnalazione" : "segnalazioni"} originali)</summary><ul className="plain-list">{group.details.map((detail) => <li key={detail}>{detail}</li>)}</ul></details> : null}
  </article>;
}

type SourceCard = { readonly source: string; readonly name: string; readonly level: IssueLevel | "OK"; readonly read: string; readonly approved: string; readonly usable: string };
/** Read, approved and usable are three different facts: each comes from its own server field, never deduced from another. */
function sourceCards(overview: OfficialDataOverview | null, coverage: CoverageReport | null, groups: readonly IssueGroup[]): readonly SourceCard[] {
  const levelOf = (source: string) => worstLevel(groups.filter((group) => group.source === source));
  const lastRead = (source: "GME" | "ARERA" | "TERNA") => {
    const status = overview?.sources.find((item) => item.source === source);
    if (!status) return "Non disponibile";
    return status.lastRun ? `${when(status.lastRun.startedAt)} · ${status.lastRun.outcomeLabel.toLowerCase()}${status.lastRun.mode === "DRY_RUN" ? " (prova)" : ""}` : "Mai letto dal servizio";
  };
  const months = overview?.gme ?? [];
  const approvedMonths = months.filter((month) => month.used.some((item) => item.status === "IN_USE")).length;
  const usableMonths = months.filter((month) => month.used.length > 0 && month.used.every((item) => item.status === "IN_USE")).length;
  const gme: SourceCard = {
    source: "GME", name: "GME · PUN", level: levelOf("GME"), read: lastRead("GME"),
    approved: overview ? `${approvedMonths} mesi su ${months.length} con PUN approvato` : "Non disponibile",
    usable: overview ? `${usableMonths} mesi su ${months.length} per tutti gli archivi` : "Non disponibile",
  };
  const archiveCard = (source: "ARERA" | "TERNA" | "ADM", name: string): SourceCard => {
    const components = coverage?.archives.find((archive) => archive.source === source)?.components ?? [];
    const present = components.filter((component) => component.lastAvailable !== null);
    const last = present.map((component) => component.lastAvailable as string).sort().at(-1);
    const complete = components.filter((component) => component.issues.every((issue) => issue.severity === "INFO")).length;
    return {
      source, name, level: levelOf(source),
      read: source === "ADM" ? "Nessuna lettura automatica: verifica manuale" : lastRead(source),
      approved: coverage ? `${present.length} voci su ${components.length} in archivio${last ? `, fino a ${periodName(last)}` : ""}` : "Non disponibile",
      usable: coverage ? `${complete} voci su ${components.length} complete nei periodi attesi` : "Non disponibile",
    };
  };
  return [gme, archiveCard("ARERA", "ARERA · tariffe e oneri"), archiveCard("TERNA", "Terna · dispacciamento e capacità"), archiveCard("ADM", "ADM · accise")];
}

function SourceCards({ cards }: { readonly cards: readonly SourceCard[] }) {
  return <div className="cr-sources">{cards.map((card) => <article key={card.source} className="cr-source">
    <header><strong>{card.name}</strong><StatusPill level={card.level}>{levelText(card.level)}</StatusPill></header>
    <dl>
      <div><dt>Letto</dt><dd>{card.read}</dd></div>
      <div><dt>Approvato</dt><dd>{card.approved}</dd></div>
      <div><dt>Utilizzabile</dt><dd>{card.usable}</dd></div>
    </dl>
  </article>)}</div>;
}

/** PUN month by month, the same three facts: read by the service, approved in an archive, usable for every archive. */
function GmeMonths({ overview }: { readonly overview: OfficialDataOverview }) {
  return <div className="responsive-table"><table className="cr-table"><caption>PUN mese per mese (finestra operativa)</caption><thead><tr><th>Mese</th><th>Letto dal servizio</th><th>Approvato</th><th>Utilizzabile</th></tr></thead><tbody>
    {overview.gme.map((month) => {
      const inUse = month.used.filter((item) => item.status === "IN_USE");
      const missing = month.used.filter((item) => item.status !== "IN_USE");
      const read = month.acquired ? (month.acquired.bands.validated || month.acquired.monthly.validated ? `Letto e validato${month.acquired.mode === "DRY_RUN" ? " (prova)" : ""}` : "Letto, non validato") : month.reference ? "Verificato dall'audit settimanale" : "Non letto";
      return <tr key={month.month}><td>{month.label}</td><td>{read}</td>
        <td>{inUse.length === 0 ? <StatusPill level="URGENT">No</StatusPill> : inUse.length === month.used.length ? "Sì" : `In ${inUse.length} archivi su ${month.used.length}`}</td>
        <td>{missing.length === 0 ? <StatusPill level="OK">Sì</StatusPill> : <span>No per: {missing.map((item) => item.label).join(", ")}</span>}</td></tr>;
    })}
  </tbody></table></div>;
}

const LEGEND = "Letto: scaricato e controllato dal servizio. Approvato: presente in archivio con approvazione. Utilizzabile: disponibile alle simulazioni per tutti i periodi attesi. Un valore arrivato al termine del suo periodo non è errato: serve solo il periodo successivo.";

/** Riepilogo of the Control Room: companies, operational state, relevant problems and what needs an intervention. */
export function ControlRoomSummary({ context, readiness, readinessState, onOpen }: { readonly context: VerifiedContextModel | null; readonly readiness: ReadinessModel | null; readonly readinessState: "loading" | "ready" | "error"; readonly onOpen: (section: ControlRoomSection) => void }) {
  const official = useJson<ControlRoomOfficialModel>("/api/system/official-data");
  const archives = useJson<ControlRoomArchivesModel>("/api/system/control-room");
  const tables = useJson<{ readonly alerts: readonly TablesAlert[] }>("/api/system/official-tables");
  const companies = useJson<{ readonly companies: readonly CompanyRow[] }>("/api/access/companies");
  const overview = official.value?.overview ?? null;
  // The route returns the CoverageReport of computeCoverage; the panel keeps its own looser copy of the shape.
  const coverage = (archives.value?.coverage ?? null) as CoverageReport | null;
  const groups = groupOfficialIssues(overview, coverage);
  const counts = issueCounts(groups);
  const pending = archives.value ? pendingUpdates(archives.value.archives, archives.value.documents) : null;
  const pendingCount = pending ? pending.publishable.size + pending.openAlerts.length : null;
  const list = companies.value?.companies ?? null;
  const suspended = list?.filter((company) => company.management?.operational.status === "SUSPENDED").length ?? 0;
  const overLimit = list?.filter((company) => { const m = company.management; return Boolean(m && [m.agents, m.subAgents].some((seat) => seat.limit !== null && seat.active > seat.limit)); }) ?? [];
  const noAdmin = list?.filter((company) => company.management && !company.management.administrators.some((admin) => admin.status === "ACTIVE")) ?? [];
  const officialLevel: IssueLevel | "OK" = counts.URGENT ? "URGENT" : counts.CHECK ? "CHECK" : "OK";
  const loadingOfficial = official.loading || archives.loading;

  type Todo = { readonly key: string; readonly level: IssueLevel; readonly text: string; readonly detail: string; readonly section: ControlRoomSection };
  const todo: Todo[] = [];
  if (pendingCount) todo.push({ key: "pending", level: "URGENT", text: `${pendingCount} ${pendingCount === 1 ? "aggiornamento ufficiale da completare" : "aggiornamenti ufficiali da completare"}`, detail: "Documenti da caricare, confermare o pubblicare", section: "official" });
  if (tables.value?.alerts.length) todo.push({ key: "tables", level: "URGENT", text: `${tables.value.alerts.length} ${tables.value.alerts.length === 1 ? "tabella ARERA da caricare" : "tabelle ARERA da caricare"}`, detail: tables.value.alerts.map((alert) => `${alert.title} ${alert.year}`).join(", "), section: "official" });
  // The ARERA tables to upload are already one line above: the coverage card that points to the same upload is not repeated.
  const tablesPending = Boolean(tables.value?.alerts.length);
  for (const group of groups.filter((item) => item.level !== "INFO" && !(tablesPending && item.action.includes("Tabelle ARERA da caricare")))) todo.push({ key: group.key, level: group.level, text: group.title, detail: [group.source, group.periodLabel].filter(Boolean).join(" · "), section: "official" });
  for (const company of overLimit) todo.push({ key: `seat-${company.tenantId}`, level: "CHECK", text: `${company.name}: accessi oltre il limite del contratto`, detail: "Nessuno viene sospeso automaticamente", section: "access" });
  for (const company of noAdmin) todo.push({ key: `admin-${company.tenantId}`, level: "CHECK", text: `${company.name}: nessun amministratore attivo`, detail: "L'azienda non può gestire la propria squadra", section: "access" });
  const shown = todo.slice(0, 8);

  return <div className="content-stack control-room">
    <div className="section-header"><div><p className="eyebrow">CONTROL ROOM</p><h2>Riepilogo</h2><p className="section-detail">Aziende clienti, stato dei dati ufficiali e attività che richiedono un tuo intervento.</p></div></div>
    <div className="cr-kpis">
      <button type="button" className="cr-kpi" onClick={() => onOpen("access")}><span>Aziende clienti</span><strong>{list ? list.length : companies.error ? "—" : "…"}</strong><small>{list ? (suspended ? `${list.length - suspended} attive · ${suspended} sospese` : "Tutte attive") : companies.error ? "Elenco non disponibile" : "Caricamento"}</small></button>
      <button type="button" className={`cr-kpi cr-kpi-${officialLevel.toLowerCase()}`} onClick={() => onOpen("official")}><span>Dati ufficiali</span><strong>{loadingOfficial ? "…" : official.error && archives.error ? "—" : levelText(officialLevel)}</strong><small>{loadingOfficial ? "Lettura in corso" : official.error && archives.error ? "Stato non disponibile" : counts.URGENT || counts.CHECK ? [counts.URGENT ? `${counts.URGENT} da risolvere` : "", counts.CHECK ? `${counts.CHECK} da verificare` : ""].filter(Boolean).join(" · ") : "Nessun problema rilevato"}</small></button>
      <button type="button" className={`cr-kpi${pendingCount ? " cr-kpi-urgent" : ""}`} onClick={() => onOpen("official")}><span>Aggiornamenti da completare</span><strong>{pendingCount ?? (archives.error ? "—" : "…")}</strong><small>{pendingCount === null ? (archives.error ? "Non disponibile" : "Caricamento") : pendingCount ? "Richiedono la tua conferma" : "Nessuno"}</small></button>
      <button type="button" className="cr-kpi" onClick={() => onOpen("official")}><span>Lettura automatica</span><strong>{overview ? (overview.service.publicationActive ? "Pubblicazione" : overview.service.runs ? "Modalità prova" : "Mai eseguita") : official.error ? "—" : "…"}</strong><small>{overview ? (overview.service.lastRunAt ? `Ultima esecuzione ${when(overview.service.lastRunAt)}` : "Nessuna esecuzione registrata") : official.error ? "Non disponibile" : "Caricamento"}</small></button>
    </div>

    <section className="ui-card">
      <div className="card-heading"><div><h3>Richiede intervento</h3><p>Una riga per ogni problema effettivo, dalla più urgente.</p></div></div>
      {loadingOfficial && !todo.length ? <LoadingState label="Lettura dello stato" /> : null}
      {!loadingOfficial && !todo.length && !official.error && !archives.error ? <p className="notice-card"><span>Nessuna attività richiede intervento.</span></p> : null}
      {official.error && archives.error ? <ErrorState message={`Stato dei dati ufficiali non disponibile: ${official.error}`} onRetry={() => { void official.reload(); void archives.reload(); }} /> : null}
      {shown.length ? <ul className="cr-todo">{shown.map((item) => <li key={item.key}><StatusPill level={item.level}>{ISSUE_LEVEL_LABEL[item.level]}</StatusPill><div><strong>{item.text}</strong>{item.detail ? <small>{item.detail}</small> : null}</div><button type="button" className="button secondary compact" onClick={() => onOpen(item.section)}>Apri</button></li>)}</ul> : null}
      {todo.length > shown.length ? <p className="muted">Altre {todo.length - shown.length} segnalazioni in <button type="button" className="cr-link" onClick={() => onOpen("official")}>Dati ufficiali</button>.</p> : null}
    </section>

    <section className="ui-card">
      <div className="card-heading"><div><h3>Aziende</h3></div><button type="button" className="button secondary compact" onClick={() => onOpen("access")}>Gestisci aziende</button></div>
      {companies.error ? <ErrorState message={companies.error} onRetry={() => void companies.reload()} /> : !list ? <LoadingState label="Caricamento aziende" /> : list.length === 0 ? <p className="muted">Nessuna azienda cliente registrata.</p> : <div className="responsive-table"><table className="cr-table"><thead><tr><th>Azienda</th><th>Stato</th><th>Amministratore</th><th>Agenti attivi</th><th>Subagenti attivi</th></tr></thead><tbody>
        {list.map((company) => { const m = company.management; const admin = m?.administrators.find((item) => item.status === "ACTIVE"); const seat = (value: CompanyManagementSummary["agents"] | undefined) => value ? `${value.active}${value.limit !== null ? ` su ${value.limit}` : ""}` : "Non disponibile"; return <tr key={company.tenantId}><td><strong>{company.name}</strong></td><td>{m ? <span className={m.operational.status === "SUSPENDED" ? "status-badge negative" : "status-badge positive"}>{m.operational.status === "SUSPENDED" ? "Sospesa" : "Attiva"}</span> : "Non disponibile"}</td><td>{admin?.displayName ?? (m ? "Nessuno attivo" : "Non disponibile")}</td><td>{seat(m?.agents)}</td><td>{seat(m?.subAgents)}</td></tr>; })}
      </tbody></table></div>}
    </section>

    <details className="ui-card cr-technical">
      <summary>Dettagli tecnici</summary>
      <div className="data-list">
        {[["Stato applicazione", readinessState === "loading" ? "Verifica in corso" : readiness?.readiness ? "Pronta" : "Non pronta"], ["Ambiente", readiness?.runtimeMode ?? context?.runtimeMode ?? "Non disponibile"], ["Archivio dati", readiness ? (readiness.persistenceAdapterConfigured ? "Configurato" : "Non configurato") : "Non disponibile"], ["Compatibilità schema", readiness ? (readiness.schemaCompatibility ? "Compatibile" : "Non compatibile") : "Non disponibile"], ["Sessione", context?.authenticated ? "Verificata dal server" : "Non autenticata"], ["Ruolo", context?.role ?? "Non disponibile"], ["Tenant", context?.tenantId ?? "Non disponibile"], ["Utente", context?.principalId ?? "Non disponibile"]].map(([label, value]) => <div className="data-line" key={label}><span>{label}</span><strong>{value}</strong></div>)}
      </div>
    </details>
  </div>;
}

/**
 * Dati ufficiali: per source what is read, approved and usable; one card per real problem; the updates to complete; the commands
 * to read the sources; every complete report, archive and audit in the technical details.
 */
export function ControlRoomOfficialData({ requiredTables, refresh, sourcesCheck, savedValues }: { readonly requiredTables: ReactNode; readonly refresh: ReactNode; readonly sourcesCheck: ReactNode; readonly savedValues: ReactNode }) {
  const official = useJson<ControlRoomOfficialModel>("/api/system/official-data");
  const archives = useJson<ControlRoomArchivesModel>("/api/system/control-room");
  const overview = official.value?.overview ?? null;
  // The route returns the CoverageReport of computeCoverage; the panel keeps its own looser copy of the shape.
  const coverage = (archives.value?.coverage ?? null) as CoverageReport | null;
  const groups = groupOfficialIssues(overview, coverage);
  const relevant = groups.filter((group) => group.level !== "INFO");
  const informative = groups.filter((group) => group.level === "INFO");
  const shared: OfficialDataShared = { model: official.value, error: official.error, loading: official.loading, reload: official.reload };
  const reloadArchives = useCallback(async () => { await archives.reload(true); }, [archives]);
  const loading = official.loading || archives.loading;
  const reloadAll = () => { void official.reload(); void archives.reload(); };

  return <div className="content-stack control-room">
    <div className="section-header"><div><p className="eyebrow">CONTROL ROOM</p><h2>Dati ufficiali</h2><p className="section-detail">GME, ARERA, Terna e ADM: cosa è stato letto, cosa è approvato e cosa possono usare le simulazioni.</p></div><button type="button" className="button secondary" disabled={loading} onClick={reloadAll}>{loading ? "Lettura…" : "Ricarica"}</button></div>
    {official.error ? <ErrorState message={`Rapporti del servizio non disponibili: ${official.error}`} onRetry={() => void official.reload()} /> : null}
    {archives.error ? <ErrorState message={`Archivi ufficiali non disponibili: ${archives.error}`} onRetry={() => void archives.reload()} /> : null}
    {archives.value?.coverageError ? <ErrorState message={archives.value.coverageError} /> : null}

    <section className="ui-card">
      <div className="card-heading"><div><h3>Stato per fonte</h3><p>{LEGEND}</p></div></div>
      {loading && !overview && !coverage ? <LoadingState label="Lettura dello stato delle fonti" /> : <SourceCards cards={sourceCards(overview, coverage, groups)} />}
      {overview ? <details className="cr-more"><summary>PUN mese per mese</summary><GmeMonths overview={overview} /></details> : null}
    </section>

    <section className="ui-card">
      <div className="card-heading"><div><h3>Problemi da risolvere</h3><p>Una sola segnalazione per problema: i mesi e gli archivi interessati sono riuniti nella stessa scheda.</p></div></div>
      {loading && !groups.length ? <LoadingState label="Lettura delle segnalazioni" /> : null}
      {!loading && !relevant.length && !(official.error && archives.error) ? <p className="notice-card"><span>Nessun problema da risolvere nei dati ufficiali.</span></p> : null}
      {relevant.length ? <div className="cr-issues">{relevant.map((group) => <IssueCard key={group.key} group={group} />)}</div> : null}
      {informative.length ? <details className="cr-more"><summary>Avvisi informativi ({informative.length})</summary><div className="cr-issues">{informative.map((group) => <IssueCard key={group.key} group={group} />)}</div></details> : null}
    </section>

    {requiredTables}
    <OfficialArchivesPanel shared={{ model: archives.value, reload: reloadArchives }} compact />

    <section className="ui-card">
      <div className="card-heading"><div><h3>Aggiorna i dati ufficiali</h3><p>Due modi, con effetti diversi: leggi tu ora le fonti, oppure scarica e salva subito i valori per tutte le aziende.</p></div></div>
      <h4>Lettura automatica delle fonti</h4>
      <OfficialDataPanel shared={shared} part="commands" />
      <details className="cr-more"><summary>Scarica e salva subito per tutte le aziende</summary>{refresh}</details>
    </section>

    <details className="ui-card cr-technical">
      <summary>Dettagli tecnici, rapporti completi e audit</summary>
      <div className="content-stack">
        <OfficialDataPanel shared={shared} part="details" />
        {sourcesCheck}
        {savedValues}
      </div>
    </details>
  </div>;
}

/** Manutenzione: system state in plain words, technical data on request, and the «Bonifica archivi» (execution stays disabled). */
export function ControlRoomMaintenance({ context, readiness, onReload }: { readonly context: VerifiedContextModel | null; readonly readiness: ReadinessModel | null; readonly onReload: () => void }) {
  return <div className="content-stack control-room">
    <div className="section-header"><div><p className="eyebrow">CONTROL ROOM</p><h2>Manutenzione</h2><p className="section-detail">Stato del sistema e pulizia controllata degli archivi.</p></div></div>
    <section className="ui-card">
      <div className="card-heading"><div><h3>Stato del sistema</h3></div><button className="button secondary compact" type="button" onClick={onReload}>Ricontrolla</button></div>
      <div className="cr-sources">
        <article className="cr-source"><header><strong>Applicazione</strong><StatusPill level={readiness?.readiness ? "OK" : "URGENT"}>{readiness ? (readiness.readiness ? "Pronta" : "Non pronta") : "Non disponibile"}</StatusPill></header><dl><div><dt>Accesso</dt><dd>{context?.authenticated ? "Sessione verificata" : "Non autenticato"}</dd></div></dl></article>
        <article className="cr-source"><header><strong>Archivio dati</strong><StatusPill level={readiness?.persistenceAdapterConfigured && readiness.schemaCompatibility ? "OK" : "URGENT"}>{readiness ? (readiness.persistenceAdapterConfigured ? (readiness.schemaCompatibility ? "Collegato" : "Schema non compatibile") : "Non configurato") : "Non disponibile"}</StatusPill></header><dl><div><dt>Ambiente</dt><dd>{readiness?.runtimeMode === "production" ? "Produzione" : readiness?.runtimeMode === "local" ? "Locale" : readiness?.runtimeMode ?? "Non disponibile"}</dd></div></dl></article>
      </div>
      <details className="cr-more"><summary>Dati tecnici</summary><div className="data-list">{[["Runtime", readiness?.runtimeMode ?? "Non disponibile"], ["Readiness", readiness?.readiness ? "Pronta" : "Bloccata"], ["Ruolo", context?.role ?? "Non disponibile"], ["Tenant", context?.tenantId ?? "Non disponibile"], ["Utente", context?.principalId ?? "Non disponibile"], ["Origine autenticazione", context?.authSource ?? "Non disponibile"]].map(([label, value]) => <div className="data-line" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div></details>
    </section>
    <ArchiveCleanupPanel />
  </div>;
}
