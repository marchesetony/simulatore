"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorState, LoadingState } from "./UiStates";
import { requestJson, toUiError } from "../lib/ui/client";
import { TEST_AREA_LABEL, TEST_AREA_TENANT_ID } from "../lib/access/test-area";
import { TEST_AREA_PUBLISH_CONFIRMATION } from "../lib/official-monitor/service-trigger";
import { gmeDryRunRows, gmeDryRunSources, gmeMonthName } from "../lib/ui/gme-dry-run-table";

/**
 * Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): the Control Room entry of the Area di Prova. The owner enters the same
 * Simulatore EE of the client companies (bills, CTE, simulations, comparison, proposals) with the account already signed in;
 * the data stay in the Area di Prova, isolated by the server from every client company. Creating the Area di Prova writes to
 * the database: the button asks for an explicit confirmation.
 */
type TestAreaModel = { readonly tenantId: string; readonly name: string; readonly ready: boolean; readonly missing: readonly string[] };
const MISSING_LABEL: Readonly<Record<string, string>> = { COMPANY: "azienda di prova", COMPANY_KIND: "tipo PROVA dell'azienda", ACCOUNT: "tuo accesso come Amministratore", MEMBERSHIP: "tua autorizzazione", CHAIN_ROOT: "radice della struttura commerciale" };
const message = (cause: unknown) => { const safe = toUiError(cause); return safe.code === "CONTEXT_SWITCH_LOCAL_UNAVAILABLE" ? "In modalità locale il contesto si sceglie all'avvio (FOUNDATION_LOCAL_TENANT_ID=tenant_area-prova)." : `${safe.message} (codice ${safe.code})`; };

export async function switchContext(target: "AREA_DI_PROVA" | "CONTROL_ROOM"): Promise<void> {
  await requestJson<{ readonly switched: boolean }>("/api/access/context", { method: "POST", body: JSON.stringify({ target }) });
  window.location.assign("/");
}

export default function TestAreaPanel() {
  const [state, setState] = useState<{ readonly value: TestAreaModel | null; readonly error: string | null; readonly loading: boolean }>({ value: null, error: null, loading: true });
  const [pending, setPending] = useState<"enter" | "create" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const load = useCallback(async () => {
    setState((current) => ({ ...current, loading: true, error: null }));
    try { const result = await requestJson<{ readonly testArea: TestAreaModel }>("/api/access/test-area"); setState({ value: result.testArea, error: null, loading: false }); }
    catch (cause) { setState({ value: null, error: message(cause), loading: false }); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  async function enter() { setPending("enter"); setActionError(null); try { await switchContext("AREA_DI_PROVA"); } catch (cause) { setActionError(message(cause)); setPending(null); } }
  async function create() { setPending("create"); setActionError(null); try { const result = await requestJson<{ readonly testArea: TestAreaModel }>("/api/access/test-area", { method: "POST", body: "{}" }); setState({ value: result.testArea, error: null, loading: false }); setConfirming(false); } catch (cause) { setActionError(message(cause)); } finally { setPending(null); } }
  const area = state.value;
  return <div className="content-stack control-room">
    <div className="section-header"><div><p className="eyebrow">CONTROL ROOM</p><h2>Area di Prova</h2><p className="section-detail">Lo stesso Simulatore EE delle aziende clienti, con il tuo account: bollette, CTE, simulazioni, confronti e proposte PDF. I dati restano nell&apos;Area di Prova, separati da ogni azienda cliente, e restano disponibili per le prove successive.</p></div></div>
    {state.loading ? <LoadingState label="Verifica dell'Area di Prova" /> : null}
    {state.error ? <ErrorState message={state.error} onRetry={() => void load()} /> : null}
    {area ? <section className="ui-card test-area-card">
      <div className="card-heading"><div><h3><span className="test-area-badge">{TEST_AREA_LABEL}</span> {area.name}</h3><p>{area.ready ? "Pronta. Entri come Amministratore dell'Area di Prova; per tornare usa «Torna alla Control Room»." : `Da attivare: manca ${area.missing.map((item) => MISSING_LABEL[item] ?? item).join(", ")}.`}</p></div>
        {area.ready ? <button className="button primary" type="button" disabled={pending !== null} onClick={() => void enter()}>{pending === "enter" ? "Apertura" : "Entra nell'Area di Prova"}</button> : null}</div>
      <ul className="plain-list">
        <li>Nessuna operazione dell&apos;Area di Prova legge o modifica i dati delle aziende clienti: il controllo è sul server.</li>
        <li>I dati ufficiali (PUN, ARERA, Terna) sono quelli archiviati per l&apos;Area di Prova dalla procedura ordinaria: le prove non avviano aggiornamenti né pubblicazioni; l&apos;aggiornamento si avvia solo da qui.</li>
        <li>Le schermate e le proposte PDF riportano sempre la dicitura «{TEST_AREA_LABEL}».</li>
      </ul>
      {!area.ready ? confirming
        ? <div className="warning-text">L&apos;attivazione crea nel database l&apos;azienda di prova, il tuo accesso come Amministratore e l&apos;intestazione «{TEST_AREA_LABEL}». Nessuna azienda cliente viene toccata.<div className="button-row"><button className="button primary" type="button" disabled={pending !== null} onClick={() => void create()}>{pending === "create" ? "Attivazione" : "Confermo, attiva"}</button><button className="button secondary" type="button" disabled={pending !== null} onClick={() => setConfirming(false)}>Annulla</button></div></div>
        : <div className="button-row"><button className="button secondary" type="button" onClick={() => setConfirming(true)}>Attiva l&apos;Area di Prova</button></div> : null}
      {actionError ? <p className="warning-text" role="alert">{actionError}</p> : null}
      {area.ready ? <TestAreaOfficialRefresh /> : null}
      {area.ready ? <TestAreaPunDryRun /> : null}
    </section> : null}
  </div>;
}

/**
 * Tony (14/12/2026, «Aggiorna dati ufficiali dell'Area di Prova»): the ordinary official-data refresh for the Area di Prova
 * only, one source at a time with its real outcome. The server decides the destination (always the Area di Prova): the
 * browser sends only the source. Writes official data of the Area di Prova: confirmation first.
 */
const REFRESH_SOURCES: readonly { readonly id: string; readonly label: string }[] = [
  { id: "pun", label: "PUN per fasce F1/F2/F3 (GME)" }, { id: "psv", label: "PSV (ARERA)" }, { id: "arera", label: "Tariffe di rete, oneri e accise (ARERA)" },
  { id: "terna", label: "Capacity (Terna)" }, { id: "capacity", label: "Capacity regolata (ARERA)" }, { id: "dispatching", label: "Dispacciamento (Terna)" },
];
type SourceRun = { readonly state: "ATTESA" | "IN_CORSO" | "RIUSCITA" | "PARZIALE" | "FALLITA"; readonly detail?: string };
const RUN_LABEL: Readonly<Record<SourceRun["state"], string>> = { ATTESA: "In attesa", IN_CORSO: "In corso", RIUSCITA: "Riuscita", PARZIALE: "Parziale", FALLITA: "Non riuscita" };

function TestAreaOfficialRefresh() {
  const [confirming, setConfirming] = useState(false);
  const [running, setRunning] = useState(false);
  const [runs, setRuns] = useState<Readonly<Record<string, SourceRun>> | null>(null);
  async function start() {
    setConfirming(false); setRunning(true);
    setRuns(Object.fromEntries(REFRESH_SOURCES.map((item) => [item.id, { state: "ATTESA" } as SourceRun])));
    for (const item of REFRESH_SOURCES) {
      setRuns((current) => ({ ...current, [item.id]: { state: "IN_CORSO" } }));
      let next: SourceRun;
      try {
        const result = await requestJson<{ readonly refresh: { readonly outcome: "RIUSCITA" | "PARZIALE" | "FALLITA"; readonly errors: readonly string[] } }>("/api/access/test-area/official-refresh", { method: "POST", body: JSON.stringify({ source: item.id }) });
        next = { state: result.refresh.outcome, detail: result.refresh.errors.length ? result.refresh.errors.slice(0, 5).join(" · ") : undefined };
      } catch (cause) { next = { state: "FALLITA", detail: message(cause) }; }
      setRuns((current) => ({ ...current, [item.id]: next }));
    }
    setRunning(false);
  }
  return <div className="test-area-refresh">
    <h4>Dati ufficiali dell&apos;Area di Prova</h4>
    <p>Esegue l&apos;aggiornamento ordinario (GME, ARERA, Terna) solo per l&apos;Area di Prova: i valori sono letti e verificati dalle fonti ufficiali, con fonte, periodo e versione. Una fonte non leggibile non scrive nulla. Gli archivi delle aziende clienti non vengono toccati.</p>
    {confirming
      ? <div className="warning-text">Aggiorni i dati ufficiali di <strong>Area di Prova ({TEST_AREA_TENANT_ID})</strong> e di nessun&apos;altra azienda. Fonti: {REFRESH_SOURCES.map((item) => item.label).join("; ")}.<div className="button-row"><button className="button primary" type="button" onClick={() => void start()}>Confermo, aggiorna</button><button className="button secondary" type="button" onClick={() => setConfirming(false)}>Annulla</button></div></div>
      : <div className="button-row"><button className="button secondary" type="button" disabled={running} onClick={() => setConfirming(true)}>{running ? "Aggiornamento in corso" : "Aggiorna dati ufficiali dell'Area di Prova"}</button></div>}
    {runs ? <ul className="plain-list test-area-refresh-list">{REFRESH_SOURCES.map((item) => { const run = runs[item.id]; return <li key={item.id} data-state={run?.state}><strong>{item.label}</strong>: {run ? RUN_LABEL[run.state] : ""}{run?.detail ? <small> — {run.detail}</small> : null}</li>; })}</ul> : null}
  </div>;
}

/**
 * Tony (15/12/2026, «Prova a vuoto PUN»): asks the official data service, from the server, to read the F1/F2/F3 bands and the
 * PUNop 300/05 for the Area di Prova, and (Tony 23/12/2026) the PUN Index GME from the Newsletter GME, Tabella 1, as its own series.
 * The service fixes the destination and never publishes in the dry run: the panel shows months, documents and values.
 */
type PunReading = { readonly month: string; readonly state: string; readonly monthly: { readonly value: number; readonly newsletter: string | null; readonly url: string } | null; readonly bands: { readonly f1: number; readonly f2: number; readonly f3: number; readonly url: string } | null; readonly punop?: { readonly value: number | null; readonly label: string | null; readonly url: string | null; readonly errors: readonly string[] } | null; readonly errors: readonly string[] };
type PunDryRun = { readonly status: string; readonly outcome: string | null; readonly message: string; readonly errors: readonly unknown[]; readonly mode?: string | null; readonly tenant?: string | null; readonly months?: readonly PunReading[] };
const errorText = (item: unknown) => { if (typeof item === "string") return item; const error = item as { message?: string; code?: string; scope?: string | null }; return `${error?.scope ? `${error.scope}: ` : ""}${error?.message ?? error?.code ?? ""}`; };

/** Tony (17/12/2026, 15:32Z): one readable table of the values read, then the PUN Index note, then documents and provenance apart. */
function PunTable({ months }: { readonly months: readonly PunReading[] }) {
  const rows = gmeDryRunRows(months);
  const sources = gmeDryRunSources(months);
  return <div className="gme-readings">
    <div className="gme-table-scroll" role="region" aria-label="Valori GME letti" tabIndex={0}>
      <table className="gme-table">
        <thead>
          <tr><th scope="col" rowSpan={2}>Mese</th><th scope="colgroup" colSpan={5} className="gme-unit">Prezzi in €/MWh</th><th scope="col" rowSpan={2}>Stato</th></tr>
          <tr><th scope="col" className="num">F1</th><th scope="col" className="num">F2</th><th scope="col" className="num">F3</th><th scope="col" className="num">PUN Index GME</th><th scope="col" className="num">PUNop 300/05</th></tr>
        </thead>
        <tbody>
          {rows.map((row) => <tr key={row.month}><th scope="row">{row.monthLabel}</th><td className="num">{row.f1}</td><td className="num">{row.f2}</td><td className="num">{row.f3}</td><td className="num">{row.punIndex}</td><td className="num">{row.punop}</td><td><span className="gme-status" data-status={row.status}>{row.status}</span></td></tr>)}
        </tbody>
      </table>
    </div>
    <p className="gme-note">PUN Index GME: Newsletter GME, Tabella 1 (serie distinta da F1/F2/F3 e PUNop)</p>
    <details className="gme-sources">
      <summary>Documenti ufficiali e provenienza</summary>
      <ul className="plain-list">
        {sources.map((item) => <li key={item.month}><strong>{item.monthLabel}</strong>: {item.documents.length ? item.documents.map((doc, index) => <span key={doc.url}>{index ? " · " : ""}<a href={doc.url} target="_blank" rel="noreferrer">{doc.label}</a></span>) : "nessun documento letto"}{item.outcome ? <small className="muted"> — esito del servizio: {item.outcome}</small> : null}</li>)}
      </ul>
    </details>
  </div>;
}

function TestAreaPunDryRun() {
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PunDryRun | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  async function start() {
    setRunning(true); setFailure(null); setResult(null);
    try { setResult(await requestJson<PunDryRun>("/api/system/official-data/run", { method: "POST", body: JSON.stringify({ command: "pun-area-prova" }) })); }
    catch (cause) { setFailure(message(cause)); }
    finally { setRunning(false); }
  }
  const published = result?.mode === "PUBLISH";
  return <div className="test-area-refresh">
    <h4>Prova a vuoto PUN (servizio dati ufficiali)</h4>
    <p>Il servizio dati ufficiali legge dai documenti GME i prezzi F1/F2/F3 («Prezzo medio per fasce») e, come serie separata, il parametro PUNop della delibera ARERA 300/05 («Prezzo medio delibera 300/05»), solo per l&apos;Area di Prova, e mostra cosa pubblicherebbe. Il PUN Index GME mensile si legge, come serie distinta, dalla Tabella 1 della Newsletter GME. È sempre una prova: non scrive valori PUN, documenti né approvazioni, nemmeno con l&apos;interruttore di pubblicazione attivo; registra solo il proprio rapporto di esecuzione.</p>
    <div className="button-row"><button className="button secondary" type="button" disabled={running} onClick={() => void start()}>{running ? "Prova in corso" : "Prova a vuoto PUN"}</button></div>
    {failure ? <p className="warning-text" role="alert">{failure}</p> : null}
    {result ? <div>
      <p className={published ? "warning-text" : "muted"}>{published ? "ATTENZIONE: il servizio ha risposto in modalità PUBBLICAZIONE: versione del servizio non aggiornata." : result.mode === "DRY_RUN" ? "Modalità del servizio: prova a vuoto, nulla pubblicato." : ""} {result.message}{result.tenant ? ` Destinatario fissato dal servizio: ${result.tenant}.` : ""}</p>
      {result.months?.length ? <PunTable months={result.months} /> : null}
      {result.errors.length ? <p className="muted">Anomalie: {result.errors.map(errorText).filter(Boolean).slice(0, 8).join(" · ")}</p> : null}
    </div> : null}
    {result?.mode === "DRY_RUN" && result.tenant === TEST_AREA_TENANT_ID && result.months?.length ? <TestAreaPunPublish preview={result} /> : null}
  </div>;
}

/**
 * Tony (17/12/2026, «Pubblica PUN nell'Area di Prova»): a separate command, offered only after a dry run. It shows the destination,
 * the months the service would publish (F1/F2/F3 documented; the PUN Index GME from the Newsletter, Tabella 1, when published) with their series, the months that stay unpublished, and
 * asks the owner to type PUBBLICA. The server checks the confirmation again; the service publishes only with its own switch on.
 */
function TestAreaPunPublish({ preview }: { readonly preview: PunDryRun }) {
  const [typed, setTyped] = useState("");
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<PunDryRun | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const months = preview.months ?? [];
  const ready = months.filter((row) => row.state === "READY_DRY_RUN" && row.bands);
  const notReady = months.filter((row) => !ready.includes(row));
  async function publish() {
    setRunning(true); setFailure(null); setResult(null);
    try { setResult(await requestJson<PunDryRun>("/api/system/official-data/run", { method: "POST", body: JSON.stringify({ command: "pubblica-pun-area-prova", confirmation: typed.trim() }) })); }
    catch (cause) { setFailure(message(cause)); }
    finally { setRunning(false); setTyped(""); }
  }
  return <div className="test-area-refresh">
    <h4>Pubblica PUN nell&apos;Area di Prova</h4>
    <p>Destinatario: <strong>Area di Prova ({TEST_AREA_TENANT_ID})</strong>, nessun&apos;altra azienda. Il servizio pubblica solo se il suo interruttore di pubblicazione è attivo; altrimenti rifiuta senza leggere né scrivere.</p>
    <p>Mesi che verrebbero pubblicati (F1/F2/F3 documentati; PUN Index GME dalla Newsletter, Tabella 1, quando pubblicata): {ready.length ? ready.map((row) => gmeMonthName(row.month)).join(", ") : "nessuno"}.</p>
    <p className="muted">Non pubblicati: {notReady.length ? notReady.map((row) => `${gmeMonthName(row.month)} (${row.bands ? "non pronto" : "F1/F2/F3 non disponibili"})`).join("; ") : "nessuno"}. I documenti ufficiali disponibili (PDF fasce, PDF PUNop 300/05) sono conservati come documenti del servizio; il PUNop non entra mai nell&apos;archivio PUN.</p>
    {/* Tony 17/12/2026 (16:10Z): the confirmation field must be clearly visible (border and background); the check stays on the server. */}
    <label className="test-area-publish-confirm"><span>Scrivi <strong>{TEST_AREA_PUBLISH_CONFIRMATION}</strong> per confermare</span><input type="text" value={typed} autoComplete="off" spellCheck={false} aria-describedby="test-area-publish-confirm-hint" onChange={(event) => setTyped(event.target.value)} /><small id="test-area-publish-confirm-hint" className="muted">Il pulsante si attiva solo con la parola esatta, in maiuscolo.</small></label>
    <div className="button-row"><button className="button primary" type="button" disabled={running || !ready.length || typed.trim() !== TEST_AREA_PUBLISH_CONFIRMATION} onClick={() => void publish()}>{running ? "Pubblicazione in corso" : "Pubblica PUN nell'Area di Prova"}</button></div>
    {failure ? <p className="warning-text" role="alert">{failure}</p> : null}
    {result ? <div>
      <p className={result.mode === "PUBLISH" ? "warning-text" : "muted"}>{result.message}{result.tenant ? ` Destinatario: ${result.tenant}.` : ""}</p>
      {result.months?.length ? <PunTable months={result.months} /> : null}
      {result.errors.length ? <p className="muted">Anomalie: {result.errors.map(errorText).filter(Boolean).slice(0, 8).join(" · ")}</p> : null}
    </div> : null}
  </div>;
}

/** Permanent band on every screen of the Area di Prova, with the way back to the Control Room. */
export function TestAreaBanner() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return <div className="test-area-banner" role="status">
    <strong>{TEST_AREA_LABEL}</strong>
    <span>Collaudo del proprietario · dati separati dalle aziende clienti, senza valore commerciale</span>
    <button className="button secondary compact" type="button" disabled={pending} onClick={() => { setPending(true); setError(null); void switchContext("CONTROL_ROOM").catch((cause) => { setError(message(cause)); setPending(false); }); }}>{pending ? "Rientro" : "Torna alla Control Room"}</button>
    {error ? <small role="alert">{error}</small> : null}
  </div>;
}
