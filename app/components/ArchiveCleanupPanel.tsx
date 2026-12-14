"use client";

import { useCallback, useEffect, useState } from "react";
import { ErrorState } from "./UiStates";
import { requestJson, toUiError } from "../lib/ui/client";

/**
 * Control Room → «Bonifica archivi» (Tony, 13/12/2026). Shows the approved list of 46 records (26 without revocation, 20 after
 * the controlled revocation of an expired approval), with identifier, reason and dependencies, the exclusions, the dry run
 * and the history. «Prova a vuoto» and «Bonifica effettiva» are two separate blocks: the first only reads; the second stays
 * disabled until the server's execution switch is on, and even then needs a recent dry run without conflicts, the reference of
 * the authorisation and the confirmation phrase, and does at most 5 records per press. The server decides everything again
 * (owner only, fresh checks, versions, links, audit, register): this screen decides nothing.
 */
type Ref = { readonly collection: string; readonly tenantId: string; readonly recordId: string };
type ApprovedRecord = { readonly ref: Ref; readonly category: string; readonly keeper: Ref | null; readonly note: string | null; readonly group: "SENZA_REVOCA" | "CON_REVOCA"; readonly approvedVersion: number | null; readonly approvedReasons: readonly string[] };
type HistoryEntry = { readonly entryId: string; readonly kind: string; readonly ref: Ref | null; readonly category: string; readonly reasons: readonly string[]; readonly operator: string; readonly authorization: string; readonly at: string; readonly recoverableUntil: string; readonly cascade: readonly Ref[]; readonly quarantinedObjects: number; readonly revokedApproval: { readonly effectiveFrom: string; readonly effectiveTo: string | null } | null };
type Status = {
  readonly manifest: { readonly sha256: string; readonly approvedBy: string; readonly approvedAt: string; readonly approvedDryRun: { readonly checkedAt: string; readonly planSha256: string } };
  readonly records: readonly ApprovedRecord[];
  readonly protected: readonly { readonly ref: Ref; readonly reason: string }[];
  readonly exclusions: readonly string[];
  readonly execution: { readonly enabled: boolean; readonly confirmation: string; readonly recordsPerRequest: number; readonly recoveryDays: number; readonly planMaxAgeMinutes: number };
  readonly history: readonly HistoryEntry[];
  readonly historyError: string | null;
};
type Check = { readonly ref: Ref; readonly verdict: string; readonly expectedVersion: number | null; readonly reasons: readonly string[]; readonly cascade: readonly Ref[] };
type Plan = { readonly checkedAt: string; readonly planSha256: string; readonly deletions: readonly Check[] };
type DryRun = { readonly plan: Plan; readonly differences: number; readonly conflicts: number; readonly anomalies: number; readonly pending: number; readonly executable: boolean };
type Execution = { readonly completed: boolean; readonly deleted: readonly Ref[]; readonly revoked: readonly Ref[]; readonly stoppedAt: { readonly ref: Ref | null; readonly reasons: readonly string[] } | null; readonly remaining: number };

const keyOf = (ref: Ref) => `${ref.collection}|${ref.tenantId}|${ref.recordId}`;
const when = (value: string | null | undefined) => value ? new Date(value).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" }) : "—";
const COLLECTION: Readonly<Record<string, string>> = { bills: "Bolletta", "official-documents": "Documento ufficiale", "market-archives": "Archivio PUN/PSV", "regulatory-values": "Valore ARERA/Terna", "cte-archives": "CTE", "document-metadata": "PDF della bolletta", "bill-analyses": "Analisi della bolletta" };
const TENANT: Readonly<Record<string, string>> = { "tenant_energia-priva": "Energia Priva", tenant_piattaforma: "Archivio piattaforma" };
const CATEGORY: Readonly<Record<string, string>> = { DUPLICATO: "Duplicato", SCADUTO: "Scaduto oltre 4 mesi", ERRATO: "Errato", RIFIUTATO: "Rifiutato", DERIVATO_NON_CONFORME: "Derivato non conforme" };
const VERDICT: Readonly<Record<string, string>> = { ELIMINABILE: "Eliminabile", ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA: "Eliminabile dopo revoca", MANTENERE: "Da mantenere (nuovi collegamenti)", CONFLITTO: "Conflitto: bloccato", GIA_ASSENTE: "Già assente" };
const KIND: Readonly<Record<string, string>> = { DELETED: "Eliminato (recuperabile)", APPROVAL_REVOKED: "Approvazione revocata", STOPPED: "Arresto di sicurezza", RESTORED: "Ripristinato", NOT_COMPLETED: "Non completato" };
const ERRORS: Readonly<Record<string, string>> = {
  AUTHORIZATION_DENIED: "Riservato al proprietario della piattaforma.",
  ARCHIVE_CLEANUP_EXECUTION_DISABLED: "Bonifica effettiva non attiva in questo ambiente: è disponibile solo la prova a vuoto.",
  ARCHIVE_CLEANUP_PLAN_STALE: "La prova a vuoto ha più di 30 minuti: ripetila.",
  ARCHIVE_CLEANUP_NOT_CONFIRMED: "Frase di conferma mancante o diversa.",
  ARCHIVE_CLEANUP_AUTHORIZATION_REQUIRED: "Indica il riferimento dell'autorizzazione.",
};
const errorText = (cause: unknown) => { const error = toUiError(cause); return error.detail ?? ERRORS[error.code] ?? error.message; };
const tone = (verdict: string | undefined) => verdict === "ELIMINABILE" || verdict === "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA" ? "quote-check" : "quote-check open";
const refText = (ref: Ref) => `${COLLECTION[ref.collection] ?? ref.collection} · ${TENANT[ref.tenantId] ?? ref.tenantId}`;

function RecordsTable({ title, detail, records, checks }: { readonly title: string; readonly detail: string; readonly records: readonly ApprovedRecord[]; readonly checks: ReadonlyMap<string, Check> | null }) {
  return <details className="cleanup-group" open={Boolean(checks)}>
    <summary><strong>{title}</strong> <span className="muted">{detail}</span></summary>
    <div className="bill-audit-table-wrap"><table className="bill-audit-table cleanup-table">
      <thead><tr><th>Record</th><th>Motivazione</th><th>Dipendenze</th><th>Prova a vuoto</th></tr></thead>
      <tbody>{records.map((record) => { const check = checks?.get(keyOf(record.ref)); return <tr key={keyOf(record.ref)}>
        <th>{refText(record.ref)}<small className="cleanup-id">{record.ref.recordId}</small><small>versione approvata {record.approvedVersion ?? "—"}</small></th>
        <td>{CATEGORY[record.category] ?? record.category}{record.note ? <small>{record.note}</small> : null}{record.approvedReasons.map((reason) => <small key={reason}>{reason}</small>)}</td>
        <td>{record.keeper ? <small>Resta la copia: <span className="cleanup-id">{record.keeper.recordId}</span></small> : <small>Nessuna copia da conservare</small>}{check?.cascade.length ? <small>Eliminati insieme: {check.cascade.map((hit) => COLLECTION[hit.collection] ?? hit.collection).join(", ")}</small> : null}{record.group === "CON_REVOCA" ? <small>Prima: revoca controllata dell&apos;approvazione scaduta</small> : null}</td>
        <td>{check ? <><span className={tone(check.verdict)}>{VERDICT[check.verdict] ?? check.verdict}</span><small>versione {check.expectedVersion ?? "—"}{record.approvedVersion !== null && check.expectedVersion !== null && check.expectedVersion !== record.approvedVersion ? " (diversa dall'approvata)" : ""}</small>{check.verdict !== "ELIMINABILE" && check.verdict !== "ELIMINABILE_DOPO_REVOCA_APPROVAZIONE_SCADUTA" ? check.reasons.map((reason) => <small key={reason}>{reason}</small>) : null}</> : <small>Non ancora eseguita</small>}</td>
      </tr>; })}</tbody>
    </table></div>
  </details>;
}

export default function ArchiveCleanupPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<"" | "load" | "dry" | "live" | "restore">("");
  const [dryRun, setDryRun] = useState<DryRun | null>(null);
  const [dryError, setDryError] = useState<string>();
  const [authorization, setAuthorization] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [liveResult, setLiveResult] = useState<Execution | null>(null);
  const [liveError, setLiveError] = useState<string>();

  const load = useCallback(async () => {
    setBusy("load"); setError(undefined);
    try { setStatus(await requestJson<Status>("/api/system/archive-cleanup")); } catch (cause) { setError(errorText(cause)); } finally { setBusy(""); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function runDry() {
    if (busy) return; setBusy("dry"); setDryError(undefined); setDryRun(null); setLiveResult(null);
    try { setDryRun(await requestJson<DryRun>("/api/system/archive-cleanup", { method: "POST", body: JSON.stringify({ action: "dry-run" }) })); } catch (cause) { setDryError(errorText(cause)); } finally { setBusy(""); }
  }
  async function runLive() {
    if (busy || !dryRun) return; setBusy("live"); setLiveError(undefined); setLiveResult(null);
    try {
      const answer = await requestJson<{ readonly result: Execution }>("/api/system/archive-cleanup", { method: "POST", body: JSON.stringify({ action: "execute", plan: dryRun.plan, authorization, confirmation }) });
      setLiveResult(answer.result); setConfirmation(""); setDryRun(null); await load();
    } catch (cause) { setLiveError(errorText(cause)); } finally { setBusy(""); }
  }
  async function restore(entryId: string) {
    if (busy) return; setBusy("restore"); setLiveError(undefined);
    try { await requestJson("/api/system/archive-cleanup", { method: "POST", body: JSON.stringify({ action: "restore", entryId, authorization }) }); await load(); } catch (cause) { setLiveError(errorText(cause)); } finally { setBusy(""); }
  }

  const checks = dryRun ? new Map(dryRun.plan.deletions.map((check) => [keyOf(check.ref), check])) : null;
  const withoutRevocation = status?.records.filter((record) => record.group === "SENZA_REVOCA") ?? [];
  const withRevocation = status?.records.filter((record) => record.group === "CON_REVOCA") ?? [];
  const counts = dryRun ? dryRun.plan.deletions.reduce<Record<string, number>>((acc, check) => ({ ...acc, [check.verdict]: (acc[check.verdict] ?? 0) + 1 }), {}) : {};
  const dryAgeMinutes = dryRun ? (Date.now() - Date.parse(dryRun.plan.checkedAt)) / 60_000 : null;
  const enabled = Boolean(status?.execution.enabled);
  const canRun = enabled && Boolean(dryRun?.executable) && dryAgeMinutes !== null && dryAgeMinutes <= (status?.execution.planMaxAgeMinutes ?? 30) && authorization.trim().length >= 8 && confirmation === status?.execution.confirmation;

  return <section className="ui-card">
    <div className="card-heading"><div><h3>Bonifica archivi</h3><p className="muted">Procedura riservata al proprietario della piattaforma per l&apos;elenco approvato da {status?.manifest.approvedBy ?? "Tony"} il {when(status?.manifest.approvedAt)}. Nessuna cancellazione automatica o pianificata.</p></div><button className="button secondary" type="button" disabled={Boolean(busy)} onClick={() => void load()}>{busy === "load" ? "Lettura" : "Aggiorna"}</button></div>
    {error ? <ErrorState message={error} /> : null}
    {status ? <>
      <div className="data-list">
        <div className="data-line"><span>Elenco approvato</span><strong>{status.records.length} record: {withoutRevocation.length} senza revoca, {withRevocation.length} dopo revoca</strong></div>
        <div className="data-line"><span>Impronta dell&apos;elenco</span><strong className="cleanup-id">{status.manifest.sha256.slice(0, 16)}…</strong></div>
        <div className="data-line"><span>Prova a vuoto approvata</span><strong>{when(status.manifest.approvedDryRun.checkedAt)} · {status.manifest.approvedDryRun.planSha256.slice(0, 12)}…</strong></div>
      </div>

      <div className="cleanup-mode dry">
        <div className="card-heading"><div><h4>Prova a vuoto</h4><p className="muted">Rilegge adesso l&apos;archivio e dice cosa succederebbe a ogni record. Non scrive, non revoca e non elimina nulla.</p></div><button className="button primary" type="button" disabled={Boolean(busy)} onClick={() => void runDry()}>{busy === "dry" ? "Prova in corso" : "Esegui prova a vuoto"}</button></div>
        {dryError ? <ErrorState message={dryError} /> : null}
        {dryRun ? <div className="data-list">
          <div className="data-line"><span>Eseguita</span><strong>{when(dryRun.plan.checkedAt)}</strong></div>
          {Object.entries(counts).map(([verdict, count]) => <div className="data-line" key={verdict}><span>{VERDICT[verdict] ?? verdict}</span><strong>{count}</strong></div>)}
          <p className={dryRun.executable && dryRun.differences === 0 ? "notice-card" : "quote-check open"}>{dryRun.executable ? (dryRun.differences === 0 ? "Esito identico alla prova approvata: nessun conflitto." : `Nessun conflitto, ma ${dryRun.differences} record hanno esito o versione diversi dalla prova approvata (vedi tabelle).`) : dryRun.conflicts ? `${dryRun.conflicts} record in conflitto o con nuovi collegamenti: la bonifica effettiva resta bloccata.` : dryRun.anomalies ? `${dryRun.anomalies} record non sono più in archivio senza che questa bonifica li abbia eliminati: la bonifica effettiva resta bloccata finché non è chiarito.` : "Nessun record da eliminare: la bonifica dell'elenco approvato risulta completata."}</p>
        </div> : null}
      </div>

      <RecordsTable title={`${withoutRevocation.length} record eliminabili senza revoca`} detail="duplicati, scaduti oltre 4 mesi, rifiutati o derivati" records={withoutRevocation} checks={checks} />
      <RecordsTable title={`${withRevocation.length} record che richiedono revoca`} detail="valori ARERA/Terna con approvazione scaduta: prima la revoca controllata, poi l'eliminazione" records={withRevocation} checks={checks} />

      <details className="cleanup-group">
        <summary><strong>Esclusi e protetti</strong> <span className="muted">non toccati da questa bonifica</span></summary>
        <ul>{status.exclusions.map((item) => <li key={item}>{item}</li>)}</ul>
        <div className="data-list">{status.protected.map((item) => <div className="data-line" key={keyOf(item.ref)}><span>{refText(item.ref)} <small className="cleanup-id">{item.ref.recordId}</small></span><strong>{item.reason}</strong></div>)}</div>
      </details>

      <div className={`cleanup-mode live${enabled ? "" : " disabled"}`}>
        <h4>Bonifica effettiva</h4>
        {enabled ? <p className="quote-check open">Elimina davvero i record, al massimo {status.execution.recordsPerRequest} per volta. Prima di ogni operazione ricontrolla collegamenti, versione e approvazione; revoca le approvazioni scadute con audit; salva una copia completa nel registro e i PDF in quarantena; si ferma alla prima incongruenza. Tutto è recuperabile per {status.execution.recoveryDays} giorni.</p>
          : <p className="muted">Non attiva in questo ambiente. Si attiva solo con un&apos;autorizzazione esplicita e l&apos;interruttore lato server; fino ad allora è disponibile solo la prova a vuoto.</p>}
        <div className="cleanup-fields">
          <label>Riferimento dell&apos;autorizzazione<input value={authorization} disabled={!enabled} maxLength={200} placeholder="es. Tony, data e ora dell'approvazione" onChange={(event) => setAuthorization(event.target.value)} /></label>
          <label>Conferma: scrivi {status.execution.confirmation}<input value={confirmation} disabled={!enabled} autoComplete="off" onChange={(event) => setConfirmation(event.target.value)} /></label>
        </div>
        {enabled && !dryRun ? <p className="muted">Serve prima una prova a vuoto senza conflitti, fatta da meno di {status.execution.planMaxAgeMinutes} minuti.</p> : null}
        <button className="button danger" type="button" disabled={!canRun || Boolean(busy)} onClick={() => void runLive()}>{busy === "live" ? "Bonifica in corso" : `Esegui bonifica effettiva (prossimi ${status.execution.recordsPerRequest} record)`}</button>
        {liveError ? <ErrorState message={liveError} /> : null}
        {liveResult ? <p className={liveResult.stoppedAt ? "quote-check open" : "notice-card"}>{liveResult.stoppedAt ? `Arresto di sicurezza${liveResult.stoppedAt.ref ? ` su ${liveResult.stoppedAt.ref.recordId}` : ""}: ${liveResult.stoppedAt.reasons.join("; ")}.` : `Eliminati ${liveResult.deleted.length}, approvazioni revocate ${liveResult.revoked.length}.`} Restano {liveResult.remaining} record.</p> : null}
      </div>

      <details className="cleanup-group" open={status.history.length > 0}>
        <summary><strong>Storico delle operazioni</strong> <span className="muted">registro della bonifica, solo aggiunte</span></summary>
        {status.historyError ? <ErrorState message={`Storico non leggibile: ${status.historyError}`} /> : null}
        {status.history.length === 0 && !status.historyError ? <p className="muted">Nessuna operazione eseguita.</p> : null}
        {status.history.length ? <div className="bill-audit-table-wrap"><table className="bill-audit-table cleanup-table">
          <thead><tr><th>Quando</th><th>Operazione</th><th>Record</th><th>Recupero</th></tr></thead>
          <tbody>{status.history.map((entry) => { const recoverable = entry.kind === "DELETED" && Date.parse(entry.recoverableUntil) > Date.now(); return <tr key={entry.entryId}>
            <th>{when(entry.at)}<small>{entry.operator}</small></th>
            <td>{KIND[entry.kind] ?? entry.kind}{entry.revokedApproval ? <small>approvazione {entry.revokedApproval.effectiveFrom} → {entry.revokedApproval.effectiveTo ?? "aperta"}</small> : null}{entry.kind === "STOPPED" ? entry.reasons.map((reason) => <small key={reason}>{reason}</small>) : null}<small>{entry.authorization}</small></td>
            <td>{entry.ref ? <>{refText(entry.ref)}<small className="cleanup-id">{entry.ref.recordId}</small></> : "—"}</td>
            <td>{entry.kind === "DELETED" ? <>{recoverable ? `fino al ${when(entry.recoverableUntil)}` : "scaduto"}{recoverable && enabled ? <button className="button secondary" type="button" disabled={Boolean(busy) || authorization.trim().length < 8} onClick={() => void restore(entry.entryId)}>Ripristina</button> : null}</> : "—"}</td>
          </tr>; })}</tbody>
        </table></div> : null}
      </details>
    </> : null}
  </section>;
}
