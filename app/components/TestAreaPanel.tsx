"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorState, LoadingState } from "./UiStates";
import { requestJson, toUiError } from "../lib/ui/client";
import { TEST_AREA_LABEL, TEST_AREA_TENANT_ID } from "../lib/access/test-area";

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
    </section> : null}
  </div>;
}

/**
 * Tony (14/12/2026, «Aggiorna dati ufficiali dell'Area di Prova»): the ordinary official-data refresh for the Area di Prova
 * only, one source at a time with its real outcome. The server decides the destination (always the Area di Prova): the
 * browser sends only the source. Writes official data of the Area di Prova: confirmation first.
 */
const REFRESH_SOURCES: readonly { readonly id: string; readonly label: string }[] = [
  { id: "pun", label: "PUN mensile e per fasce (GME)" }, { id: "psv", label: "PSV (ARERA)" }, { id: "arera", label: "Tariffe di rete, oneri e accise (ARERA)" },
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

/** Permanent band on every screen of the Area di Prova, with the way back to the Control Room. */
export function TestAreaBanner() {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return <div className="test-area-banner" role="status">
    <strong>{TEST_AREA_LABEL}</strong>
    <span>Ambiente di collaudo del proprietario. I dati sono separati dalle aziende clienti e non hanno valore commerciale.</span>
    <button className="button secondary" type="button" disabled={pending} onClick={() => { setPending(true); setError(null); void switchContext("CONTROL_ROOM").catch((cause) => { setError(message(cause)); setPending(false); }); }}>{pending ? "Rientro" : "Torna alla Control Room"}</button>
    {error ? <small role="alert">{error}</small> : null}
  </div>;
}
