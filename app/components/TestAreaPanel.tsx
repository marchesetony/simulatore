"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorState, LoadingState } from "./UiStates";
import { requestJson, toUiError } from "../lib/ui/client";
import { TEST_AREA_LABEL } from "../lib/access/test-area";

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
        <li>I dati ufficiali (PUN, ARERA, Terna) sono quelli che le normali procedure hanno già archiviato per l&apos;Area di Prova: le prove non avviano aggiornamenti né pubblicazioni.</li>
        <li>Le schermate e le proposte PDF riportano sempre la dicitura «{TEST_AREA_LABEL}».</li>
      </ul>
      {!area.ready ? confirming
        ? <div className="warning-text">L&apos;attivazione crea nel database l&apos;azienda di prova, il tuo accesso come Amministratore e l&apos;intestazione «{TEST_AREA_LABEL}». Nessuna azienda cliente viene toccata.<div className="button-row"><button className="button primary" type="button" disabled={pending !== null} onClick={() => void create()}>{pending === "create" ? "Attivazione" : "Confermo, attiva"}</button><button className="button secondary" type="button" disabled={pending !== null} onClick={() => setConfirming(false)}>Annulla</button></div></div>
        : <div className="button-row"><button className="button secondary" type="button" onClick={() => setConfirming(true)}>Attiva l&apos;Area di Prova</button></div> : null}
      {actionError ? <p className="warning-text" role="alert">{actionError}</p> : null}
    </section> : null}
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
