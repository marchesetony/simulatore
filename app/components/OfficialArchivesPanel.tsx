"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { ErrorState } from "./UiStates";
import { requestForm, requestJson, toUiError } from "../lib/ui/client";
import { currentMenuPath, pendingUpdates } from "../lib/ui/control-room";

/**
 * Control Room Produttore → Archivi ufficiali, flusso semplificato (Tony, 17/11/2026). In alto solo gli aggiornamenti da
 * completare, ognuno con una sola azione: «Completa aggiornamento» per un documento già validato e pubblicabile, «Carica il
 * file» per un documento mancante. Il caricamento si fa scegliendo o trascinando il file: tipo e periodo sono rilevati dal
 * contenuto quando è verificabile, la validazione parte subito e mostra direttamente l'unica conferma necessaria. La conferma
 * è legata alla versione mostrata (la schermata invia la sua impronta, il produttore non la trascrive); se l'autenticità non è
 * verificata serve la dichiarazione esplicita del produttore, che non è un'autenticazione presso la fonte. Il server ripete
 * ogni controllo (permessi, impronta e valori riletti dal file conservato, provenienza, duplicati e versioni) e risponde solo
 * al produttore (ADMIN di tenant_piattaforma): questa schermata non decide nulla sull'accesso. Dettagli tecnici, SHA-256,
 * storico e audit restano nella sezione espandibile.
 */
type Alert = { readonly alertId: string; readonly code: string; readonly document: string; readonly period: string; readonly officialLink: string; readonly reason: string; readonly instructions: readonly string[]; readonly uploadPath: string; readonly status: string; readonly statusLabel: string; readonly lastCheckedAt: string; readonly occurrences: number };
type DocumentView = { readonly code: string; readonly document: string; readonly acquisition: string; readonly officialLink: string; readonly uploadPath: string; readonly uploadable: boolean; readonly coveredPeriods: readonly string[]; readonly lastUpdate: string | null };
type HistoryEntry = { readonly at: string; readonly kind: string; readonly document: string; readonly period: string; readonly outcome: string; readonly detail: string; readonly actor: string | null; readonly documentId: string | null };
type Archive = { readonly source: string; readonly label: string; readonly status: string; readonly statusLabel: string; readonly lastUpdate: string | null; readonly periodCovered: string; readonly officialLinks: readonly string[]; readonly missing: readonly { readonly code: string; readonly document: string; readonly period: string; readonly statusLabel: string }[]; readonly alerts: readonly Alert[]; readonly documents: readonly DocumentView[]; readonly history: readonly HistoryEntry[] };
type Value = { readonly voltage: string; readonly year: number; readonly kind: string; readonly band: string; readonly centsPerKvarh: string; readonly thresholdRatio: string; readonly sheet: string; readonly cell: string };
type Preview = { readonly documentId: string; readonly code: string; readonly source: string; readonly period: string; readonly version: number; readonly originalName: string; readonly size: number; readonly sha256: string; readonly status: string; readonly uploadedAt: string; readonly provenance: { readonly level: string; readonly detail: string; readonly officialSha256: string | null; readonly comparison?: string }; readonly provenanceLabel: string; readonly checks: readonly { readonly code: string; readonly ok: boolean; readonly detail: string }[]; readonly warnings: readonly string[]; readonly values: readonly Value[]; readonly regulatoryValues?: readonly { readonly componentCode: string; readonly customerScope: string; readonly regulatoryVariant: string | null; readonly value: number; readonly unit: string }[]; readonly manualSourceUrl?: string; readonly manualPublicationDate?: string; readonly marketValues?: { readonly month: string; readonly f1: number; readonly f2: number; readonly f3: number; readonly hours: readonly number[] } | null; readonly structure: { readonly sheet: string | null; readonly titleCell: string | null; readonly years: readonly number[] } };
type CatalogItem = { readonly code: string; readonly source: string; readonly document: string; readonly uploadable: boolean };
type CoverageIssue = { readonly id: string; readonly kind: string; readonly kindLabel: string; readonly severity: string; readonly severityLabel: string; readonly archive: string; readonly componentName: string; readonly source: string; readonly officialLink: string; readonly periodLabel: string; readonly copies: readonly string[]; readonly detail: string; readonly action: string };
type ComponentCoverage = { readonly key: string; readonly name: string; readonly source: string; readonly officialLink: string; readonly expectedLabel: string; readonly lastAvailable: string | null; readonly missingLabel: string; readonly lastCheck: string | null; readonly lastData: string | null; readonly status: string; readonly statusLabel: string; readonly issues: readonly CoverageIssue[] };
type Coverage = { readonly generatedAt: string; readonly copies: readonly { readonly tenantId: string; readonly label: string; readonly platform: boolean }[]; readonly archives: readonly { readonly source: string; readonly status: string; readonly statusLabel: string; readonly components: readonly ComponentCoverage[]; readonly issues: number }[]; readonly alerts: readonly CoverageIssue[]; readonly counts: Readonly<Record<string, number>> };
type Model = { readonly archives: readonly Archive[]; readonly documents: readonly Preview[]; readonly catalog: readonly CatalogItem[]; readonly coverage?: Coverage | null; readonly coverageError?: string | null };
type Detected = { readonly code: string; readonly period: string; readonly basis: string };
type Destination = { readonly code: string; readonly period: string; readonly from: string };
type Pending =
  | { readonly kind: "PUBLISH"; readonly key: string; readonly source: string; readonly period: string; readonly code: string; readonly doc: Preview }
  | { readonly kind: "UPLOAD" | "MANUAL" | "SOURCE"; readonly key: string; readonly source: string; readonly archiveSource: string; readonly period: string; readonly code: string; readonly alert: Alert };

const when = (value: string | null) => value ? new Date(value).toLocaleString("it-IT", { timeZone: "Europe/Rome", dateStyle: "short", timeStyle: "short" }) : "mai";
const decimal = (value: string) => value.replace(".", ",");
const tone = (status: string) => status === "UP_TO_DATE" || status === "RESOLVED" || status === "VALIDATED" || status === "PUBLISHED" || status === "COVERED" || status === "ACQUIRED" ? "positive" : status === "NEVER_CHECKED" || status === "NOT_YET_DUE" || status === "FILE_UPLOADED" || status === "AWAITING_PUBLICATION" ? "" : "negative";
const COVERAGE_KIND_LABEL: Readonly<Record<string, string>> = { MISSING: "Dati mancanti", STALE: "Presenti ma non aggiornati", UNVERIFIED: "Dati non verificati", DIVERGENT: "Copie aziendali divergenti" };
const MONTH_NAMES = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
const periodText = (period: string) => /^\d{4}-\d{2}$/.test(period) ? `${MONTH_NAMES[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}` : period;
const KIND_LABEL: Readonly<Record<string, string>> = { CHECK: "Controllo", VALIDATION: "Validazione", PUBLICATION: "Pubblicazione" };
/** Control Room codes in plain Italian (the shared client only knows the app-wide ones): same wording as the server's answers. */
const CONTROL_ROOM_MESSAGES: Readonly<Record<string, string>> = {
  AUTHORIZATION_DENIED: "Riservato al produttore della piattaforma.",
  OFFICIAL_UPLOAD_TYPE_UNKNOWN: "Tipo di documento non riconosciuto dal contenuto del file: scegli documento e periodo manualmente.",
  OFFICIAL_UPLOAD_PERIOD_AMBIGUOUS: "Il file contiene più anni richiesti da alert aperti: scegli il periodo manualmente.",
  OFFICIAL_UPLOAD_PERIOD_UNDETERMINED: "Periodo non determinabile dal file: scegli il periodo manualmente.",
  OFFICIAL_UPLOAD_SIZE_INVALID: "File vuoto o oltre 2 MB.",
  OFFICIAL_UPLOAD_NOT_SUPPORTED: "Per questo documento il caricamento non è previsto: segui le istruzioni dell'archivio.",
  OFFICIAL_UPLOAD_FILE_MISSING: "Seleziona il file scaricato dalla fonte ufficiale.",
  OFFICIAL_UPLOAD_REJECTED: "Validazione non riuscita.",
  OFFICIAL_PUBLISH_DOCUMENT_NOT_FOUND: "Documento non trovato.",
  OFFICIAL_PUBLISH_NOT_VALIDATED: "Si pubblica solo un documento con tutti i controlli superati.",
  OFFICIAL_PUBLISH_CONFIRMATION_MISMATCH: "La conferma non corrisponde alla versione validata conservata: aggiorna la pagina e riprova.",
  OFFICIAL_PUBLISH_PROVENANCE_REJECTED: "Provenienza bloccata: valori diversi dal file della fonte ufficiale, o equivalenza non dimostrabile.",
  OFFICIAL_PUBLISH_PROVENANCE_ACK_REQUIRED: "Autenticità non verificata: serve la tua conferma esplicita.",
  OFFICIAL_PUBLISH_INTEGRITY_FAILED: "Il file conservato non corrisponde più alla sua impronta: pubblicazione bloccata.",
  OFFICIAL_PUBLISH_CONTENT_CHANGED: "La rilettura del file conservato non conferma i valori validati: pubblicazione bloccata.",
  OFFICIAL_PUBLISH_ALREADY_PUBLISHED: "Questa versione è già pubblicata.",
  OFFICIAL_PUBLISH_OLDER_VERSION: "È già pubblicata una versione più recente dello stesso documento e periodo.",
};
const MANUAL_CHOICE_CODES = new Set(["OFFICIAL_UPLOAD_TYPE_UNKNOWN", "OFFICIAL_UPLOAD_PERIOD_AMBIGUOUS", "OFFICIAL_UPLOAD_PERIOD_UNDETERMINED"]);
const REGULATORY_CODES = new Set(["ARERA_QUARTERLY_TABLES", "TERNA_CAPACITY_PDF", "TERNA_TIDE_PDF"]);
const errorText = (cause: unknown) => { const safe = toUiError(cause); return `${CONTROL_ROOM_MESSAGES[safe.code] ?? safe.message} (codice ${safe.code})`; };
/** Provenance levels the producer must explicitly accept (same list as the server's PROVENANCE_NEEDS_ACK). */
const NEEDS_ACK = new Set(["EQUIVALENT_TO_OFFICIAL_DOWNLOAD", "DECLARED_BY_PRODUCER"]);
const SHORT_PROVENANCE: Readonly<Record<string, string>> = {
  MATCHES_OFFICIAL_DOWNLOAD: "Provenienza verificata",
  EQUIVALENT_TO_OFFICIAL_DOWNLOAD: "Autenticità non verificata: valori identici al file ufficiale",
  DECLARED_BY_PRODUCER: "Autenticità non verificata: provenienza solo dichiarata",
  DIFFERS_FROM_OFFICIAL_DOWNLOAD: "Bloccato: diverso dal file ufficiale",
};
const dropZoneStyle = (active: boolean) => ({ display: "grid", gap: 6, placeItems: "center", padding: "26px 16px", border: `2px dashed ${active ? "var(--teal)" : "#b8c5d6"}`, borderRadius: 12, background: active ? "var(--teal-soft)" : "#fbfcfe", textAlign: "center" as const, cursor: "pointer" });

/** Control Room semplificata (Tony 14/12/2026): the section «Dati ufficiali» reads the model once and passes it here; the grouped
 *  problems are shown by the section itself, so here the coverage cards stay in the technical details (compact). */
export type ControlRoomArchivesModel = Model;
export default function OfficialArchivesPanel({ shared, compact = false }: { readonly shared?: { readonly model: Model | null; readonly reload: () => Promise<void> }; readonly compact?: boolean } = {}) {
  const [ownModel, setModel] = useState<Model | null>(null);
  const model = shared ? shared.model : ownModel;
  const [archive, setArchive] = useState("ARERA");
  const [target, setTarget] = useState<Destination | null>(null);
  const [manual, setManual] = useState(false);
  const [manualCode, setManualCode] = useState("ARERA_TIT_TABLE5_REACTIVE");
  const [manualPeriod, setManualPeriod] = useState(String(new Date().getFullYear()));
  const [manualSourceUrl, setManualSourceUrl] = useState("");
  const [manualPublicationDate, setManualPublicationDate] = useState("");
  // The confirmation lives only in this page's state: after a refresh nothing is confirmed and the checkbox starts unchecked.
  const [confirming, setConfirming] = useState<Preview | null>(null);
  const [acknowledge, setAcknowledge] = useState(false);
  const [rejected, setRejected] = useState<Preview | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const confirmRef = useRef<HTMLDivElement>(null);
  const uploadRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const sharedReload = shared?.reload;
  const load = useCallback(async () => { if (sharedReload) { await sharedReload(); return; } try { setModel(await requestJson<Model>("/api/system/control-room")); } catch (cause) { setError(errorText(cause)); } }, [sharedReload]);
  useEffect(() => { if (!sharedReload) void load(); }, [load, sharedReload]);
  // Deep link from an alert: #archivi-ufficiali?documento=CODE&periodo=YYYY sets where the next file goes.
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash.startsWith("#archivi-ufficiali")) return;
    const query = new URLSearchParams(hash.split("?")[1] ?? "");
    const requested = query.get("documento"); const requestedPeriod = query.get("periodo");
    if (requested && requestedPeriod) setTarget({ code: requested, period: requestedPeriod, from: "dal link dell'alert" });
  }, []);
  useEffect(() => { if (confirming) confirmRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [confirming]);

  const archives = model?.archives ?? [];
  const documents = model?.documents ?? [];
  const catalog = model?.catalog ?? [];
  const info = new Map(archives.flatMap((item) => item.documents.map((doc) => [doc.code, { ...doc, sourceLabel: item.label }] as const)));
  const nameOf = (code: string) => info.get(code)?.document ?? catalog.find((entry) => entry.code === code)?.document ?? code;
  const sourceOf = (code: string) => info.get(code)?.sourceLabel ?? catalog.find((entry) => entry.code === code)?.source ?? "";

  // What may still be published, from the documents and publications the server returned. The server decides again on publish
  // (NOT_VALIDATED, ALREADY_PUBLISHED, OLDER_VERSION, integrity and provenance): this only chooses which action to offer.
  // Same rules as the Riepilogo of the Control Room (pendingUpdates, Tony 14/12/2026).
  const { stateOf, publishable: latestPublishable, openAlerts } = pendingUpdates(archives, documents);
  const pending: Pending[] = [...latestPublishable.entries()].map(([key, doc]) => ({ kind: "PUBLISH" as const, key, source: sourceOf(doc.code), period: doc.period, code: doc.code, doc }));
  for (const { archive: item, alert } of openAlerts) {
    const key = `${alert.code}|${alert.period}`;
    const doc = info.get(alert.code);
    pending.push({ kind: doc?.uploadable ? "UPLOAD" : doc?.acquisition === "MANUAL_VERIFICATION" ? "MANUAL" : "SOURCE", key: `${key}|${alert.alertId}`, source: item.label, archiveSource: item.source, period: alert.period, code: alert.code, alert });
  }

  const destination: Destination | null = target ?? (manual ? { code: manualCode, period: manualPeriod, from: "scelto manualmente" } : null);
  async function act(key: string, work: () => Promise<string | undefined>) { if (busy) return; setBusy(key); setError(undefined); setNotice(undefined); try { const message = await work(); if (message) setNotice(message); await load(); } catch (cause) { setError(errorText(cause)); if (MANUAL_CHOICE_CODES.has(toUiError(cause).code)) setManual(true); } finally { setBusy(undefined); } }
  const complete = (doc: Preview) => { if (busy) return; setError(undefined); setNotice(undefined); setRejected(null); setAcknowledge(false); setConfirming(doc); };
  const cancel = () => { setConfirming(null); setAcknowledge(false); };
  const chooseUpload = (alert: Alert) => { setTarget({ code: alert.code, period: alert.period, from: "dall'aggiornamento da completare" }); setConfirming(null); setRejected(null); window.history.replaceState(null, "", `#archivi-ufficiali?documento=${encodeURIComponent(alert.code)}&periodo=${encodeURIComponent(alert.period)}`); uploadRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); fileRef.current?.focus(); };
  const openDetails = (source: string) => { setArchive(source); setDetailsOpen(true); window.setTimeout(() => detailsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0); };

  const upload = (file: File) => void act("validate", async () => {
    setConfirming(null); setRejected(null); setAcknowledge(false);
    const form = new FormData(); form.append("file", file);
    if (destination) { form.append("code", destination.code); form.append("period", destination.period); }
    if (destination && REGULATORY_CODES.has(destination.code)) { form.append("sourceUrl", manualSourceUrl.trim()); form.append("publicationDate", manualPublicationDate); }
    const result = await requestForm<{ readonly document: Preview; readonly duplicate: boolean; readonly detected: Detected | null }>("/api/system/control-room", form);
    const doc = result.document;
    const found = result.detected ? `Riconosciuto dal contenuto: ${nameOf(doc.code)}, periodo ${doc.period} (${result.detected.basis}). ` : "";
    if (doc.status !== "VALIDATED") { setRejected(doc); return `${found}Documento rifiutato dalla validazione: non si può pubblicare.`; }
    const state = stateOf(doc);
    if (state === "PUBLISHED") return `${found}Questo file è già pubblicato nell'archivio centrale: nessuna azione necessaria.`;
    if (state === "SUPERSEDED") return `${found}È già pubblicata una versione uguale o più recente per lo stesso documento e periodo: nessuna azione necessaria.`;
    setTarget(null); setConfirming(doc);
    return `${found}${result.duplicate ? `File già validato in precedenza (versione ${doc.version}): nessuna nuova versione.` : `Documento validato: versione ${doc.version}.`} Manca solo la conferma qui sotto.`;
  });
  const onFile = (event: ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) upload(file); };
  const onDrop = (event: DragEvent<HTMLElement>) => { event.preventDefault(); setDragOver(false); const file = event.dataTransfer.files?.[0]; if (file && !busy) upload(file); };
  const needsAck = Boolean(confirming && NEEDS_ACK.has(confirming.provenance.level));
  const canPublish = Boolean(confirming && stateOf(confirming) !== "BLOCKED" && (!needsAck || acknowledge) && !busy);
  const publish = () => void act("publish", async () => {
    if (!confirming) return undefined;
    // The confirmation is bound to the version shown: its fingerprint goes with it, the server compares it with the stored one and
    // re-reads the original. Nothing is typed by hand, nothing is published without this explicit click.
    const result = await requestJson<{ readonly publication: { readonly version: number; readonly sha256: string; readonly period: string } }>("/api/system/control-room", { method: "POST", body: JSON.stringify({ action: "publish", documentId: confirming.documentId, confirmSha256: confirming.sha256, acknowledgeDeclaredProvenance: needsAck && acknowledge }) });
    const name = nameOf(confirming.code);
    setConfirming(null); setAcknowledge(false);
    return `Aggiornamento completato: ${name}, periodo ${result.publication.period}, versione ${result.publication.version}. È nell'archivio centrale, valido per tutte le aziende clienti.`;
  });
  const confirmManual = (alert: Alert) => { const note = window.prompt("Cosa hai verificato sul sito ufficiale? (almeno 10 caratteri)"); if (!note) return; void act(alert.alertId, async () => { await requestJson("/api/system/control-room", { method: "POST", body: JSON.stringify({ action: "confirm", code: alert.code, period: alert.period, note }) }); return "Verifica registrata."; }); };
  const run = () => void act("run", async () => { const result = await requestJson<{ readonly checks: readonly unknown[] }>("/api/system/control-room", { method: "POST", body: JSON.stringify({ action: "run" }) }); return result.checks.length ? `Controlli eseguiti: ${result.checks.length}.` : "Nessun controllo previsto oggi."; });
  const current = archives.find((item) => item.source === archive);
  const coverage = model?.coverage ?? null;
  const coverageOf = (source: string) => coverage?.archives.find((item) => item.source === source);
  const relevant = coverage?.alerts.filter((item) => item.severity !== "INFO") ?? [];
  const informative = coverage?.alerts.filter((item) => item.severity === "INFO") ?? [];
  const issueCard = (item: CoverageIssue) => <article key={item.id} className="official-archive-alert">
    <strong>{item.componentName}</strong>
    <p><span className={`status-badge ${item.severity === "INFO" ? "" : "negative"}`}>{item.kindLabel}</span> · gravità {item.severityLabel.toLowerCase()} · {item.source}</p>
    <p><strong>Periodo:</strong> {item.periodLabel}<br /><strong>Copie:</strong> {item.copies.join(", ")}<br /><strong>Motivo:</strong> {item.detail}</p>
    <p><strong>Azione:</strong> {currentMenuPath(item.action)} <a href={item.officialLink} target="_blank" rel="noreferrer">Fonte ufficiale</a></p>
  </article>;

  const technical = (doc: Preview) => <details className="official-archive-technical"><summary>Dettagli tecnici del documento (SHA-256, valori, controlli)</summary>
    <div className="data-list">
      <div className="data-line"><span>File</span><strong>{doc.originalName} ({doc.size.toLocaleString("it-IT")} byte), versione {doc.version}, validato il {when(doc.uploadedAt)}</strong></div>
      <div className="data-line"><span>SHA-256 del file</span><strong><code>{doc.sha256}</code></strong></div>
      <div className="data-line"><span>SHA-256 riferimento ufficiale</span><strong>{doc.provenance.officialSha256 ? <code>{doc.provenance.officialSha256}</code> : "nessun riferimento valido"}<br /><small className="muted">{doc.provenance.detail}</small></strong></div>
      {doc.marketValues === undefined ? <div className="data-line"><span>Tabella trovata</span><strong>{doc.structure.sheet ? `foglio ${doc.structure.sheet}, titolo in ${doc.structure.titleCell}, anni ${doc.structure.years.join(", ")}` : "non trovata"}</strong></div> : null}
    </div>
    {doc.values.length ? <div className="responsive-table"><table><caption>Valori estratti (c€/kvarh), anno {doc.period}</caption><thead><tr><th>Tensione</th><th>Energia reattiva</th><th>Fascia</th><th>Valore</th><th>Soglia</th><th>Cella</th></tr></thead><tbody>{doc.values.filter((value) => Number(value.centsPerKvarh) > 0).map((value) => <tr key={value.cell}><td>{value.voltage}</td><td>{value.kind === "INJECTED" ? "immessa" : "prelevata"}</td><td>{value.band}</td><td>{decimal(value.centsPerKvarh)}</td><td>{value.kind === "INJECTED" ? "—" : `oltre ${Math.round(Number(value.thresholdRatio) * 100)}% dell'attiva`}</td><td>{value.sheet}!{value.cell}</td></tr>)}</tbody></table></div> : null}
    {/* Tony (20/11/2026): the GME PDF gives F1, F2, F3 only; no monthly value is recorded. */}
    {doc.marketValues ? <div className="responsive-table"><table><caption>PUN per fasce letto dal PDF GME (€/MWh), {periodText(doc.period)}: il valore mensile non è registrato</caption><thead><tr><th>Fascia</th><th>Ore</th><th>Valore</th></tr></thead><tbody>{(["f1", "f2", "f3"] as const).map((band, index) => <tr key={band}><td>{band.toUpperCase()}</td><td>{doc.marketValues!.hours[index]}</td><td>{decimal(String(doc.marketValues![band]))}</td></tr>)}</tbody></table></div> : null}
    {doc.regulatoryValues?.length ? <div className="responsive-table"><table><caption>Valori estratti dal documento, {doc.period}</caption><thead><tr><th>Componente</th><th>Ambito</th><th>Variante</th><th>Valore</th><th>Unità</th></tr></thead><tbody>{doc.regulatoryValues.map((value, index) => <tr key={`${value.componentCode}-${value.customerScope}-${index}`}><td>{value.componentCode}</td><td>{value.customerScope}</td><td>{value.regulatoryVariant ?? "—"}</td><td>{decimal(String(value.value))}</td><td>{value.unit}</td></tr>)}</tbody></table></div> : null}
    <div className="responsive-table"><table><caption>Controlli</caption><thead><tr><th>Controllo</th><th>Esito</th><th>Dettaglio</th></tr></thead><tbody>{doc.checks.map((check) => <tr key={check.code}><td>{check.code}</td><td><span className={`status-badge ${check.ok ? "positive" : "negative"}`}>{check.ok ? "Superato" : "Fallito"}</span></td><td className="official-archive-detail">{check.detail}</td></tr>)}</tbody></table></div>
    {doc.warnings.length ? <ul className="plain-list">{doc.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul> : null}
  </details>;

  return <section id="archivi-ufficiali" className="content-stack official-archives" aria-labelledby="official-archives-title">
    <div className="ui-card">
      {compact ? <div className="card-heading"><div><h3 id="official-archives-title">Aggiornamenti da completare</h3><p>Documenti ufficiali da caricare, confermare o pubblicare. Ogni pubblicazione vale per tutte le aziende clienti.</p></div></div> : <div className="card-heading"><div><p className="eyebrow">Control Room</p><h3 id="official-archives-title">Archivi ufficiali</h3><p>Archivio centrale dei dati ufficiali: ogni aggiornamento pubblicato qui vale per tutte le aziende clienti. Visibile solo al produttore della piattaforma.</p></div></div>}
      {error ? <ErrorState message={error} /> : null}{notice ? <p className="inline-success" role="status">{notice}</p> : null}
      {!model && !error ? <p className="muted">Caricamento degli archivi…</p> : null}
      {compact ? null : <h4 className="official-archives-subtitle">Aggiornamenti da completare</h4>}
      {model && pending.length === 0 ? <p className="notice-card"><span>Nessun documento da completare.{compact ? "" : " La copertura dei dati è qui sotto."}</span></p> : null}
      {pending.length ? <div className="official-archive-alerts" aria-label="Aggiornamenti da completare">{pending.map((item) => <article key={item.key} className="official-archive-alert">
        <strong>{nameOf(item.code)}</strong>
        <p>{item.source} · periodo {item.period}</p>
        {item.kind === "PUBLISH" ? <>
          <p>Validato il {when(item.doc.uploadedAt)} (versione {item.doc.version}), tutti i controlli superati. {SHORT_PROVENANCE[item.doc.provenance.level] ?? item.doc.provenanceLabel}.</p>
          <button className="button primary" type="button" disabled={Boolean(busy)} onClick={() => complete(item.doc)}>Completa aggiornamento</button>
        </> : <>
          <p>{item.alert.statusLabel}: {currentMenuPath(item.alert.reason)}</p>
          {item.kind === "UPLOAD" ? <button className="button primary" type="button" disabled={Boolean(busy)} onClick={() => chooseUpload(item.alert)}>Carica il file</button>
            : item.kind === "MANUAL" ? <button className="button primary" type="button" disabled={Boolean(busy)} onClick={() => confirmManual(item.alert)}>Conferma verifica</button>
            : <button className="button secondary" type="button" onClick={() => openDetails(item.archiveSource)}>Apri istruzioni</button>}
          {item.kind === "UPLOAD" ? <p className="muted">Scarica il file dalla <a href={item.alert.officialLink} target="_blank" rel="noreferrer">fonte ufficiale</a> senza aprirlo né salvarlo di nuovo.</p> : null}
        </>}
      </article>)}</div> : null}
      {compact ? null : <>
      <h4 className="official-archives-subtitle" id="official-coverage-title">Anomalie nei dati</h4>
      {model?.coverageError ? <ErrorState message={model.coverageError} /> : null}
      {coverage ? <section aria-labelledby="official-coverage-title">
        <div className="metric-grid official-coverage-counts" aria-label="Anomalie per tipo">{(["MISSING", "STALE", "UNVERIFIED", "DIVERGENT"] as const).map((kind) => <div key={kind} className="metric-card"><span>{COVERAGE_KIND_LABEL[kind]}</span><strong>{coverage.counts[kind] ?? 0}</strong></div>)}</div>
        {relevant.length === 0 ? <p className="notice-card"><span>Nessun dato mancante, fermo o divergente nei periodi attesi.</span></p> : <div className="official-archive-alerts" aria-label="Anomalie da risolvere">{relevant.map(issueCard)}</div>}
        {informative.length ? <details className="official-archive-technical"><summary>Avvisi informativi ({informative.length})</summary><div className="official-archive-alerts">{informative.map(issueCard)}</div></details> : null}
        <p className="muted">Alert calcolati a ogni apertura leggendo gli archivi ({coverage.copies.map((copy) => copy.label).join(", ")}): non scrivono tariffe e non correggono nulla. Lo stato del monitoraggio, cioè i controlli eseguiti, è indicato a parte.</p>
      </section> : null}
      </>}
      {compact ? null : <div className="metric-grid official-archive-tabs" style={{ marginTop: 16 }} aria-label="Stato degli archivi">{archives.map((item) => { const cov = coverageOf(item.source); return <button key={item.source} type="button" className="metric-card official-archive-tab" onClick={() => openDetails(item.source)}><span>Archivio</span><strong>{item.label}</strong>{cov ? <span className={`status-badge ${cov.status === "COMPLETE" ? "positive" : "negative"}`}>Dati: {cov.statusLabel.toLowerCase()}{cov.issues ? ` (${cov.issues})` : ""}</span> : null}<span className={`status-badge ${tone(item.status)}`}>{item.statusLabel}</span><small>Ultimo controllo o pubblicazione: {when(item.lastUpdate)}</small></button>; })}</div>}
    </div>

    {confirming ? <div className="ui-card official-archive-publish" ref={confirmRef} role="region" aria-label="Conferma aggiornamento">
      <h3>Completa aggiornamento</h3>
      <div className="data-list">
        <div className="data-line"><span>Fonte e periodo</span><strong>{sourceOf(confirming.code)} · {confirming.period}</strong></div>
        <div className="data-line"><span>Documento</span><strong>{nameOf(confirming.code)}<br /><small className="muted">file {confirming.originalName}, versione {confirming.version}, validato il {when(confirming.uploadedAt)}</small></strong></div>
        <div className="data-line"><span>Provenienza</span><strong><span className={`status-badge ${confirming.provenance.level === "MATCHES_OFFICIAL_DOWNLOAD" ? "positive" : "negative"}`}>{SHORT_PROVENANCE[confirming.provenance.level] ?? confirming.provenance.level}</span><br /><small className="muted">{confirming.provenanceLabel}</small></strong></div>
        <div className="data-line"><span>Controlli</span><strong>{confirming.checks.filter((check) => check.ok).length} su {confirming.checks.length} superati{confirming.values.length ? ` · ${confirming.values.filter((value) => Number(value.centsPerKvarh) > 0).length} valori ${confirming.period} letti` : ""}{confirming.regulatoryValues?.length ? ` · ${confirming.regulatoryValues.length} valori regolatori letti` : ""}</strong></div>
      </div>
      {confirming.regulatoryValues?.length ? <div className="responsive-table"><table><caption>Valori da approvare per {confirming.period}</caption><thead><tr><th>Componente</th><th>Ambito</th><th>Valore</th><th>Unità</th></tr></thead><tbody>{confirming.regulatoryValues.map((value, index) => <tr key={`${value.componentCode}-${value.customerScope}-${index}`}><td>{value.componentCode}</td><td>{value.customerScope}</td><td>{decimal(String(value.value))}</td><td>{value.unit}</td></tr>)}</tbody></table></div> : null}
      {confirming.provenance.level === "EQUIVALENT_TO_OFFICIAL_DOWNLOAD" ? <p className="warning-text"><strong>Autenticità non verificata.</strong> Il file non è identico a quello scaricato ora dal sito {sourceOf(confirming.code)}: l&apos;impronta è diversa, mentre i valori tariffari {confirming.period} coincidono. Valori identici non provano che il file provenga dalla fonte ufficiale, e la piattaforma non può attestarlo.</p> : null}
      {confirming.provenance.level === "DECLARED_BY_PRODUCER" ? <p className="warning-text"><strong>Autenticità non verificata.</strong> Il confronto con il sito {sourceOf(confirming.code)} non è stato possibile ({confirming.provenance.detail}). La provenienza è solo dichiarata da te e la piattaforma non può attestarla.</p> : null}
      {confirming.provenance.level === "MATCHES_OFFICIAL_DOWNLOAD" ? <p className="notice-card"><span>Il file è identico a quello scaricato dal sito ufficiale durante la validazione.</span></p> : null}
      <p className="notice-card"><span>Pubblicazione centralizzata: i nuovi valori entrano nell&apos;archivio centrale e valgono per tutte le aziende clienti. La versione precedente resta nello storico.</span></p>
      {needsAck ? <label className="check-field"><input type="checkbox" checked={acknowledge} onChange={(event) => setAcknowledge(event.target.checked)} />Ho controllato io questo file e decido di pubblicarlo. So che la piattaforma non ne ha verificato l&apos;autenticità presso la fonte: la mia conferma è registrata a mio nome e non equivale a un&apos;autenticazione {sourceOf(confirming.code)}.</label> : null}
      <div className="button-row"><button className="button primary" type="button" disabled={!canPublish} onClick={publish}>{busy === "publish" ? "Pubblicazione in corso" : "Pubblica per tutte le aziende"}</button><button className="button secondary" type="button" disabled={Boolean(busy)} onClick={cancel}>Annulla</button></div>
      {technical(confirming)}
    </div> : null}

    <div className="ui-card" ref={uploadRef} id="archivi-ufficiali-caricamento">
      <div className="card-heading"><div><h3>Carica un nuovo documento</h3><p>Il file viene validato subito: se è pubblicabile ti resta solo la conferma.</p></div></div>
      <label htmlFor="official-file" style={dropZoneStyle(dragOver)} onDragOver={(event) => { event.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={onDrop}>
        <strong>{busy === "validate" ? "Validazione in corso…" : "Trascina qui il file ufficiale o fai clic per sceglierlo"}</strong>
        <small className="muted">{destination ? `Destinazione: ${nameOf(destination.code)}, periodo ${destination.period} (${destination.from}).` : "Documento e periodo riconosciuti dal contenuto del file, non dal nome."} File .xlsx o .pdf, massimo 2 MB.</small>
        <input ref={fileRef} id="official-file" className="visually-hidden" type="file" accept=".xlsx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={Boolean(busy)} onChange={onFile} />
      </label>
      {target ? <div className="button-row"><button className="button secondary compact" type="button" onClick={() => { setTarget(null); window.history.replaceState(null, "", "#archivi-ufficiali"); }}>Rileva documento e periodo dal file</button></div> : null}
      <details className="official-archive-technical" open={manual} onToggle={(event) => setManual((event.currentTarget as HTMLDetailsElement).open)}><summary>Scegli documento e periodo manualmente</summary>
        <div className="form-grid">
          <div className="form-field"><label htmlFor="official-document">Documento</label><select id="official-document" value={manualCode} onChange={(event) => { const code = event.target.value; setManualCode(code); setTarget(null); if (REGULATORY_CODES.has(code)) setManualPeriod(`${new Date().getFullYear()}-Q${Math.floor(new Date().getMonth() / 3) + 1}`); }}>{catalog.filter((entry) => entry.uploadable).map((entry) => <option key={entry.code} value={entry.code}>{entry.document}</option>)}</select></div>
          <div className="form-field"><label htmlFor="official-period">Periodo di competenza (AAAA, AAAA-MM o AAAA-Q1…Q4)</label><input id="official-period" pattern="20[0-9]{2}(-([0-9]{2}|Q[1-4]))?" value={manualPeriod} onChange={(event) => { setManualPeriod(event.target.value.trim()); setTarget(null); }} /></div>
          {REGULATORY_CODES.has(destination?.code ?? manualCode) ? <><div className="form-field"><label htmlFor="official-source-url">Collegamento diretto al file ufficiale</label><input id="official-source-url" type="url" placeholder="https://…" value={manualSourceUrl} onChange={(event) => setManualSourceUrl(event.target.value)} /></div><div className="form-field"><label htmlFor="official-publication-date">Data di pubblicazione del documento</label><input id="official-publication-date" type="date" value={manualPublicationDate} onChange={(event) => setManualPublicationDate(event.target.value)} /></div></> : null}
        </div>
      </details>
      {rejected ? <div className="official-archive-preview" role="region" aria-label="Documento rifiutato">
        <p className="warning-text"><strong>Documento rifiutato</strong> ({nameOf(rejected.code)}, periodo {rejected.period}, versione {rejected.version}): non si può pubblicare. Carica il file corretto.</p>
        <ul className="plain-list">{rejected.checks.filter((check) => !check.ok).map((check) => <li key={check.code}>{check.detail}</li>)}</ul>
        {technical(rejected)}
      </div> : null}
    </div>

    <details className="ui-card official-archive-technical" ref={detailsRef} open={detailsOpen} onToggle={(event) => setDetailsOpen((event.currentTarget as HTMLDetailsElement).open)}>
      <summary><strong>{compact ? "Archivi ufficiali: copertura, istruzioni, storico e audit" : "Dettagli tecnici, storico e audit"}</strong></summary>
      <p className="muted">Ogni validazione e pubblicazione è registrata nell&apos;audit con autore, impronta SHA-256 e provenienza; il contenuto dei file non entra nell&apos;audit.</p>
      <div className="button-row"><button className="button secondary" type="button" disabled={Boolean(busy)} onClick={run}>{busy === "run" ? "Controlli in corso" : "Esegui ora i controlli programmati"}</button></div>
      <div className="vector-tabs" role="tablist" aria-label="Archivi">{archives.map((item) => <button key={item.source} role="tab" type="button" aria-selected={archive === item.source} className={archive === item.source ? "active" : ""} onClick={() => setArchive(item.source)}>{item.label}</button>)}</div>
      {current ? <div role="tabpanel" aria-label={`Archivio ${current.label}`}>
        <h4 className="official-archives-subtitle">Copertura per componente</h4>
        {coverageOf(current.source) ? <div className="responsive-table"><table><thead><tr><th>Componente</th><th>Fonte</th><th>Periodo atteso</th><th>Ultimo periodo</th><th>Periodi mancanti</th><th>Ultimo controllo</th><th>Ultimo dato</th><th>Stato</th></tr></thead><tbody>{coverageOf(current.source)!.components.map((component) => <tr key={component.key}><td>{component.name}</td><td><a href={component.officialLink} target="_blank" rel="noreferrer">{component.source}</a></td><td>{component.expectedLabel}</td><td>{component.lastAvailable ? periodText(component.lastAvailable) : "nessuno"}</td><td>{component.missingLabel}</td><td>{when(component.lastCheck)}</td><td>{when(component.lastData)}</td><td><span className={`status-badge ${component.status === "COMPLETE" ? "positive" : component.issues.every((issue) => issue.severity === "INFO") ? "" : "negative"}`}>{component.statusLabel}</span></td></tr>)}</tbody></table></div> : <p className="muted">Copertura non disponibile.</p>}
        <h4 className="official-archives-subtitle">Monitoraggio</h4>
        <p>Stato del monitoraggio: {current.statusLabel}. Ultimo controllo o pubblicazione: {when(current.lastUpdate)}. Periodi controllati: {current.periodCovered}.</p>
        <div className="data-list">{current.documents.map((doc) => <div key={doc.code} className="data-line"><span>{doc.document}<br /><a href={doc.officialLink} target="_blank" rel="noreferrer">Fonte ufficiale</a></span><strong>{doc.coveredPeriods.length ? `Coperto: ${doc.coveredPeriods.join(", ")}` : "Nessun periodo coperto"}<br /><small className="muted">{doc.acquisition === "AUTOMATIC" ? "Acquisizione automatica" : doc.acquisition === "MANUAL_UPLOAD" ? doc.uploadable ? "Caricamento in Archivi ufficiali" : "Caricamento dalla scheda esistente" : "Verifica manuale"} · {when(doc.lastUpdate)}</small></strong></div>)}</div>
        <h4 className="official-archives-subtitle">Alert e istruzioni</h4>
        {current.alerts.filter((alert) => alert.status !== "RESOLVED").length === 0 ? <p className="muted">Nessun documento mancante.</p> : <div className="official-archive-alerts">{current.alerts.filter((alert) => alert.status !== "RESOLVED").map((alert) => <article key={alert.alertId} className="official-archive-alert"><strong>{alert.document}</strong><p>Periodo {alert.period} · <span className={`status-badge ${tone(alert.status)}`}>{alert.statusLabel}</span> · {alert.occurrences} controlli · ultimo {when(alert.lastCheckedAt)}</p>
          <p><strong>Motivo:</strong> {currentMenuPath(alert.reason)}</p><ol className="plain-list">{alert.instructions.map((step) => <li key={step}>{currentMenuPath(step)}</li>)}</ol><p className="muted">Link ufficiale: <a href={alert.officialLink} target="_blank" rel="noreferrer">{alert.officialLink}</a><br />Percorso: {currentMenuPath(alert.uploadPath)}</p></article>)}</div>}
        <h4 className="official-archives-subtitle">Storico importazioni</h4>
        {current.history.length === 0 ? <p className="muted">Nessuna operazione registrata.</p> : <div className="responsive-table"><table><thead><tr><th>Quando</th><th>Operazione</th><th>Documento</th><th>Periodo</th><th>Esito</th><th>Dettaglio</th><th>Azione</th></tr></thead><tbody>{current.history.map((entry, index) => {
          const doc = entry.kind === "VALIDATION" && entry.documentId ? documents.find((item) => item.documentId === entry.documentId) : undefined;
          return <tr key={`${entry.at}-${index}`}><td>{when(entry.at)}</td><td>{KIND_LABEL[entry.kind] ?? entry.kind}</td><td>{entry.document}</td><td>{entry.period}</td><td><span className={`status-badge ${tone(entry.outcome)}`}>{entry.outcome}</span></td><td className="official-archive-detail">{entry.detail}{entry.actor ? ` · ${entry.actor}` : ""}</td><td>{doc && stateOf(doc) === "PUBLISHABLE" ? <button className="button secondary compact" type="button" disabled={Boolean(busy)} onClick={() => complete(doc)}>Completa aggiornamento</button> : null}</td></tr>;
        })}</tbody></table></div>}
      </div> : null}
    </details>
  </section>;
}
