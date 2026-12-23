"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorState, LoadingState } from "./UiStates";
import { requestJson, toUiError } from "../lib/ui/client";
import type { CteApprovalHistoryEntry, CteApprovalHistoryKind, CteApprovalHistoryView } from "../lib/cte/approval-history";

/**
 * Tony 23/12/2026 12:49Z, «Storico approvazioni CTE»: approvals, approvals with reserve, revocations, refusals and refused
 * access attempts, read only. The server decides what each viewer may see (NEX owner: every company; company administrator:
 * its own); this screen only sends the filters and shows the answer, nothing is computed or written here.
 */
const KIND_OPTIONS: readonly { readonly value: CteApprovalHistoryKind | ""; readonly label: string }[] = [
  { value: "", label: "Tutti gli esiti" },
  { value: "APPROVATA", label: "Approvata" },
  { value: "APPROVATA_CON_RISERVA", label: "Approvata con riserva" },
  { value: "REVOCATA", label: "Revocata" },
  { value: "RIFIUTATA", label: "Rifiutata" },
  { value: "NEGATA", label: "Accesso negato" },
];
const TONE: Readonly<Record<CteApprovalHistoryKind, string>> = { APPROVATA: "positive", APPROVATA_CON_RISERVA: "warning", REVOCATA: "neutral", RIFIUTATA: "negative", NEGATA: "negative" };
const when = (value: string) => new Date(value).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" });

type Filters = { readonly azienda: string; readonly cte: string; readonly dal: string; readonly al: string; readonly esito: string; readonly pagina?: string };
const EMPTY: Filters = { azienda: "", cte: "", dal: "", al: "", esito: "" };

function query(filters: Filters): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : "";
}

function Outcome({ entry }: { readonly entry: CteApprovalHistoryEntry }) {
  // Short badge (the kind); the reason of a refusal goes on its own line, so the column stays narrow and readable.
  const [head, ...rest] = entry.outcome.split(": ");
  return <><span className={`status-badge ${TONE[entry.kind]}`}>{head}</span>{rest.length ? <small className="approval-history-note">{rest.join(": ")}</small> : null}</>;
}

function DecisionsTable({ entries, platform }: { readonly entries: readonly CteApprovalHistoryEntry[]; readonly platform: boolean }) {
  if (!entries.length) return <p className="section-detail">Nessuna approvazione, revoca o rifiuto con questi filtri.</p>;
  return <div className="responsive-table"><table className="cr-table approval-history-table"><caption>Approvazioni, revoche e rifiuti ({entries.length})</caption><thead><tr><th>Data</th>{platform ? <th>Azienda</th> : null}<th>CTE</th><th>Versione</th><th>Operazione</th><th>Esito</th><th>Utente responsabile</th><th>Motivazione</th></tr></thead><tbody>
    {entries.map((entry) => <tr key={entry.id}>
      <td>{when(entry.at)}</td>
      {platform ? <td>{entry.companyName}</td> : null}
      <td className="approval-history-cte">{entry.cteName}{entry.findingLabel ? <small className="approval-history-note" title={entry.findingLabel}>Anomalia: {entry.findingLabel.length > 110 ? `${entry.findingLabel.slice(0, 110)}…` : entry.findingLabel}</small> : null}</td>
      <td>{entry.version ?? "—"}</td>
      <td>{entry.operationLabel}</td>
      <td><Outcome entry={entry} /></td>
      <td>{entry.userName}<small className="approval-history-note">{entry.userRole}</small></td>
      <td>{entry.motivation ?? "—"}</td>
    </tr>)}
  </tbody></table></div>;
}

function DenialsTable({ entries, platform }: { readonly entries: readonly CteApprovalHistoryEntry[]; readonly platform: boolean }) {
  if (!entries.length) return <p className="section-detail">Nessun tentativo non autorizzato con questi filtri.</p>;
  return <div className="responsive-table"><table className="cr-table approval-history-table"><caption>Tentativi non autorizzati ({entries.length})</caption><thead><tr><th>Data</th><th>Motivo</th><th>Operazione tentata</th>{platform ? <th>Azienda della CTE</th> : null}<th>Risorsa</th><th>Utente</th>{platform ? <th>Azienda dell&apos;utente</th> : null}</tr></thead><tbody>
    {entries.map((entry) => <tr key={entry.id}>
      <td>{when(entry.at)}</td>
      <td><span className="status-badge negative">{entry.reasonLabel ?? "Motivo non registrato"}</span></td>
      <td>{entry.operationLabel}</td>
      {platform ? <td>{entry.companyName}</td> : null}
      <td>{entry.cteName}</td>
      <td>{entry.userName}<small className="approval-history-note">{entry.userRole}</small></td>
      {platform ? <td>{entry.actorCompanyName ?? entry.companyName}</td> : null}
    </tr>)}
  </tbody></table></div>;
}

export default function CteApprovalHistoryPanel({ platform }: { readonly platform: boolean }) {
  const [draft, setDraft] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [view, setView] = useState<CteApprovalHistoryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (filters: Filters) => {
    setLoading(true); setError(null);
    try { setView(await requestJson<CteApprovalHistoryView>(`/api/cte/approval-history${query(filters)}`)); }
    catch (cause) { const safe = toUiError(cause); setError(`${safe.message} (codice ${safe.code})`); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(applied); }, [applied, load]);
  const set = (key: keyof Filters) => (value: string) => setDraft((current) => ({ ...current, [key]: value, ...(key === "azienda" ? { cte: "" } : {}) }));
  const ctes = (view?.ctes ?? []).filter((cte) => !draft.azienda || cte.tenantId === draft.azienda);
  const decisions = (view?.entries ?? []).filter((entry) => entry.kind !== "NEGATA");
  const denials = (view?.entries ?? []).filter((entry) => entry.kind === "NEGATA");
  const invalidRange = Boolean(draft.dal && draft.al && draft.dal > draft.al);
  return <div className="content-stack">
    <div className="section-header"><div><p className="eyebrow">{platform ? "CONTROL ROOM" : "CTE"}</p><h2>Storico approvazioni CTE</h2><p className="section-detail">{platform ? "Approvazioni, approvazioni con riserva, revoche, rifiuti e tentativi non autorizzati di tutte le aziende. Sola consultazione: le CTE le approvano solo le aziende." : "Approvazioni, approvazioni con riserva, revoche, rifiuti e tentativi non autorizzati della tua azienda. Sola consultazione."}</p></div><button type="button" className="button secondary" disabled={loading} onClick={() => void load(applied)}>{loading ? "Lettura…" : "Ricarica"}</button></div>
    <section className="ui-card" aria-label="Filtri dello storico">
      <form className="filters approval-history-filters" onSubmit={(event) => { event.preventDefault(); if (!invalidRange) setApplied({ ...draft, pagina: "" }); }}>
        {platform ? <label className="form-field"><span className="form-label">Azienda</span><select value={draft.azienda} onChange={(event) => set("azienda")(event.target.value)}><option value="">Tutte le aziende</option>{(view?.companies ?? []).map((company) => <option key={company.tenantId} value={company.tenantId}>{company.name}</option>)}</select></label> : null}
        <label className="form-field"><span className="form-label">CTE</span><select value={draft.cte} onChange={(event) => set("cte")(event.target.value)}><option value="">Tutte le CTE</option>{ctes.map((cte) => <option key={`${cte.tenantId}:${cte.cteId}`} value={cte.cteId}>{platform && !draft.azienda ? `${cte.name} (${view?.companies.find((company) => company.tenantId === cte.tenantId)?.name ?? "—"})` : cte.name}</option>)}</select></label>
        <label className="form-field"><span className="form-label">Dal</span><input type="date" value={draft.dal} onChange={(event) => set("dal")(event.target.value)} /></label>
        <label className="form-field"><span className="form-label">Al</span><input type="date" value={draft.al} onChange={(event) => set("al")(event.target.value)} /></label>
        <label className="form-field"><span className="form-label">Esito</span><select value={draft.esito} onChange={(event) => set("esito")(event.target.value)}>{KIND_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <div className="form-field approval-history-actions"><button type="submit" className="button primary" disabled={loading || invalidRange}>Applica filtri</button><button type="button" className="button secondary" disabled={loading} onClick={() => { setDraft(EMPTY); setApplied(EMPTY); }}>Azzera</button></div>
      </form>
      {invalidRange ? <p className="field-error" role="alert">La data «Dal» deve precedere la data «Al».</p> : null}
      {view ? <p className="section-detail" aria-live="polite">{view.total} {view.total === 1 ? "evento" : "eventi"}{view.pages > 1 ? ` · pagina ${view.page} di ${view.pages} (${view.pageSize} per pagina, dal più recente)` : ""}.</p> : null}
      {view && view.pages > 1 ? <div className="approval-history-pages"><button type="button" className="button secondary compact" disabled={loading || view.page <= 1} onClick={() => setApplied((current) => ({ ...current, pagina: String(view.page - 1) }))}>Più recenti</button><button type="button" className="button secondary compact" disabled={loading || view.page >= view.pages} onClick={() => setApplied((current) => ({ ...current, pagina: String(view.page + 1) }))}>Meno recenti</button></div> : null}
      {view && !view.complete ? <div className="ui-state ui-error approval-history-incomplete" role="alert"><strong>Storico incompleto: non tutti i dati sono stati letti.</strong><ul>{view.incomplete.map((item) => <li key={item}>{item}</li>)}</ul><span>I conteggi e gli elenchi qui sotto potrebbero non comprendere tutti gli eventi. Riprova con «Ricarica» o restringi i filtri.</span></div> : null}
    </section>
    {loading && !view ? <LoadingState label="Lettura dello storico…" /> : null}
    {error ? <ErrorState message={error} onRetry={() => void load(applied)} /> : null}
    {view ? <>
      <section className="ui-card"><h3>Decisioni sulle CTE</h3><DecisionsTable entries={decisions} platform={platform} /></section>
      <section className="ui-card"><h3>Tentativi di accesso non autorizzati</h3><p className="section-detail">{platform ? "Registrati dal server anche quando l'operazione è rifiutata. La CTE non viene modificata." : "Tentativi delle persone della tua azienda e tentativi dall'esterno sulle tue CTE: per questi ultimi non vengono mostrati l'identità né l'azienda di chi ha provato."}</p><DenialsTable entries={denials} platform={platform} /></section>
    </> : null}
  </div>;
}
