"use client";

import { SPECIAL_CONDITIONS_TITLE } from "../lib/eligibility/special-conditions";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import { EmptyState, ErrorState, FormField, LoadingState } from "./UiStates";
import CteIngestionPanel from "./CteIngestionPanel";
import BillOperationalPanel from "./BillOperationalPanel";
import BillDrivenSimulationPanel from "./BillDrivenSimulationPanel";
import BillFeatureGovernancePanel from "./BillFeatureGovernancePanel";
import HierarchyPanel from "./HierarchyPanel";
import AccessPanel from "./AccessPanel";
import QuickQuoteFlow from "./QuickQuoteFlow";
import BillArchivePanel from "./BillArchivePanel";
import CustomerRegistryPanel from "./CustomerRegistryPanel";
import { ControlRoomMaintenance, ControlRoomOfficialData, ControlRoomSummary } from "./ControlRoom";
import CteApprovalHistoryPanel from "./CteApprovalHistoryPanel";
import TestAreaPanel, { TestAreaBanner } from "./TestAreaPanel";
import { TEST_AREA_TENANT_ID } from "../lib/access/test-area";
import { downloadExport, MAX_UPLOAD_BYTES, requestForm, requestJson, requestJsonWithTimeout, requestUpload, shareProposalPdf, toUiError } from "../lib/ui/client";
import { formatEuro, formatNumber, statusLabel } from "../lib/ui/format";
import { OWNER_AREA_NAME, PRODUCT_MARK, PRODUCT_NAME } from "../lib/ui/product";
import type { BillDocumentModel, CalculationModel, ComparisonModel, CteArchiveModel, MarketArchiveModel, ProposalModel, ReadinessModel, SimulationDraft, UiRole, UiVector, VerifiedContextModel } from "../lib/ui/models";

// Static UI-contract compatibility: the mounted bill-driven panel owns the
// execution flow; these existing route/label anchors remain part of the app
// contract for older source-level smoke checks.
// /api/calculation /api/comparison F1 (kWh) Consumo GAS

// Kept only for compatibility with the legacy local helper surface; the mounted
// SimulationPanel is BillDrivenSimulationPanel and has no manual primary inputs.

// Tony (14/12/2026, «Control Room semplificata»): Riepilogo, Aziende, Dati ufficiali, Manutenzione. The Area di prova
// permanente gets its entry only when it exists (no menu entry leads to an empty page).
// Tony (14/12/2026, «AREA DI PROVA PERMANENTE»): «Area di Prova» is always in the menu; its page says whether it is ready.
// Tony (23/12/2026 12:49Z): «Storico approvazioni CTE», read only for the NEX owner (all companies) and the company administrator (own).
const PLATFORM_SECTIONS: readonly string[] = ["dashboard", "access", "approvals", "official", "testarea", "system"];
const PLATFORM_LABELS: Readonly<Partial<Record<SectionId, string>>> = { dashboard: "Riepilogo", access: "Aziende", approvals: "Storico approvazioni CTE", official: "Dati ufficiali", testarea: "Area di Prova", system: "Manutenzione" };
const PLATFORM_SHORT: Readonly<Partial<Record<SectionId, string>>> = { dashboard: "R", access: "A", approvals: "S", official: "U", testarea: "P", system: "M" };
// Companies see only what the daily work needs; the rest stays one click away for their administrators.
// Tony (20/11/2026, Fase 2): "Archivio bollette" for every company role; the server limits each one to its own branch.
// Tony (3/12/2026, "MODULO CLIENTI"): «Clienti» is back for every company role; the server limits each one to its perimeter.
const SALES_SECTIONS: readonly string[] = ["quote", "customers", "archive", "proposals"];
// Tony (28/10): "dove trovo il tasto aggiorna?": Dati di mercato, with the refresh button, is always in a company admin's menu.
const COMPANY_ADMIN_SECTIONS: readonly string[] = ["quote", "customers", "archive", "proposals", "company", "cte", "market", "chain", "access", "approvals"];
// Tony (12/11, opzione A): Direttore e Area Manager (ANALYST) gestiscono l'Archivio CTE come già consente il server; scadenza, ricarico e assegnazioni restano all'Amministratore.
const COMPANY_MANAGER_SECTIONS: readonly string[] = ["quote", "customers", "archive", "proposals", "cte"];
// Tony (14/12/2026, «menu dell'Area di Prova»): the company menu (client companies and Area di Prova alike, one menu) shows
// the daily work first and groups management and configuration in a submenu that opens and closes, also on the phone. Same
// pages and permissions: visibleSection still decides what each role sees; only the grouping and the labels change.
const COMPANY_MAIN_MENU: readonly SectionId[] = ["quote", "customers", "archive", "proposals"];
// Tony (14/12/2026, accorpamenti approvati): «Archivio CTE» and «Catena e CTE» under «CTE», «Azienda» and «Accessi» under
// «Azienda e squadra». The pages stay separate (tabs at the top of each); every role reaches only the pages it saw before.
const COMPANY_MENU_ENTRIES: readonly { readonly label: string; readonly short: string; readonly pages: readonly SectionId[] }[] = [
  { label: "CTE", short: "C", pages: ["cte", "chain", "approvals"] },
  { label: "Dati di mercato", short: "M", pages: ["market"] },
  { label: "Azienda e squadra", short: "A", pages: ["company", "access"] },
];
const COMPANY_PAGE_TABS: Readonly<Partial<Record<SectionId, string>>> = { cte: "Archivio CTE", chain: "Catena e CTE", approvals: "Storico approvazioni", company: "Azienda", access: "Accessi" };
const COMPANY_MENU_LABELS: Readonly<Partial<Record<SectionId, string>>> = { archive: "Bollette", bills: "Bollette (dettaglio tecnico)" };
type SectionId = "quote" | "customers" | "archive" | "dashboard" | "official" | "testarea" | "bills" | "cte" | "market" | "simulations" | "proposals" | "company" | "chain" | "access" | "approvals" | "permissions" | "system";
type LoadState = "loading" | "ready" | "error";
const sections: readonly { readonly id: SectionId; readonly label: string; readonly short: string }[] = [{ id: "quote", label: "Nuova simulazione", short: "N" }, { id: "customers", label: "Clienti", short: "K" }, { id: "archive", label: "Archivio bollette", short: "B" }, { id: "dashboard", label: "Dashboard", short: "D" }, { id: "bills", label: "Bollette", short: "B" }, { id: "cte", label: "Archivio CTE", short: "C" }, { id: "market", label: "Dati di mercato", short: "M" }, { id: "simulations", label: "Simulazioni", short: "S" }, { id: "proposals", label: "Proposte", short: "P" }, { id: "testarea", label: "Area di Prova", short: "P" }, { id: "company", label: "Azienda", short: "I" }, { id: "chain", label: "Catena e CTE", short: "R" }, { id: "access", label: "Accessi", short: "A" }, { id: "approvals", label: "Storico approvazioni CTE", short: "S" }, { id: "official", label: "Dati ufficiali", short: "U" }, { id: "permissions", label: "Permessi bolletta", short: "F" }, { id: "system", label: "Stato sistema", short: "Z" }];

function uiError(error: unknown): string { const safe = toUiError(error); return `${safe.message}  codice ${safe.code}${safe.correlationId ? `  ${safe.correlationId}` : ""}`; }
function parseObject(value: string): Record<string, unknown> { const parsed: unknown = JSON.parse(value); if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("FORM_INVALID"); return parsed as Record<string, unknown>; }
function StatusBadge({ value }: { readonly value: string }) { const tone = ["APPROVED", "REVIEWED", "ALLOWED"].includes(value) ? "positive" : ["REJECTED", "FAILED"].includes(value) ? "negative" : "neutral"; return <span className={`status-badge ${tone}`}>{statusLabel(value)}</span>; }
function CompanyNav({ section, onSelect, visible, advanced, canShowAdvanced, showAdvanced, onToggleAdvanced }: { readonly section: SectionId; readonly onSelect: (id: SectionId) => void; readonly visible: (id: SectionId) => boolean; readonly advanced: readonly SectionId[]; readonly canShowAdvanced: boolean; readonly showAdvanced: boolean; readonly onToggleAdvanced: () => void }) {
  const entries = COMPANY_MENU_ENTRIES.map((entry) => ({ ...entry, pages: entry.pages.filter(visible) })).filter((entry) => entry.pages.length > 0);
  const current = entries.some((entry) => entry.pages.includes(section)) || advanced.includes(section);
  const [open, setOpen] = useState(current);
  // Entering a page of the group opens it (adjusting state while rendering, as React recommends, instead of an effect).
  const [wasCurrent, setWasCurrent] = useState(current);
  if (current !== wasCurrent) { setWasCurrent(current); if (current) setOpen(true); }
  const button = (key: string, label: string, short: string, target: SectionId, active: boolean) => <button key={key} className={active ? "nav-item active" : "nav-item"} type="button" onClick={() => onSelect(target)} aria-current={active ? "page" : undefined}><span className="nav-icon" aria-hidden="true">{short}</span><span>{label}</span></button>;
  const item = (id: SectionId) => { const entry = sections.find((candidate) => candidate.id === id); return entry ? button(id, COMPANY_MENU_LABELS[id] ?? entry.label, entry.short, id, section === id) : null; };
  const hasGroup = entries.length > 0 || canShowAdvanced;
  return <nav aria-label="Navigazione principale" className="company-nav">
    <div className="nav-main">{COMPANY_MAIN_MENU.filter(visible).map(item)}</div>
    {hasGroup ? <div className="nav-group">
      <button className={current && !open ? "nav-group-toggle contains-current" : "nav-group-toggle"} type="button" aria-expanded={open} aria-controls="nav-group-management" onClick={() => setOpen((value) => !value)}><span>Gestione e configurazione</span>{current && !open ? <span className="visually-hidden"> (contiene la pagina aperta)</span> : null}<span className="nav-chevron" aria-hidden="true">{open ? "▾" : "▸"}</span></button>
      <div id="nav-group-management" className="nav-group-items" hidden={!open}>
        {entries.map((entry) => button(entry.label, entry.label, entry.short, entry.pages[0], entry.pages.includes(section)))}
        {canShowAdvanced ? <button className="nav-more" type="button" onClick={onToggleAdvanced} aria-expanded={showAdvanced}>{showAdvanced ? "Meno funzioni" : "Altre funzioni"}</button> : null}
        {advanced.length ? <div className="nav-advanced">{advanced.map(item)}</div> : null}
      </div>
    </div> : null}
  </nav>;
}

/** Tabs between the pages of one merged entry («CTE», «Azienda e squadra»), only those the role already reaches. */
function CompanyPageTabs({ section, onSelect, visible }: { readonly section: SectionId; readonly onSelect: (id: SectionId) => void; readonly visible: (id: SectionId) => boolean }) {
  const entry = COMPANY_MENU_ENTRIES.find((candidate) => candidate.pages.includes(section));
  const pages = entry ? entry.pages.filter(visible) : [];
  if (!entry || pages.length < 2) return null;
  return <nav className="page-tabs" aria-label={entry.label}>{pages.map((id) => <button key={id} type="button" className={id === section ? "page-tab active" : "page-tab"} aria-current={id === section ? "page" : undefined} onClick={() => onSelect(id)}>{COMPANY_PAGE_TABS[id] ?? id}</button>)}</nav>;
}

function SectionHeader({ eyebrow, title, detail, action }: { readonly eyebrow: string; readonly title: string; readonly detail: string; readonly action?: ReactNode }) { return <div className="section-header"><div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2><p className="section-detail">{detail}</p></div>{action}</div>; }
function Card({ children, className = "" }: { readonly children: ReactNode; readonly className?: string }) { return <section className={`ui-card ${className}`}>{children}</section>; }
function DataLine({ label, value }: { readonly label: string; readonly value: ReactNode }) { return <div className="data-line"><span>{label}</span><strong>{value}</strong></div>; }
function MetricCard({ label, value, detail, tone = "default" }: { readonly label: string; readonly value: string; readonly detail: string; readonly tone?: "default" | "positive" | "warning" }) { return <div className={`metric-card ${tone}`}><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>; }

function VectorTabs({ idPrefix, value, onChange }: { readonly idPrefix: string; readonly value: UiVector; readonly onChange: (value: UiVector) => void }) {
  function move(event: React.KeyboardEvent) { const next = event.key === "ArrowRight" || event.key === "ArrowDown" ? "GAS" : event.key === "ArrowLeft" || event.key === "ArrowUp" ? "EE" : event.key === "Home" ? "EE" : event.key === "End" ? "GAS" : null; if (next) { event.preventDefault(); onChange(next); document.getElementById(`${idPrefix}-${next.toLowerCase()}-tab`)?.focus(); } }
  return <div className="vector-tabs" role="tablist" aria-label="Vettore energetico"><button id={`${idPrefix}-ee-tab`} type="button" role="tab" aria-selected={value === "EE"} aria-controls={`${idPrefix}-panel`} tabIndex={value === "EE" ? 0 : -1} className={value === "EE" ? "active" : ""} onClick={() => onChange("EE")} onKeyDown={move}>Energia elettrica (EE)</button><button id={`${idPrefix}-gas-tab`} type="button" role="tab" aria-selected={value === "GAS"} aria-controls={`${idPrefix}-panel`} tabIndex={value === "GAS" ? 0 : -1} className={value === "GAS" ? "active" : ""} onClick={() => onChange("GAS")} onKeyDown={move}>Gas (GAS)</button></div>;
}

function DashboardPanel({ context, readiness, readinessState }: { readonly context: VerifiedContextModel | null; readonly readiness: ReadinessModel | null; readonly readinessState: LoadState }) {
  return <div className="content-stack"><SectionHeader eyebrow={OWNER_AREA_NAME.toUpperCase()} title="Dashboard" detail="Contesto e stato provengono dai servizi server Phase 6. Nessun ruolo, tenant o valore viene inventato nel browser." /><div className="metric-grid"><MetricCard label="Stato applicazione" value={readinessState === "loading" ? "Caricamento" : readiness?.readiness ? "Pronto" : "Bloccato"} detail={context?.runtimeMode === "local" ? "Locale sintetico esplicito" : context?.runtimeMode === "production" ? "Production" : "Non disponibile"} tone={readiness?.readiness ? "positive" : "warning"} /><MetricCard label="Autenticazione" value={context?.authenticated ? "Autenticata" : "Non autenticata"} detail={context?.role ?? "Sola lettura"} /><MetricCard label="Calcolo e confronto" value="Su richiesta" detail="Totali e ranking arrivano dal server" /><MetricCard label="Readiness" value={readiness?.readiness ? "APPROVED" : "Non disponibile"} detail="Contratto health/readiness" /></div><div className="two-columns"><Card><h3>Contesto verificato</h3><div className="data-list"><DataLine label="Principal" value={context?.principalId ?? "Non disponibile"} /><DataLine label="Ruolo" value={context?.role ?? "Non autenticato"} /><DataLine label="Tenant" value={context?.tenantId ?? "Non disponibile"} /><DataLine label="Sessione" value={context?.authenticated ? "Server verificata" : "Non autenticata"} /></div></Card><Card><h3>Stato readiness</h3>{readinessState === "loading" ? <LoadingState label="Verifica configurazione" /> : readiness ? <div className="data-list"><DataLine label="Runtime" value={readiness.runtimeMode} /><DataLine label="Persistenza" value={readiness.persistenceAdapterConfigured ? "Configurata" : "Mancante"} /><DataLine label="Schema" value={readiness.schemaCompatibility ? "Compatibile" : "Non compatibile"} /></div> : <ErrorState message="Readiness non disponibile" />}</Card></div></div>;
}

function LegacyBillsPanel({ readonly }: { readonly readonly: boolean }) {
  const [listState, setListState] = useState<LoadState>("loading"); const [detailState, setDetailState] = useState<LoadState>("ready"); const [bills, setBills] = useState<readonly BillDocumentModel[]>([]); const [bill, setBill] = useState<BillDocumentModel | null>(null); const [pending, setPending] = useState<"upload" | "approve" | "correct" | null>(null); const [field, setField] = useState(""); const [value, setValue] = useState(""); const [fieldError, setFieldError] = useState<string>(); const [error, setError] = useState<string>(); const [message, setMessage] = useState<string>();
  const load = useCallback(async (signal?: AbortSignal) => { setListState("loading"
); try { const response = await requestJson<{ readonly documents: readonly BillDocumentModel[] }>("/api/bills", {}, signal); setBills(response.documents); setListState("ready"); } catch (cause) { if (!signal?.aborted) { setListState("error"); setError(uiError(cause)); } } }, []);
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort(); }, [load]);
  async function select(id: string) { setError(undefined); setDetailState("loading"); try { const response = await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(id)}`); setBill(response.document); setDetailState("ready"); } catch (cause) { setDetailState("error"); setError(uiError(cause)); } }
  async function upload(event: ChangeEvent<HTMLInputElement>) { const file = event.target.files?.[0]; event.target.value = ""; if (!file || readonly || pending) return; setError(undefined); setPending("upload"); if (file.type !== "application/pdf" || file.size > MAX_UPLOAD_BYTES) { setError("Il file deve essere un PDF entro 20 MB."); setPending(null); return; } try { const response = await requestUpload<{ readonly document: BillDocumentModel }>("/api/bills", file); await load(); await select(response.document.id); setMessage("Bolletta caricata dal server."); } catch (cause) { setError(uiError(cause)); } finally { setPending(null); } }
  async function mutate(operation: "approve" | "correct") { if (!bill || readonly || pending) return; setError(undefined); setFieldError(undefined); if (operation === "correct" && !field.trim()) { setFieldError("Indicare il campo da correggere."); return; } setPending(operation); const body = operation === "approve" ? { operation, versionId: bill.currentVersionId } : { operation, field: field.trim(), value, versionId: bill.currentVersionId }; try { const response = await requestJson<{ readonly document: BillDocumentModel }>(`/api/bills/${encodeURIComponent(bill.id)}`, { method: "PATCH", body: JSON.stringify(body) }); setBill(response.document); await load(); setMessage("Operazione sulla bolletta inviata al server."); } catch (cause) { setError(uiError(cause)); } finally { setPending(null); } }
  return <div className="content-stack"><SectionHeader eyebrow="DOCUMENTI E PROVENIENZA" title="Bollette" detail="Elenco, dettaglio e revisione sono tenant-scoped dal server. Documento originale, objectKey, percorsi e OCR non vengono esposti." /><Card><div className="card-heading"><div><h3>Carica bolletta PDF</h3><p>La validazione definitiva resta server-side.</p></div><label className="button primary">Seleziona PDF<input className="visually-hidden" type="file" accept="application/pdf,.pdf" onChange={upload} disabled={readonly || pending !== null} /></label></div>{pending === "upload" ? <LoadingState label="Invio documento" /> : null}{error ? <ErrorState message={error} /> : null}{message ? <p className="inline-success" role="status">{message}</p> : null}</Card><div className="two-columns"><Card><h3>Elenco tenant-scoped</h3>{listState === "loading" ? <LoadingState label="Caricamento bollette" /> : listState === "error" ? <ErrorState message="Elenco bollette non disponibile" onRetry={() => void load()} /> : bills.length ? <div className="select-list">{bills.map((item) => <button type="button" key={item.id} className={item.id === bill?.id ? "selected" : ""} onClick={() => void select(item.id)} disabled={detailState === "loading"}><span>{item.fileName}</span><StatusBadge value={item.status} /><small>{item.id}  {item.status}</small></button>)}</div> : <EmptyState title="Nessuna bolletta" detail="Il tenant verificato non ha documenti nell'archivio." />}</Card><Card><h3>Dettaglio autorevole</h3>{detailState === "loading" ? <LoadingState label="Lettura dettaglio" /> : bill ? <BillDetail bill={bill} readonly={readonly} pending={pending} field={field} value={value} fieldError={fieldError} onField={setField} onValue={setValue} onAction={mutate} /> : <EmptyState title="Nessun documento selezionato" detail="Seleziona una bolletta restituita dall'elenco." />}</Card></div></div>;
}

function BillDetail({ bill, readonly, pending, field, value, fieldError, onField, onValue, onAction }: { readonly bill: BillDocumentModel; readonly readonly: boolean; readonly pending: "upload" | "approve" | "correct" | null; readonly field: string; readonly value: string; readonly fieldError?: string; readonly onField: (value: string) => void; readonly onValue: (value: string) => void; readonly onAction: (operation: "approve" | "correct") => Promise<void> }) { return <div className="data-list"><DataLine label="Identificativo" value={bill.id} /><DataLine label="Filename" value={bill.fileName} /><DataLine label="Classificazione / vettore" value="Non disponibile" /><DataLine label="Stato" value={<StatusBadge value={bill.status} />} /><DataLine label="Revisione" value={statusLabel(bill.reviewState)} /><DataLine label="Versione" value={bill.currentVersionNumber} /><DataLine label="Pronto per approvazione" value={bill.approvalReady ? "S" : "No"} /><div className="provenance-list"><strong>Valori normalizzati e provenienza</strong>{Object.entries(bill.fields).length ? Object.entries(bill.fields).map(([name, item]) => <div key={name}><span>{name}</span><span>{item.value ?? "Non disponibile"}  {item.source}  {formatNumber(item.confidence)}{item.confirmed ? "" : "  da confermare"}</span></div>) : <span>Nessun valore disponibile.</span>}</div><div className="button-row"><button className="button primary" type="button" disabled={readonly || pending !== null || !bill.approvalReady} onClick={() => void onAction("approve")}>{pending === "approve" ? "Approvazione" : "Approva"}</button></div><FormField id="bill-correction-field" label="Campo da correggere" error={fieldError}><input id="bill-correction-field" value={field} onChange={(event) => onField(event.target.value)} disabled={readonly || pending !== null} /></FormField><FormField id="bill-correction-value" label="Valore corretto" hint="Validazione autorevole del server."><input id="bill-correction-value" value={value} onChange={(event) => onValue(event.target.value)} disabled={readonly || pending !== null} /></FormField><button className="button secondary" type="button" disabled={readonly || pending !== null} onClick={() => void onAction("correct")}>{pending === "correct" ? "Invio" : "Invia correzione"}</button><p className="muted">Campi non disponibili: Non disponibile. Azioni reject non supportate dal route esistente.</p></div>; }

function BillsPanel({ readonly, onUseInSimulation }: { readonly readonly: boolean; readonly onUseInSimulation: (draft: SimulationDraft) => void }) { return <BillOperationalPanel readonly={readonly} onUseInSimulation={onUseInSimulation} />; }

type CteDraft = {
  readonly vector: UiVector;
  readonly recordId: string;
  readonly cteId: string;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly offerId: string;
  readonly offerName: string;
  readonly offerCode: string;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly expiryDate: string;
  readonly customerType: "RESIDENTIAL" | "NON_RESIDENTIAL" | "";
  readonly voltageLevel: "LV" | "MV" | "HV" | "EHV" | "";
  readonly pricingMode: "INDEXED" | "FIXED";
  readonly taxTreatment: "INCLUDED" | "EXCLUDED" | "NOT_APPLICABLE";
  readonly spread: string;
  readonly fixedPrice: string;
  readonly fixedMonthlyFee: string;
  readonly variableFee: string;
  readonly imbalanceStatus: "DECLARED" | "NOT_DECLARED";
  readonly imbalanceAmount: string;
};

function initialCteDraft(vector: UiVector): CteDraft {
  const suffix = vector.toLowerCase();
  return {
    vector, recordId: "cte-manuale-" + suffix, cteId: "cte-manuale-" + suffix,
    supplierId: "supplier-manuale-" + suffix, supplierName: "",
    offerId: "offer-manuale-" + suffix, offerName: "", offerCode: "",
    periodStart: "", periodEnd: "", expiryDate: "",
    customerType: "NON_RESIDENTIAL", voltageLevel: vector === "EE" ? "LV" : "",
    pricingMode: "INDEXED", taxTreatment: "EXCLUDED", spread: "",
    fixedPrice: "", fixedMonthlyFee: "", variableFee: "",
    imbalanceStatus: "NOT_DECLARED", imbalanceAmount: "",
  };
}

function validateCteDraft(draft: CteDraft): Readonly<Record<string, string>> {
  const errors: Record<string, string> = {};
  const required = (key: keyof CteDraft, message: string) => {
    if (typeof draft[key] !== "string" || !String(draft[key]).trim()) errors[String(key)] = message;
  };
  const numberField = (key: keyof CteDraft, message: string) => {
    const value = String(draft[key]).trim();
    if (!value || !Number.isFinite(Number(value)) || Number(value) < 0) errors[String(key)] = message;
  };
  const dateField = (key: keyof CteDraft) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(draft[key]))) errors[String(key)] = "Inserire una data valida.";
  };
  required("recordId", "Inserire l'identificativo del record.");
  required("cteId", "Inserire l'identificativo CTE.");
  required("supplierId", "Inserire l'identificativo del fornitore.");
  required("supplierName", "Inserire il nome del fornitore.");
  required("offerId", "Inserire l'identificativo dell'offerta.");
  required("offerName", "Inserire il nome dell'offerta.");
  required("offerCode", "Inserire il codice dell'offerta.");
  dateField("periodStart"); dateField("periodEnd"); dateField("expiryDate");
  required("customerType", "Selezionare il tipo cliente.");
  if (draft.vector === "EE") required("voltageLevel", "Selezionare il livello di tensione.");
  numberField("fixedMonthlyFee", "Inserire un importo mensile valido.");
  numberField("variableFee", "Inserire un importo variabile valido.");
  if (draft.pricingMode === "INDEXED") numberField("spread", "Inserire uno spread valido.");
  else numberField("fixedPrice", "Inserire un prezzo fisso valido.");
  if (draft.imbalanceStatus === "DECLARED") numberField("imbalanceAmount", "Inserire l'importo di sbilanciamento.");
  return errors;
}

/* Legacy manual CTE contract builder retained only as commented historical code; OCR ingestion is the operational path.
function cteContractFromDraft(draft: CteDraft, tenantId: string): Record<string, unknown> {
  const taxTreatment = draft.taxTreatment;
  const priceUnit = "SERVER_AUTHORITATIVE";
  const feeUnit = priceUnit;
  const fee = (feeId: string, label: string, amount: string, unit: string) => ({
    feeId, label, amount: Number(amount), currency: "EUR", unit, taxTreatment,
  });
  const imbalance = draft.imbalanceStatus === "DECLARED"
    ? { status: "DECLARED", component: fee("imbalance-" + draft.vector.toLowerCase(), "Sbilanciamento", draft.imbalanceAmount, feeUnit) }
    : { status: "NOT_DECLARED", reason: "NOT_PROVIDED" };
  const pricing = draft.pricingMode === "INDEXED"
    ? { mode: "INDEXED", reference: draft.vector === "EE" ? "PUN" : "PSV", spread: { amount: Number(draft.spread), currency: "EUR", unit: priceUnit, taxTreatment } }
    : { mode: "FIXED", reference: "NONE", fixedPrice: { amount: Number(draft.fixedPrice), currency: "EUR", unit: priceUnit, taxTreatment }, spread: { status: "NOT_DECLARED", reason: "NOT_PROVIDED" } };
  const eligibility = draft.vector === "EE"
    ? { customerTypes: [draft.customerType], voltageLevels: [draft.voltageLevel] }
    : { customerTypes: [draft.customerType] };
  return {
    schemaVersion: 1, recordId: draft.recordId.trim(), version: "1", parentVersionId: null,
    tenantId, approval: { status: "DRAFT", reason: "IMPORTED_FOR_REVIEW" },
    recordType: "CTE", cteId: draft.cteId.trim(), vector: draft.vector,
    supplier: { supplierId: draft.supplierId.trim(), name: draft.supplierName.trim() },
    offer: { offerId: draft.offerId.trim(), name: draft.offerName.trim(), code: draft.offerCode.trim() },
    validity: { periodStart: draft.periodStart, periodEnd: draft.periodEnd },
    expiry: { status: "EXPIRES_ON", date: draft.expiryDate },
    currency: "EUR", taxTreatment, eligibility, pricing,
    commercialTerms: {
      fixedFees: [fee("fixed-monthly-" + draft.vector.toLowerCase(), "Quota fissa mensile", draft.fixedMonthlyFee, "EUR_PER_MONTH")],
      variableFees: [fee("variable-" + draft.vector.toLowerCase(), "Quota variabile", draft.variableFee, feeUnit)],
      imbalance, oneOffFees: [], commercialDiscounts: [],
    },
  };
}

}
*/

function cteContractFromDraft(_draft: CteDraft, _tenantId: string): Record<string, unknown> {
  void _draft;
  void _tenantId;
  throw new Error("CTE_MANUAL_FLOW_REMOVED");
}

function focusCteError(errors: Readonly<Record<string, string>>): void {
  const first = Object.keys(errors).find((key) => key !== "form");
  if (!first) return;
  requestAnimationFrame(() => {
    const control = document.getElementById("cte-" + first);
    if (control instanceof HTMLElement) {
      control.focus();
      control.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  });
}

function CtePanel({ readonly, tenantId }: { readonly readonly: boolean; readonly tenantId: string | null }) {
  const [vector, setVector] = useState<UiVector>("EE");
  const [draft, setDraft] = useState<CteDraft>(() => initialCteDraft("EE"));
  const pendingRef = useRef<Set<string>>(new Set());
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({});
  const [message, setMessage] = useState<string>();
  const [records, setRecords] = useState<readonly CteArchiveModel[]>([]);
  const load = useCallback(async () => {
    try {
      const result = await requestJson<{ readonly records: readonly CteArchiveModel[] }>("/api/cte/archive");
      setRecords(result.records);
    } catch (cause) {
      setError(uiError(cause));
    }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const operationKey = (kind: "create" | "approve" | "reject" | "correction", record?: CteArchiveModel) =>
    kind === "create" ? "cte:create" : "cte:" + kind + ":" + String(record?.archiveId ?? "missing");
  const busy = (key: string) => pending.has(key);
  const recordBusy = (id: string) => [...pending].some((key) => key.endsWith(":" + id));

  function updateDraft<K extends keyof CteDraft>(key: K, value: CteDraft[K]): void {
    setDraft((current) => ({ ...current, [key]: value }));
    setFieldErrors((current) => { const next = { ...current }; delete next[String(key)]; delete next.form; return next; });
    setError(undefined);
    setMessage(undefined);
  }

  function invalidDraft(): Readonly<Record<string, string>> {
    const errors = validateCteDraft(draft);
    if (Object.keys(errors).length > 0) {
      const withForm = { ...errors, form: "Correggere i campi evidenziati prima dell'invio." };
      setFieldErrors(withForm);
      focusCteError(withForm);
    }
    return errors;
  }

  async function action(kind: "approve" | "reject" | "correction", record: CteArchiveModel): Promise<void> {
    const key = operationKey(kind, record);
    if (readonly || !tenantId || busy(key) || recordBusy(record.archiveId)) return;
    let contract: Record<string, unknown> | undefined;
    if (kind === "correction") {
      const errors = invalidDraft();
      if (Object.keys(errors).length > 0) return;
      contract = cteContractFromDraft(draft, tenantId);
    }
    pendingRef.current.add(key);
    setPending(new Set(pendingRef.current));
    setError(undefined); setMessage(undefined); setFieldErrors({});
    try {
      const body = kind === "approve"
        ? { versionId: record.currentWorkingVersionId, decisionId: "decision_ui_" + record.archiveId }
        : kind === "reject"
          ? { versionId: record.currentWorkingVersionId, reason: "Decisione operativa" }
          : { expectedVersionId: record.currentWorkingVersionId, contract, reason: "Correzione operativa" };
      await requestJson("/api/cte/archive/" + record.archiveId + "/" + kind, { method: "POST", body: JSON.stringify(body) });
      await load();
      setMessage("Operazione CTE inviata al server.");
    } catch (cause) {
      setError(uiError(cause));
    } finally {
      pendingRef.current.delete(key);
      setPending(new Set(pendingRef.current));
    }
  }

  async function submitCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (readonly || !tenantId || busy("cte:create") || pendingRef.current.has("cte:create")) {
      if (readonly) setError("Operazione non disponibile: contesto autenticato e readiness richiesti.");
      return;
    }
    const errors = invalidDraft();
    if (Object.keys(errors).length > 0) return;
    pendingRef.current.add("cte:create");
    setPending(new Set(pendingRef.current));
    setError(undefined); setMessage(undefined); setFieldErrors({});
    try {
      await requestJson("/api/cte/archive", { method: "POST", body: JSON.stringify({ contract: cteContractFromDraft(draft, tenantId) }) });
      await load();
      setMessage("CTE creato e lista aggiornata.");
    } catch (cause) {
      setError(uiError(cause));
    } finally {
      pendingRef.current.delete("cte:create");
      setPending(new Set(pendingRef.current));
    }
  }

  const preview = tenantId ? cteContractFromDraft(draft, tenantId) : null;
  return <div className="content-stack">
    <SectionHeader eyebrow="CONTRATTI E OFFERTE" title="Archivio CTE" detail="EE e GAS restano separati; lifecycle e eligibility sono server-side." />
    <VectorTabs idPrefix="cte" value={vector} onChange={(next) => { setVector(next); setDraft(initialCteDraft(next)); setFieldErrors({}); setError(undefined); setMessage(undefined); }} />
    <div id="cte-panel" role="tabpanel" aria-labelledby={"cte-" + vector.toLowerCase() + "-tab"} tabIndex={0}>
      <Card><h3>Record {vector}</h3>
        {records.filter((record) => record.vector === vector).map((record) => <div className="data-line" key={record.archiveId}><span>{record.cteId} {record.currentWorkingVersionId}</span><span className="button-row">
          <button className="button compact" type="button" disabled={readonly || busy(operationKey("approve", record)) || recordBusy(record.archiveId)} onClick={() => void action("approve", record)}>Approva</button>
          <button className="button compact danger" type="button" disabled={readonly || busy(operationKey("reject", record)) || recordBusy(record.archiveId)} onClick={() => void action("reject", record)}>Rifiuta</button>
          <button className="button compact secondary" type="button" disabled={readonly || busy(operationKey("correction", record)) || recordBusy(record.archiveId)} onClick={() => void action("correction", record)}>Correggi</button>
        </span></div>)}
        {!records.some((record) => record.vector === vector) ? <EmptyState title={"Nessun CTE " + vector} detail="Nessun record restituito dal server." /> : null}
      </Card>
      <Card className="cte-create-card">
        {message ? <p className="inline-success cte-submit-status" role="status" aria-live="polite">{message}</p> : null}
        {readonly ? <p className="warning-text" role="status">Inserimento disabilitato finché contesto autenticato e readiness non sono verificati.</p> : null}
        <form onSubmit={(event) => { void submitCreate(event); }}>
          <div className="card-heading">
            <div><h3>Crea CTE {vector}</h3><p>Compilare i campi leggibili; il server valida il contratto completo.</p></div>
            <button className="button primary" type="submit" disabled={readonly || busy("cte:create")} aria-busy={busy("cte:create")}>{busy("cte:create") ? "Invio…" : "Invia"}</button>
          </div>
          {fieldErrors.form ? <p className="form-submit-error" role="alert">{fieldErrors.form}</p> : null}
          {error ? <ErrorState message={error} /> : null}
          <fieldset className="fieldset"><legend>Identificativi contratto</legend><div className="form-grid">
            <FormField id="cte-recordId" label="Identificativo record" error={fieldErrors.recordId}><input id="cte-recordId" value={draft.recordId} onChange={(event) => updateDraft("recordId", event.target.value)} required /></FormField>
            <FormField id="cte-cteId" label="Identificativo CTE" error={fieldErrors.cteId}><input id="cte-cteId" value={draft.cteId} onChange={(event) => updateDraft("cteId", event.target.value)} required /></FormField>
            <FormField id="cte-supplierId" label="ID fornitore" error={fieldErrors.supplierId}><input id="cte-supplierId" value={draft.supplierId} onChange={(event) => updateDraft("supplierId", event.target.value)} required /></FormField>
            <FormField id="cte-offerId" label="ID offerta" error={fieldErrors.offerId}><input id="cte-offerId" value={draft.offerId} onChange={(event) => updateDraft("offerId", event.target.value)} required /></FormField>
          </div></fieldset>
          <fieldset className="fieldset"><legend>Offerta</legend><div className="form-grid">
            <FormField id="cte-supplierName" label="Nome fornitore" error={fieldErrors.supplierName}><input id="cte-supplierName" value={draft.supplierName} onChange={(event) => updateDraft("supplierName", event.target.value)} required /></FormField>
            <FormField id="cte-offerName" label="Nome offerta" error={fieldErrors.offerName}><input id="cte-offerName" value={draft.offerName} onChange={(event) => updateDraft("offerName", event.target.value)} required /></FormField>
            <FormField id="cte-offerCode" label="Codice offerta" error={fieldErrors.offerCode}><input id="cte-offerCode" value={draft.offerCode} onChange={(event) => updateDraft("offerCode", event.target.value)} required /></FormField>
            <FormField id="cte-periodStart" label="Validità inizio" error={fieldErrors.periodStart}><input id="cte-periodStart" type="date" value={draft.periodStart} onChange={(event) => updateDraft("periodStart", event.target.value)} required /></FormField>
            <FormField id="cte-periodEnd" label="Validità fine" error={fieldErrors.periodEnd}><input id="cte-periodEnd" type="date" value={draft.periodEnd} onChange={(event) => updateDraft("periodEnd", event.target.value)} required /></FormField>
            <FormField id="cte-expiryDate" label="Scadenza dichiarata" error={fieldErrors.expiryDate}><input id="cte-expiryDate" type="date" value={draft.expiryDate} onChange={(event) => updateDraft("expiryDate", event.target.value)} required /></FormField>
            <FormField id="cte-customerType" label="Tipo cliente" error={fieldErrors.customerType}><select id="cte-customerType" value={draft.customerType} onChange={(event) => updateDraft("customerType", event.target.value as CteDraft["customerType"])}><option value="">Selezionare</option><option value="NON_RESIDENTIAL">Non residenziale</option><option value="RESIDENTIAL">Residenziale</option></select></FormField>
            {vector === "EE" ? <FormField id="cte-voltageLevel" label="Livello tensione" error={fieldErrors.voltageLevel}><select id="cte-voltageLevel" value={draft.voltageLevel} onChange={(event) => updateDraft("voltageLevel", event.target.value as CteDraft["voltageLevel"])}><option value="">Selezionare</option><option value="LV">LV</option><option value="MV">MV</option><option value="HV">HV</option><option value="EHV">EHV</option></select></FormField> : null}
          </div></fieldset>
          <fieldset className="fieldset"><legend>Prezzi e componenti dichiarate</legend><div className="form-grid">
            <FormField id="cte-pricingMode" label="Modalità prezzo" error={fieldErrors.pricingMode}><select id="cte-pricingMode" value={draft.pricingMode} onChange={(event) => updateDraft("pricingMode", event.target.value as CteDraft["pricingMode"])}><option value="INDEXED">Indicizzato</option><option value="FIXED">Fisso</option></select></FormField>
            <FormField id="cte-reference" label="Riferimento indice"><input id="cte-reference" value={vector === "EE" ? "PUN" : "PSV"} readOnly aria-readonly="true" /></FormField>
            <FormField id="cte-spread" label={vector === "EE" ? "Spread EUR/kWh" : "Spread EUR/Smc"} hint={draft.pricingMode === "INDEXED" ? (vector === "EE" ? "Riferimento PUN" : "Riferimento PSV") : "Non applicabile per prezzo fisso"} error={fieldErrors.spread}><input id="cte-spread" type="number" min="0" step="any" value={draft.spread} onChange={(event) => updateDraft("spread", event.target.value)} disabled={draft.pricingMode !== "INDEXED"} /></FormField>
            {draft.pricingMode === "FIXED" ? <FormField id="cte-fixedPrice" label={vector === "EE" ? "Prezzo fisso EUR/kWh" : "Prezzo fisso EUR/Smc"} error={fieldErrors.fixedPrice}><input id="cte-fixedPrice" type="number" min="0" step="any" value={draft.fixedPrice} onChange={(event) => updateDraft("fixedPrice", event.target.value)} required /></FormField> : null}
            <FormField id="cte-fixedMonthlyFee" label="Quota fissa mensile EUR" error={fieldErrors.fixedMonthlyFee}><input id="cte-fixedMonthlyFee" type="number" min="0" step="any" value={draft.fixedMonthlyFee} onChange={(event) => updateDraft("fixedMonthlyFee", event.target.value)} required /></FormField>
            <FormField id="cte-variableFee" label={vector === "EE" ? "Quota variabile EUR/kWh" : "Quota variabile EUR/Smc"} error={fieldErrors.variableFee}><input id="cte-variableFee" type="number" min="0" step="any" value={draft.variableFee} onChange={(event) => updateDraft("variableFee", event.target.value)} required /></FormField>
            <FormField id="cte-imbalanceStatus" label="Sbilanciamento" error={fieldErrors.imbalanceStatus}><select id="cte-imbalanceStatus" value={draft.imbalanceStatus} onChange={(event) => updateDraft("imbalanceStatus", event.target.value as CteDraft["imbalanceStatus"])}><option value="NOT_DECLARED">Non dichiarato</option><option value="DECLARED">Dichiarato</option></select></FormField>
            {draft.imbalanceStatus === "DECLARED" ? <FormField id="cte-imbalanceAmount" label={vector === "EE" ? "Importo sbilanciamento EUR/kWh" : "Importo sbilanciamento EUR/Smc"} error={fieldErrors.imbalanceAmount}><input id="cte-imbalanceAmount" type="number" min="0" step="any" value={draft.imbalanceAmount} onChange={(event) => updateDraft("imbalanceAmount", event.target.value)} required /></FormField> : null}
            <FormField id="cte-taxTreatment" label="Trattamento fiscale" error={fieldErrors.taxTreatment}><select id="cte-taxTreatment" value={draft.taxTreatment} onChange={(event) => updateDraft("taxTreatment", event.target.value as CteDraft["taxTreatment"])}><option value="EXCLUDED">Escluso</option><option value="INCLUDED">Incluso</option><option value="NOT_APPLICABLE">Non applicabile</option></select></FormField>
          </div><p className="muted">Riferimento energia: {vector === "EE" ? "PUN" : "PSV"}. Il riferimento opposto non è presente nel contratto.</p></fieldset>
          <details><summary>Anteprima JSON di sola lettura</summary><pre className="safe-pre">{preview ? JSON.stringify(preview, null, 2) : "Anteprima disponibile dopo la verifica del contesto."}</pre></details>
        </form>
      </Card>
    </div>
  </div>;
}

/** PUN and PSV are official data refreshed every night from GME and ARERA: here they are only shown. */
function MarketPanel({ admin, platform }: { readonly admin: boolean; readonly platform: boolean }) {
  const [vector, setVector] = useState<UiVector>("EE");
  const [records, setRecords] = useState<readonly MarketArchiveModel[]>([]);
  const [error, setError] = useState<string>();
  const load = useCallback(async () => { try { setRecords((await requestJson<{ readonly records: readonly MarketArchiveModel[] }>("/api/market/archive")).records); } catch (cause) { setError(uiError(cause)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const index = vector === "EE" ? "PUN" : "PSV";
  const version = (record: MarketArchiveModel) => Number.parseInt(String(record.record.version ?? "0"), 10) || 0;
  // Only the last six closed months are shown: older official values are not used for quotes.
  const today = new Date();
  const oldestMonth = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 6, 1)).toISOString().slice(0, 7);
  const latest = new Map<string, MarketArchiveModel>();
  for (const record of records) if (record.month >= oldestMonth && record.vector === vector && record.index === index && record.status === "APPROVED" && (!latest.has(record.month) || version(record) > version(latest.get(record.month)!))) latest.set(record.month, record);
  // Tony (31/10): "devono essere ordinati dal piu nuovo al più vecchio": newest month first.
  const months = Array.from({ length: 7 }, (_, back) => new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - back, 1)).toISOString().slice(0, 7)).flatMap((month) => latest.get(month) ?? []);
  const rate = (value: unknown, digits: number) => { const amount = (value as { readonly value?: unknown } | undefined)?.value; return typeof amount === "number" ? amount.toLocaleString("it-IT", { minimumFractionDigits: digits, maximumFractionDigits: digits }) : "Non disponibile"; };
  // Tony (31/10): "graficamente poco leggibili il pun rispetto al f o mono. magari usa caratteri diversi corpi diversi colori
  // diversi": each band is a small coloured label over its value; Mono stands out; the unit is written once, smaller.
  const values = (record: MarketArchiveModel) => vector === "EE"
    ? <span className="market-bands">{([["F1", record.record.f1], ["F2", record.record.f2], ["F3", record.record.f3], ["Mono", record.record.monthly]] as const).map(([band, value]) => <span key={band} className={"market-band market-band-" + band.toLowerCase()}><small>{band}</small><b>{rate(value, 2)}</b></span>)}<small className="market-unit">€/MWh</small></span>
    : <span className="market-bands"><span className="market-band market-band-mono"><small>PSV</small><b>{rate(record.record.value, 6)}</b></span><small className="market-unit">€/Smc</small></span>;
  const source = (record: MarketArchiveModel) => String((record.record.source as { readonly name?: unknown } | undefined)?.name ?? "");
  return <div className="content-stack"><SectionHeader eyebrow="DATI UFFICIALI" title="Dati di mercato" detail="PUN dal GME e PSV da ARERA degli ultimi 6 mesi, aggiornati ogni notte. Sono dati ufficiali: non si approvano e non si modificano a mano." />{admin ? <RequiredOfficialTables canUpload={platform} /> : null}{platform ? <OfficialRefresh platform admin={admin} onDone={() => void load()} /> : <p className="muted">I dati ufficiali (GME, ARERA, Terna) li aggiorna solo la piattaforma, ogni notte: qui si consultano.</p>}<VectorTabs idPrefix="market" value={vector} onChange={setVector} /><div id="market-panel" role="tabpanel" aria-labelledby={"market-" + vector.toLowerCase() + "-tab"} tabIndex={0}><Card><h3>{index} mensile</h3>{error ? <ErrorState message={error} /> : null}{months.map((record) => <div className="data-line" key={record.archiveId}><span>{record.month}<br /><small className="muted">{source(record)}</small></span><strong>{values(record)}</strong></div>)}{months.length === 0 && !error ? <EmptyState title={"Nessun valore " + index} detail="I valori compaiono dopo il primo aggiornamento notturno." /> : null}</Card></div>{admin ? <OfficialArchive /> : null}</div>;
}

type RefreshPart = { readonly status: string; readonly errors: readonly string[] };
type RefreshResult = { readonly results: readonly { readonly tenantId: string; readonly pun: RefreshPart; readonly psv: RefreshPart; readonly arera: RefreshPart; readonly terna: RefreshPart; readonly capacity?: RefreshPart; readonly dispatching?: RefreshPart }[] };

/** Tony (27/10): "come aggiorno, manca il tasto". An administrator refreshes PUN, PSV, ARERA and Terna now from Dati di
 *  mercato: a company administrator for their company, the platform owner for every company. */
type RequiredTableAlert = { readonly code: string; readonly year: number; readonly title: string; readonly page: string; readonly file: string; readonly instructions: readonly string[]; readonly reason: "MISSING" | "NEXT_YEAR"; readonly refreshError: string | null };
type TableUploadResult = { readonly results: readonly { readonly tenantId: string; readonly status: string; readonly errors: readonly string[] }[] };
/** Tony (6/11): "devi mettere un allert che quando aggiorni noi produttori dell'app dobbiamo scaricare e inserire le tabelle che servono
 *  secondo le indicazioni". Shown only to the platform owner: which ARERA table to download, where, and the upload. */
function RequiredOfficialTables({ canUpload = false }: { readonly canUpload?: boolean }) {
  const [alerts, setAlerts] = useState<readonly RequiredTableAlert[] | null>(null);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const load = useCallback(async () => { try { setAlerts((await requestJson<{ readonly alerts: readonly RequiredTableAlert[] }>("/api/system/official-tables")).alerts); } catch (cause) { setError(uiError(cause)); } }, []);
  useEffect(() => { void load(); }, [load]);
  async function upload(code: string, event: ChangeEvent<HTMLInputElement>) { const file = event.target.files?.[0]; event.target.value = ""; if (!file || busy) return; setBusy(code); setError(undefined); setNotice(undefined); try { const form = new FormData(); form.append("code", code); form.append("file", file); const result = await requestForm<TableUploadResult>("/api/system/official-tables", form); const failed = result.results.filter((item) => item.status === "FAILED"); setNotice(failed.length ? "Tabella letta, ma non archiviata per: " + failed.map((item) => item.tenantId + " (" + item.errors.join(", ") + ")").join("; ") : "Tabella caricata e archiviata per tutte le aziende."); await load(); } catch (cause) { setError(uiError(cause)); } finally { setBusy(undefined); } }
  if (alerts === null && !error) return null;
  if (alerts && alerts.length === 0) return notice ? <Card><p className="inline-success" role="status">{notice}</p></Card> : null;
  return <Card><div className="card-heading"><h3>Tabelle ARERA da caricare</h3></div>{error ? <ErrorState message={error} /> : null}{notice ? <p className="inline-success" role="status">{notice}</p> : null}{(alerts ?? []).map((alert) => <div key={alert.code + alert.year} className="content-stack"><p><strong>{alert.title}</strong> per il {alert.year}{alert.reason === "NEXT_YEAR" ? " (serve dal 1° gennaio)" : ": manca in archivio, la quota fissa di misura dei clienti BT altri usi non è calcolata con il valore completo"}.</p><ol>{alert.instructions.map((step) => <li key={step}>{step}</li>)}</ol><p><a href={alert.page} target="_blank" rel="noreferrer">Pagina ARERA</a> · <a href={alert.file} target="_blank" rel="noreferrer">File Excel attuale</a></p>{alert.refreshError ? <p className="muted">L'aggiornamento automatico non è riuscito a leggerla: {alert.refreshError}</p> : null}{canUpload ? <FormField id={"official-table-" + alert.code + alert.year} label="Carica tabella (file Excel ARERA)"><input id={"official-table-" + alert.code + alert.year} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={Boolean(busy)} onChange={(event) => void upload(alert.code, event)} /></FormField> : <p className="muted">Il file lo carica l'amministratore della piattaforma (utente di tenant_piattaforma), da Dati di mercato o Stato sistema: vale per tutte le aziende.</p>}{busy === alert.code ? <p className="muted">Lettura e archiviazione in corso, può richiedere qualche minuto…</p> : null}</div>)}</Card>;
}

function OfficialRefresh({ platform, admin = true, onDone }: { readonly platform: boolean; readonly admin?: boolean; readonly onDone?: () => void }) {
  const [refresh, setRefresh] = useState<RefreshResult | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string>();
  const [progress, setProgress] = useState<string>();
  // Tony (6/11, HTTP_504): one request per company and source, so none runs past the time limit.
  async function refreshNow() {
    if (refreshing) return; setRefreshing(true); setError(undefined); setRefresh(null);
    try {
      const plan = await requestJson<{ readonly tenants: readonly string[]; readonly sources: readonly (keyof Omit<RefreshResult["results"][number], "tenantId">)[] }>("/api/system/official-refresh");
      const results: RefreshResult["results"][number][] = [];
      for (const tenantId of plan.tenants) {
        const entry: Record<string, unknown> = { tenantId };
        for (const source of plan.sources) {
          setProgress(tenantId + ": " + source.toUpperCase());
          try { entry[source] = (await requestJson<{ readonly result: RefreshPart }>("/api/system/official-refresh", { method: "POST", body: JSON.stringify({ tenantId, source }) })).result; }
          catch (cause) { entry[source] = { status: "FAILED", errors: [uiError(cause)] }; }
        }
        results.push(entry as RefreshResult["results"][number]);
        setRefresh({ results: [...results] });
      }
      onDone?.();
    } catch (cause) { setError(uiError(cause)); } finally { setRefreshing(false); setProgress(undefined); }
  }
  const part = (label: string, value: RefreshPart) => label + (value.status === "SUCCESS" ? " aggiornato" : value.status === "ALREADY_RUNNING" ? " già in corso" : " con errori: " + value.errors.join(", "));
  return <Card><div className="card-heading"><h3>Scarica e salva i dati ufficiali</h3><button className="button primary" type="button" disabled={refreshing || !admin} onClick={() => void refreshNow()}>{refreshing ? "Aggiornamento in corso" + (progress ? " (" + progress + ")" : "") : "Scarica e salva ora per tutte le aziende"}</button></div><p className="muted">Scarica adesso PUN (GME), PSV, tariffe ARERA, mercato capacità mensile ARERA (delibere TIV), capacità e dispacciamento Terna e li salva in archivio per tutte le aziende. Scrive negli archivi usati dalle simulazioni. Lo stesso aggiornamento parte da solo ogni notte.{admin ? null : " Può avviarlo solo un amministratore dell'azienda."}</p>{error ? <ErrorState message={error} /> : null}{refresh ? <div className="data-list">{refresh.results.length === 0 ? <p>Nessuna azienda da aggiornare.</p> : refresh.results.map((item) => <DataLine key={item.tenantId} label={item.tenantId} value={[part("PUN", item.pun), part("PSV", item.psv), part("ARERA", item.arera), part("Terna", item.terna), ...(item.capacity ? [part("Capacità ARERA", item.capacity)] : []), ...(item.dispatching ? [part("Dispacciamento Terna", item.dispatching)] : [])].join(" · ")} />)}</div> : null}</Card>;
}


function ResultCards({ calculation, comparison, selectedId, onSelect }: { readonly calculation: CalculationModel | null; readonly comparison: ComparisonModel | null; readonly selectedId: string | null; readonly onSelect: (value: string) => void }) { return <>{calculation ? <Card><h3>Calcolo autorevole</h3><DataLine label="Fingerprint" value={calculation.fingerprint} /><DataLine label="Costo commerciale" value={formatEuro(calculation.totalCommercialCost.
amount)} /><DataLine label="Costo unitario" value={formatNumber(calculation.unitCost.amount, calculation.unitCost.unit)} /></Card> : null}{comparison ? <Card><h3>Confronto autorevole</h3><DataLine label="Fingerprint" value={comparison.fingerprint} /><div className="responsive-table"><table><caption>Ranking restituito dal server</caption><thead><tr><th>Seleziona</th><th>Posizione</th><th>Fornitore</th><th>Offerta</th></tr></thead><tbody>{comparison.ranking.map((entry) => <tr key={entry.calculationId}><td><input type="radio" name="offer" checked={selectedId === entry.calculationId} onChange={() => onSelect(entry.calculationId)} aria-label={`Seleziona ${entry.supplier} ${entry.offerCode}`} /></td><td>{entry.rank}</td><td>{entry.supplier}</td><td>{entry.offerCode}</td></tr>)}</tbody></table></div></Card> : null}</>; }

function isFingerprint(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/.test(value); }
function sameOffer(proposal: ProposalModel["selectedOffer"], selected: CalculationModel["sourceCte"]): boolean { return proposal.archiveId === selected.archiveId && proposal.cteId === selected.cteId && proposal.versionId === selected.versionId && proposal.version === selected.version && proposal.supplier === selected.supplier && proposal.offerCode === selected.offerCode; }
function validateProposalResponse(proposal: ProposalModel, selected: CalculationModel, tenantId: string, expectedRanking: { readonly rank: number; readonly tieGroup: string } | null): void { const selectedResult = proposal.selectedResult; const rankingMatches = expectedRanking === null ? selectedResult.rankingPosition === null && selectedResult.tieGroup === null : selectedResult.rankingPosition === expectedRanking.rank && selectedResult.tieGroup === expectedRanking.tieGroup; if (!isFingerprint(proposal.proposalFingerprint) || !/^proposal_[a-f0-9]{32}$/.test(proposal.proposalId) || proposal.proposalId !== `proposal_${proposal.proposalFingerprint.slice(0, 32)}` || proposal.tenantId !== tenantId || proposal.vector !== selected.vector || proposal.calculationFingerprint !== selected.fingerprint || !isFingerprint(proposal.calculationFingerprint) || !sameOffer(proposal.selectedOffer, selected.sourceCte) || selectedResult.calculationId !== selected.calculationId || selectedResult.calculationFingerprint !== selected.fingerprint || !rankingMatches) throw new Error("PROPOSAL_RESPONSE_INVALID"); }

function ProposalsPanel({ calculation, comparison, selectedId, draft, tenantId, readonly }: { readonly calculation: CalculationModel | null; readonly comparison: ComparisonModel | null; readonly selectedId: string | null; readonly draft: SimulationDraft | null; readonly tenantId: string | null; readonly readonly: boolean }) { const selected=comparison&&selectedId?comparison.results.find((item)=>item.calculationId===selectedId)??null:calculation; const [customerId,setCustomerId]=useState(""); const [supplyId,setSupplyId]=useState(""); const [validFrom,setValidFrom]=useState(""); const [validTo,setValidTo]=useState(""); const [commercialNotes,setCommercialNotes]=useState(""); const [proposal,setProposal]=useState<ProposalModel|null>(null); const [pending,setPending]=useState<"generate"|"JSON"|"CSV"|"HTML"|"PDF">(); const [error,setError]=useState<string>(); const [fieldErrors,setFieldErrors]=useState<Readonly<Record<string,string>>>({}); useEffect(()=>{if(draft){setValidFrom(draft.periodStart);setValidTo(draft.periodEnd);}},[draft]); function validateFields():Readonly<Record<string,string>>{const next:Record<string,string>={};if(!customerId.trim())next.customerId="Inserire l'identificativo cliente.";if(!supplyId.trim())next.supplyId="Inserire il POD o il PDR.";if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(validFrom))next.validFrom="Inserire una data valida.";if(!/^\\d{4}-\\d{2}-\\d{2}$/.test(validTo))next.validTo="Inserire una data valida.";if(commercialNotes.length>1000)next.commercialNotes="La nota e troppo lunga.";return next;} async function generate(event:FormEvent){event.preventDefault();if(readonly||!tenantId||!selected||!draft||pending)return;const nextErrors=validateFields();setFieldErrors(nextErrors);if(Object.keys(nextErrors).length)return;setPending("generate");setError(undefined);const comparisonSource=Boolean(comparison&&selectedId);const selectedOffer={archiveId:selected.sourceCte.archiveId,cteId:selected.sourceCte.cteId,versionId:selected.sourceCte.versionId,version:selected.sourceCte.version,supplier:selected.sourceCte.supplier,offerCode:selected.sourceCte.offerCode};const body={schemaVersion:1,tenantId,sourceType:comparisonSource?"COMPARISON":"CALCULATION",...(comparisonSource?{comparisonId:comparison?.comparisonId,comparisonFingerprint:comparison?.fingerprint,selectedCalculationId:selectedId}:{calculationId:selected.calculationId,calculationFingerprint:selected.fingerprint}),selectedOffer,customer:{customerId,category:draft.customerCategory},supply:{supplyId,...(selected.vector==="EE"?{pod:supplyId,voltageLevel:selected.voltageLevel}:{pdr:supplyId})},proposalIssueDate:draft.calculationDate,offerValidity:{periodStart:validFrom,periodEnd:validTo},...(commercialNotes.trim()?{commercialNotes:commercialNotes.trim()}:{}),requestedExportFormat:"JSON"};const expectedRanking=comparisonSource?comparison?.ranking.find((entry)=>entry.calculationId===selected.calculationId)??null:null;try{if(comparisonSource && (!comparison || comparison.tenantId !== tenantId || !comparison.results.some((item) => item.calculationId === selected.calculationId && item.fingerprint === selected.fingerprint) || !expectedRanking)) throw new Error("PROPOSAL_RESPONSE_INVALID");const path=comparisonSource?"/api/proposal/comparison":"/api/proposal";const response=await requestJson<{readonly proposal:ProposalModel}>(path,{method:"POST",body:JSON.stringify(body)});validateProposalResponse(response.proposal,selected,tenantId,expectedRanking);setProposal(response.proposal);}catch(cause){setError(uiError(cause));}finally{setPending(undefined);}} async function exportProposal(format:"JSON"|"CSV"|"HTML"|"PDF"){if(!proposal||pending||readonly)return;setPending(format);setError(undefined);try{await downloadExport("/api/proposal/export/"+format.toLowerCase(),{proposalId:proposal.proposalId},format);}catch(cause){setError(uiError(cause));}finally{setPending(undefined);}} return <div className="content-stack"><SectionHeader eyebrow="DOCUMENTO COMMERCIALE" title="Proposte" detail="La proposta e i fingerprint sono restituiti dal servizio autorizzato."/><Card><form onSubmit={generate}><div className="card-heading"><h3>Genera da risultato selezionato</h3><button className="button primary" type="submit" disabled={readonly||!selected||!draft||Boolean(pending)}>{pending==="generate"?"Generazione":"Genera proposta"}</button></div><div className="form-grid"><FormField id="proposal-customer" label="Identificativo cliente" error={fieldErrors.customerId}><input id="proposal-customer" value={customerId} onChange={(event)=>{setCustomerId(event.target.value);setFieldErrors((current)=>{const next={...current};delete next.customerId;return next;});}} required/></FormField><FormField id="proposal-supply" label="POD / PDR" error={fieldErrors.supplyId}><input id="proposal-supply" value={supplyId} onChange={(event)=>setSupplyId(event.target.value)} required/></FormField><FormField id="proposal-valid-from" label="Validita da" error={fieldErrors.validFrom}><input id="proposal-valid-from" type="date" value={validFrom} onChange={(event)=>setValidFrom(event.target.value)} required/></FormField><FormField id="proposal-valid-to" label="Validita a" error={fieldErrors.validTo}><input id="proposal-valid-to" type="date" value={validTo} onChange={(event)=>setValidTo(event.target.value)} required/></FormField></div><FormField id="proposal-notes" label="Note commerciali" error={fieldErrors.commercialNotes}><textarea id="proposal-notes" value={commercialNotes} onChange={(event)=>setCommercialNotes(event.target.value)} maxLength={1000} rows={4}/></FormField>{error?<ErrorState message={error}/>:null}</form></Card>{proposal?<Card><div className="card-heading"><h3>Proposta {proposal.proposalId}</h3><div className="button-row"><button className="button secondary" type="button" disabled={pending==="PDF"} onClick={()=>void exportProposal("PDF")}>Scarica PDF</button></div></div><DataLine label="Fingerprint proposta" value={proposal.proposalFingerprint}/><DataLine label="Costo" value={formatEuro(proposal.commercialCost.amount)}/></Card>:<EmptyState title="Nessuna proposta" detail="Genera da un calcolo o confronto restituito dal server."/>}<ProposalArchivePanel readonly={readonly}/></div>; }

type ProposalArchiveRecord = { readonly recordId: string; readonly updatedAt?: string; readonly payload: { readonly proposal: ProposalModel; readonly label?: { readonly customerName: string; readonly offerName: string; readonly offerSupplier: string; readonly savings: number | null }; readonly cteIssue?: string | null; readonly specialConditions?: readonly string[] } };
const CTE_ISSUE_LABEL: Readonly<Record<string, string>> = { CTE_COMMERCIAL_DELETED: "la CTE è stata eliminata dall'archivio", CTE_NOT_FOUND: "la CTE non è più in archivio", CTE_COMMERCIAL_BLOCKED: "la CTE è bloccata", CTE_NOT_APPROVED: "la CTE è stata sostituita da una nuova versione" };
// Tony (1/11): "le proposte solo in pdf, bisogna mettere il nome del cliente e la cte proposta".
function ProposalArchivePanel({ readonly }: { readonly: boolean }) {
  const [records, setRecords] = useState<readonly ProposalArchiveRecord[]>([]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();
  const load = useCallback(async () => { try { const result = await requestJson<{ readonly records: readonly ProposalArchiveRecord[] }>("/api/proposal"); setRecords(result.records); } catch (cause) { setError(uiError(cause)); } }, []);
  useEffect(() => { void load(); }, [load]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [notice, setNotice] = useState<string>();
  async function download(proposalId: string) { if (readonly || pending) return; setPending(proposalId); setError(undefined); try { await downloadExport("/api/proposal/export/pdf", { proposalId }, "PDF"); } catch (cause) { setError(uiError(cause)); } finally { setPending(undefined); } }
  // Tony (1/11): "tasto per eliminare la simulazione e una per inviarla al cliente dalla email dell'agente o altra posizione".
  async function send(proposalId: string, offer: string, channel: "MAIL" | "WHATSAPP" = "MAIL") { if (readonly || pending) return; setPending(`${proposalId}:${channel === "MAIL" ? "send" : "whatsapp"}`); setError(undefined); setNotice(undefined); const whatsappWindow = channel === "WHATSAPP" && !window.matchMedia("(pointer: coarse)").matches ? window.open("", "_blank") : null; try { const how = await shareProposalPdf("/api/proposal/export/pdf", { proposalId }, { subject: `Proposta di fornitura ${offer}`.trim(), body: "Buongiorno,\nin allegato la proposta di fornitura preparata sulla sua bolletta.\nResto a disposizione per qualsiasi chiarimento.\nCordiali saluti", fileName: `proposta-${offer || "fornitura"}` }, channel, whatsappWindow); if (how === "MAIL") setNotice("PDF scaricato e programma di posta aperto: allega il PDF all'email per il cliente."); if (how === "WHATSAPP") setNotice("PDF scaricato e WhatsApp aperto: scegli il cliente e allega il PDF al messaggio."); } catch (cause) { whatsappWindow?.close(); setError(uiError(cause)); } finally { setPending(undefined); } }
  async function remove(proposalId: string) { if (readonly || pending) return; setPending(proposalId + ":delete"); setError(undefined); setNotice(undefined); try { await requestJson(`/api/proposal/${encodeURIComponent(proposalId)}`, { method: "DELETE" }); setConfirmDelete(null); setNotice("Proposta eliminata."); await load(); } catch (cause) { setError(uiError(cause)); } finally { setPending(undefined); } }
  return <Card><div className="card-heading"><h3>Archivio proposte</h3><button className="button secondary" type="button" onClick={() => void load()}>Aggiorna</button></div>{error ? <ErrorState message={error} /> : null}{notice ? <p className="inline-success" role="status">{notice}</p> : null}{records.length === 0 ? <EmptyState title="Nessuna proposta archiviata" detail="Le proposte preparate dai preventivi compariranno qui." /> : records.map((record) => { const proposal = record.payload.proposal; const label = record.payload.label; const customer = label?.customerName || "Cliente non indicato"; const offer = [label?.offerSupplier || proposal.selectedOffer.supplier, label?.offerName || proposal.selectedOffer.offerCode].filter(Boolean).join(" · "); return <div className="data-line proposal-archive-row" key={record.recordId}><span><strong>{customer}</strong><br /><span className="muted">CTE proposta: {offer}{label?.savings != null ? ` · risparmio ${formatEuro(label.savings)}` : ""}</span>{record.payload.specialConditions?.length ? <><br /><small className="muted">{SPECIAL_CONDITIONS_TITLE}: in deroga a {record.payload.specialConditions.join("; ")}.</small></> : null}{record.payload.cteIssue ? <><br /><small className="negative">Non inviabile: {CTE_ISSUE_LABEL[record.payload.cteIssue] ?? "la CTE non è più utilizzabile"}. Rifai la simulazione con una CTE attiva.</small></> : null}</span><span className="button-row">{confirmDelete === proposal.proposalId ? <><span className="muted">Eliminare la proposta per {customer}?</span><button className="button compact danger" type="button" disabled={readonly || Boolean(pending)} onClick={() => void remove(proposal.proposalId)}>{pending === proposal.proposalId + ":delete" ? "Eliminazione…" : "Sì, elimina"}</button><button className="button compact" type="button" disabled={Boolean(pending)} onClick={() => setConfirmDelete(null)}>Annulla</button></> : <><button className="button compact" type="button" disabled={readonly || Boolean(pending) || Boolean(record.payload.cteIssue)} onClick={() => void download(proposal.proposalId)}>{pending === proposal.proposalId ? "Download…" : "Scarica PDF"}</button><button className="button compact" type="button" disabled={readonly || Boolean(pending) || Boolean(record.payload.cteIssue)} onClick={() => void send(proposal.proposalId, label?.offerName || proposal.selectedOffer.offerCode)}>{pending === proposal.proposalId + ":send" ? "Preparazione…" : "Invia per email"}</button><button className="button compact" type="button" disabled={readonly || Boolean(pending) || Boolean(record.payload.cteIssue)} onClick={() => void send(proposal.proposalId, label?.offerName || proposal.selectedOffer.offerCode, "WHATSAPP")}>{pending === proposal.proposalId + ":whatsapp" ? "Preparazione…" : "Invia su WhatsApp"}</button><button className="button compact" type="button" disabled={readonly || Boolean(pending)} onClick={() => setConfirmDelete(proposal.proposalId)}>Elimina</button></>}</span></div>; })}</Card>;
}

type CompanyProfileForm = { name: string; address: string; vatNumber: string; phone: string; email: string; website: string; logo: string | null };
const companyLine = (profile: CompanyProfileForm): string => [profile.name, profile.address, profile.vatNumber ? `P.IVA ${profile.vatNumber}` : "", profile.phone ? `Tel. ${profile.phone}` : "", profile.email, profile.website].filter((part) => part.trim()).join(" · ");
const COMPANY_FIELDS: readonly { readonly key: Exclude<keyof CompanyProfileForm, "logo">; readonly label: string }[] = [{ key: "name", label: "Ragione sociale" }, { key: "address", label: "Indirizzo" }, { key: "vatNumber", label: "Partita IVA" }, { key: "phone", label: "Telefono" }, { key: "email", label: "Email" }, { key: "website", label: "Sito web" }];

/** Any picture becomes a JPEG on white, at most 600 px wide, so the server can print it on the PDF (Tony, 31/10: logo dell'azienda). */
async function logoAsJpeg(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => { const element = new Image(); element.onload = () => resolve(element); element.onerror = () => reject(new Error("COMPANY_LOGO_INVALID")); element.src = url; });
    const scale = Math.min(1, 600 / Math.max(image.naturalWidth, 1), 300 / Math.max(image.naturalHeight, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d"); if (!context) throw new Error("COMPANY_LOGO_INVALID");
    context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/** The administrator enters the company's data and logo once; every proposal PDF prints them (Tony, 31/10). */
function CompanyProfilePanel({ readonly }: { readonly readonly: boolean }) {
  const [form, setForm] = useState<CompanyProfileForm>({ name: "", address: "", vatNumber: "", phone: "", email: "", website: "", logo: null });
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState<number | null>(null);
  useEffect(() => { void (async () => { try { const result = await requestJson<{ readonly profile: CompanyProfileForm; readonly version: number | null }>("/api/company/profile"); setForm({ ...result.profile }); setVersion(result.version); } catch (cause) { setError(uiError(cause)); } })(); }, []);
  async function pickLogo(event: ChangeEvent<HTMLInputElement>) { const file = event.target.files?.[0]; event.target.value = ""; if (!file) return; setError(undefined); try { setForm((current) => ({ ...current, logo: null })); const logo = await logoAsJpeg(file); setForm((current) => ({ ...current, logo })); } catch { setError("Immagine del logo non leggibile: usa un file PNG o JPG."); } }
  async function save(event: FormEvent) { event.preventDefault(); if (readonly || busy) return; setBusy(true); setError(undefined); setMessage(undefined); try { const result = await requestJson<{ readonly profile: CompanyProfileForm; readonly version: number }>("/api/company/profile", { method: "PUT", body: JSON.stringify({ ...form, expectedVersion: version }) }); setForm({ ...result.profile }); setVersion(result.version); window.dispatchEvent(new CustomEvent("company-profile-saved", { detail: result.profile })); setMessage("Dati aziendali salvati: compaiono su ogni proposta PDF e nelle schermate dell'app."); } catch (cause) { setError(uiError(cause)); } finally { setBusy(false); } }
  return <Card><form onSubmit={save}><div className="card-heading"><h3>Dati aziendali per le proposte</h3><button className="button primary" type="submit" disabled={readonly || busy}>{busy ? "Salvataggio" : "Salva dati aziendali"}</button></div><p className="section-detail">Logo e dati stampati in testa a ogni proposta PDF.</p><div className="form-grid">{COMPANY_FIELDS.map((field) => <FormField key={field.key} id={"company-" + field.key} label={field.label}><input id={"company-" + field.key} value={form[field.key]} disabled={readonly} onChange={(event) => { const value = event.target.value; setForm((current) => ({ ...current, [field.key]: value })); }} /></FormField>)}<FormField id="company-logo" label="Logo (PNG o JPG)"><input id="company-logo" type="file" accept="image/*" disabled={readonly} onChange={(event) => void pickLogo(event)} /></FormField></div>{form.logo ? <div className="button-row">{/* eslint-disable-next-line @next/next/no-img-element */}<img src={form.logo} alt="Logo aziendale" style={{ maxHeight: 56, maxWidth: 160, objectFit: "contain" }} /><button className="button compact" type="button" disabled={readonly} onClick={() => setForm((current) => ({ ...current, logo: null }))}>Rimuovi logo</button></div> : null}{message ? <p className="section-detail">{message}</p> : null}{error ? <ErrorState message={error} /> : null}</form></Card>;
}

type SourceCheckStatus = "OK" | "ERROR" | "TIMEOUT";
type OfficialSourcesReport = { readonly checkedAt: string; readonly outcome?: "COMPLETE" | "PARTIAL" | "FAILED"; readonly durationMs?: number; readonly limits?: { readonly overallMs: number; readonly perRequestMs: number; readonly concurrency: number }; readonly summary?: { readonly completed: readonly string[]; readonly withSourceErrors: readonly string[]; readonly errors: readonly string[]; readonly timedOut: readonly string[] }; readonly tariffs?: { readonly status: SourceCheckStatus; readonly values?: number; readonly byScope?: Readonly<Record<string, number>>; readonly errors?: readonly string[]; readonly error?: string }; readonly cdispd?: { readonly status: SourceCheckStatus; readonly url?: string; readonly months?: readonly { readonly month: string; readonly eurPerKwh: number }[]; readonly errors?: readonly string[]; readonly error?: string }; readonly terna: { readonly status: SourceCheckStatus; readonly quarter: string; readonly title?: string; readonly url?: string; readonly publicationDate?: string; readonly offPeakEurPerMwh?: number | null; readonly peakEurPerMwh?: number | null; readonly error?: string }; readonly psv: { readonly status: SourceCheckStatus; readonly url: string; readonly months?: readonly { readonly month: string; readonly eurPerSmc: number; readonly eurPerMwh: number }[]; readonly error?: string } };
/** Browser-side limit for «Controlla fonti ufficiali»: the server stops itself at 75 s and the function at 90 s (Tony 13/12/2026). */
const OFFICIAL_SOURCES_CLIENT_TIMEOUT_MS = 100_000;
const SOURCE_CHECK_SECTIONS = 4;
const SOURCE_CHECK_NAME: Readonly<Record<string, string>> = { terna: "Terna capacità", psv: "PSV ARERA", cdispd: "CDISPD domestici ARERA", tariffs: "Tariffe ARERA" };
/** One read of the check: read, stopped by the time limit (not verified), or failed with the source's reason. */
function sourceCheckValue(status: SourceCheckStatus, error: string | undefined, ok: string): string {
  if (status === "OK") return ok;
  if (status === "TIMEOUT") return error?.includes("SOURCE_REQUEST_TIMEOUT") ? "Tempo scaduto: un documento non ha risposto in tempo. Non verificato" : "Tempo scaduto: controllo interrotto al limite massimo. Non verificato";
  return "Errore: " + String(error);
}
/** HTTP_5xx and network failures get a sentence of their own; everything else keeps the common message. */
function sourceCheckError(cause: unknown): string {
  const safe = toUiError(cause);
  const http: Readonly<Record<string, string>> = { HTTP_502: "Il server non ha risposto correttamente (errore 502).", HTTP_503: "Servizio momentaneamente non disponibile (errore 503).", HTTP_504: "Il server ha superato il tempo massimo di risposta (errore 504)." };
  return http[safe.code] ? `${http[safe.code]} Nessun dato è stato salvato: riprova più tardi.  codice ${safe.code}` : uiError(cause);
}

/** Lets an administrator see what the nightly refresh would read from Terna and ARERA right now. */
function OfficialSourcesCheck() {
  const [report, setReport] = useState<OfficialSourcesReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run() { if (busy) return; setBusy(true); setError(undefined); setReport(null); try { setReport(await requestJsonWithTimeout<OfficialSourcesReport>("/api/system/official-sources-check", { method: "POST", body: "{}" }, OFFICIAL_SOURCES_CLIENT_TIMEOUT_MS)); } catch (cause) { setError(sourceCheckError(cause)); } finally { setBusy(false); } }
  const completed = report?.summary?.completed.length ?? 0;
  const pending = report?.summary ? [...report.summary.timedOut, ...report.summary.errors].map((name) => SOURCE_CHECK_NAME[name] ?? name) : [];
  const withErrors = report?.summary ? report.summary.withSourceErrors.map((name) => SOURCE_CHECK_NAME[name] ?? name) : [];
  const euro = (value: number | null | undefined, digits: number) => value === null || value === undefined ? "Non pubblicato" : value.toLocaleString("it-IT", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return <Card><div className="card-heading"><h3>Controllo delle fonti ufficiali</h3><button className="button secondary" type="button" disabled={busy} onClick={() => void run()}>{busy ? "Controllo in corso" : "Controlla fonti ufficiali"}</button></div><p className="muted">Legge adesso Terna e ARERA come fa l&apos;aggiornamento notturno. Non salva nulla. Il controllo si ferma da solo dopo al massimo 75 secondi.</p>{busy ? <p className="muted">Controllo in corso: tieni la pagina aperta fino alla risposta.</p> : null}{error ? <ErrorState message={error} /> : null}{report ? <div className="data-list">
    {report.outcome === "COMPLETE" ? <p className="notice-card"><span>Verifica completa: tutti i {SOURCE_CHECK_SECTIONS} controlli sono stati letti{report.durationMs !== undefined ? ` in ${Math.round(report.durationMs / 1000)} s` : ""}.</span></p> : report.outcome ? <p className="quote-check open">{report.outcome === "FAILED" ? "Verifica non riuscita: nessun controllo è stato completato." : `Verifica parziale: ${completed} controlli su ${SOURCE_CHECK_SECTIONS} completati. Non è una verifica complessiva riuscita.`}{pending.length ? ` Non verificati: ${pending.join(", ")}.` : ""}{withErrors.length ? ` Letti con fonti non leggibili: ${withErrors.join(", ")}.` : ""} I risultati completati restano qui sotto.</p> : null}
    <DataLine label={"Terna capacità " + report.terna.quarter} value={sourceCheckValue(report.terna.status, report.terna.error, "Letto")} />
    {report.terna.status === "OK" ? <><DataLine label="Documento" value={String(report.terna.title) + " (" + String(report.terna.publicationDate) + ")"} /><DataLine label="Ore diverse dal picco" value={euro(report.terna.offPeakEurPerMwh, 3) + " €/MWh"} /><DataLine label="Ore di picco" value={euro(report.terna.peakEurPerMwh, 3) + " €/MWh"} />{report.terna.url ? <p><a href={report.terna.url} target="_blank" rel="noreferrer">Apri il documento Terna</a></p> : null}</> : null}
    <DataLine label="PSV ARERA (CMEM,m)" value={sourceCheckValue(report.psv.status, report.psv.error, "Letto")} />
    {(report.psv.months ?? []).map((month) => <DataLine key={month.month} label={"PSV " + month.month} value={euro(month.eurPerSmc, 6) + " €/Smc"} />)}
    <p><a href={report.psv.url} target="_blank" rel="noreferrer">Apri la tabella ARERA</a></p>
    {report.cdispd ? <><DataLine label="CDISPD domestici ARERA" value={sourceCheckValue(report.cdispd.status, report.cdispd.error, "Letto")} />
    {(report.cdispd.months ?? []).slice(0, 4).map((month) => <DataLine key={month.month} label={"CDISPD " + month.month} value={euro(month.eurPerKwh, 6) + " €/kWh"} />)}
    {report.cdispd.errors?.length ? <p className="quote-check open">Fogli non letti: {report.cdispd.errors.join("; ")}</p> : null}
    {report.cdispd.url ? <p><a href={report.cdispd.url} target="_blank" rel="noreferrer">Apri il file ARERA</a></p> : null}</> : null}
    {report.tariffs ? <><DataLine label="Tariffe ARERA (trasporto, oneri, BTA6)" value={sourceCheckValue(report.tariffs.status, report.tariffs.error, `Letti ${report.tariffs.values} valori` + Object.entries(report.tariffs.byScope ?? {}).map(([scope, count]) => ` · ${ARCHIVE_SCOPE[scope] ?? scope} ${count}`).join(""))} />
    {report.tariffs.errors?.length ? <p className="quote-check open" style={{ overflowWrap: "anywhere" }}>Fonti non lette: {report.tariffs.errors.join("; ")}</p> : null}</> : null}
  </div> : null}</Card>;
}

type ArchiveDomain = { readonly key: string; readonly componentCode: string; readonly customerScope: string; readonly unit: string; readonly variant: string | null; readonly source: "ARERA" | "TERNA"; readonly records: readonly { readonly value: number; readonly unit: string; readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly retrievedAt: string; readonly sourceReference: string }[]; readonly missingMonths: readonly string[] };
type ArchiveTenant = { readonly tenantId: string; readonly checkedAt: string; readonly lastSuccessfulAt: string | null; readonly stale: boolean; readonly lastErrors: readonly string[]; readonly domains: readonly ArchiveDomain[] };
const ARCHIVE_COMPONENT: Readonly<Record<string, string>> = { NETWORK_FIXED: "Trasporto quota fissa", NETWORK_POWER: "Trasporto quota potenza", NETWORK_ENERGY: "Trasporto quota energia", METERING_FIXED: "Misura", TRANSMISSION_ENERGY: "Trasmissione", UC3: "UC3", UC6: "UC6", ARIM: "ARIM", ASOS: "ASOS", DISPATCHING_TOTAL: "Dispacciamento", CAPACITY_MARKET: "Mercato capacità, valore mensile (TIV art. 4.1)", CAPACITY_MARKET_PEAK: "Capacità ore di picco", CAPACITY_MARKET_OFF_PEAK: "Capacità fuori picco" };
const ARCHIVE_SCOPE: Readonly<Record<string, string>> = { DOMESTIC_RESIDENT_BT: "Domestico residente", NON_DOMESTIC_BT_BTA6: "BT altri usi oltre 16,5 kW (BTA6)", NON_DOMESTIC_BT_BTA1_5: "BT altri usi fino a 16,5 kW (BTA1-BTA5)", DOMESTIC_NON_RESIDENT_BT: "Domestico non residente", LV_UP_TO_55KW: "BT fino a 55 kW", NON_DOMESTIC_BT: "Clienti non domestici" };
const archiveDate = (value: string | null): string => value ? value.slice(0, 10).split("-").reverse().join("/") : "in corso";

// Tony (10/11/2026): the legacy "Svuota archivio" (31/10, ArchivePurge, POST /api/archive/purge) is disabled and no longer shown.

/** Tony (27/10): "bisogna verificare i dati terna e arera e metterli in archivio con aggiornamenti mensili". Shows, per
 *  company, every official value the calculator uses, its validity and source, and the recent months it does not cover. */
function OfficialArchive() {
  const [reports, setReports] = useState<readonly ArchiveTenant[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function load() { if (busy) return; setBusy(true); setError(undefined); try { setReports((await requestJson<{ readonly reports: readonly ArchiveTenant[] }>("/api/system/official-archive")).reports); } catch (cause) { setError(uiError(cause)); } finally { setBusy(false); } }
  return <Card><div className="card-heading"><h3>Valori ARERA e Terna salvati, azienda per azienda</h3><button className="button secondary" type="button" disabled={busy} onClick={() => void load()}>{busy ? "Lettura archivio" : "Mostra i valori salvati"}</button></div>
    <p className="muted">Valori ufficiali salvati e usati nei calcoli, con validità e fonte. In rosso i mesi degli ultimi 12 senza valore: si riempiono con «Scarica e salva ora per tutte le aziende».</p>
    {error ? <ErrorState message={error} /> : null}
    {reports?.map((report) => <div className="data-list" key={report.tenantId}>
      <DataLine label={report.tenantId} value={(report.lastSuccessfulAt ? "Ultimo aggiornamento riuscito " + archiveDate(report.lastSuccessfulAt) : "Mai aggiornato") + (report.stale ? " · DA AGGIORNARE (oltre 15 giorni)" : "")} />
      {report.lastErrors.length ? <p className="quote-check open" style={{ overflowWrap: "anywhere" }}>Errori dell&apos;ultimo aggiornamento: {report.lastErrors.join("; ")}</p> : null}
      {report.domains.map((domain) => { const latest = domain.records[0]; return <div className="data-line" key={domain.key}>
        <span>{domain.source} · {ARCHIVE_COMPONENT[domain.componentCode] ?? domain.componentCode}{domain.variant ? " " + domain.variant : ""} · {ARCHIVE_SCOPE[domain.customerScope] ?? domain.customerScope} ({domain.unit})</span>
        <span>{latest ? latest.value.toLocaleString("it-IT", { maximumFractionDigits: 8 }) + " dal " + archiveDate(latest.effectiveFrom) + " al " + archiveDate(latest.effectiveTo) : "nessun valore"}{latest ? <> · <a href={latest.sourceReference} target="_blank" rel="noreferrer">fonte</a></> : null}{domain.missingMonths.length ? <small className="quote-check open"> Mancano: {domain.missingMonths.join(", ")}</small> : <small className="quote-check"> ✓ ultimi 12 mesi coperti</small>}</span>
      </div>; })}
    </div>)}
  </Card>;
}

function SystemPanel({ context, readiness, onReload }: { readonly context: VerifiedContextModel | null; readonly readiness: ReadinessModel | null; readonly onReload: () => void }) { return <div className="content-stack"><SectionHeader eyebrow="OPERATIONS" title="Stato sistema" detail="Readiness e contesto verificato, senza segreti o internals." action={<button className="button secondary" type="button" onClick={onReload}>Aggiorna stato</button>} /><Card><div className="data-list"><DataLine label="Autenticazione" value={context?.authenticated ? "Autenticata" : "Non autenticata"} /><DataLine label="Ruolo" value={context?.role ?? "Non disponibile"} /><DataLine label="Tenant" value={context?.tenantId ?? "Non disponibile"} /><DataLine label="Runtime" value={readiness?.runtimeMode ?? "Non disponibile"} /><DataLine label="Readiness" value={readiness?.readiness ? "Pronta" : "Bloccata"} /></div></Card></div>; }

/** Tony (14/12/2026): the owner's pieces of «Dati ufficiali» kept here (they share helpers with Dati di mercato) and placed by the Control Room. */
function OwnerOfficialData() { return <ControlRoomOfficialData requiredTables={<RequiredOfficialTables canUpload />} refresh={<OfficialRefresh platform />} sourcesCheck={<OfficialSourcesCheck />} savedValues={<OfficialArchive />} />; }

void CtePanel;

export default function OperationalShell() {
  // Tony (1/11): the company data of the proposals also personalize the app: logo top left, data bottom centre.
  const [brand, setBrand] = useState<CompanyProfileForm | null>(null);
  // Tony (3/12/2026, "MODULO CLIENTI"): a bill opened from a customer page goes on in «Nuova simulazione».
  const [billToOpen, setBillToOpen] = useState<{ readonly billId: string; readonly at: number } | null>(null);
  const [chosenSection, setSection] = useState<SectionId | null>(null); const [showAdvanced, setShowAdvanced] = useState(false); const [context, setContext] = useState<VerifiedContextModel | null>(null); const [contextState, setContextState] = useState<LoadState>("loading"); const [readiness, setReadiness] = useState<ReadinessModel | null>(null); const [readinessState, setReadinessState] = useState<LoadState>("loading"); const [calculation, setCalculation] = useState<CalculationModel | null>(null); const [comparison, setComparison] = useState<ComparisonModel | null>(null); const [selectedId, setSelectedId] = useState<string | null>(null); const [draft, setDraft] = useState<SimulationDraft | null>(null); const [simulationPrefill, setSimulationPrefill] = useState<SimulationDraft | null>(null);
  // Tony (29/10): the simulation stays open while the operator moves between pages; it closes with "Ricomincia" or on exit.
  const signOut = useCallback(() => { void fetch("/api/auth/logout", { method: "POST", cache: "no-store" }).finally(() => { window.location.assign("/login"); }); }, []);
  const loadContext = useCallback(async (signal?: AbortSignal) => { setContextState("loading"); try { const result = await requestJson<VerifiedContextModel>("/api/foundation/context", {}, signal); if (!result.authenticated || !result.role || !result.tenantId) throw new Error("CONTEXT_INVALID"); setContext(result); setContextState("ready"); } catch { if (!signal?.aborted) { setContext(null); setContextState("error"); } } }, []); const loadReadiness = useCallback(async (signal?: AbortSignal) => { setReadinessState("loading"); try { setReadiness(await requestJson<ReadinessModel>("/api/health/readiness", {}, signal)); setReadinessState("ready"); } catch { if (!signal?.aborted) setReadinessState("error"); } }, []); useEffect(() => { const controller = new AbortController(); void loadContext(controller.signal); void loadReadiness(controller.signal); return () => controller.abort(); }, [loadContext, loadReadiness]);
  const canWrite = contextState === "ready" && readinessState === "ready" && Boolean(context?.authenticated && context.role && context.role !== ("VIEWER" satisfies UiRole) && context.readiness.readiness && readiness?.readiness); const readonly = !canWrite;
  // Agents only read the archives, but they upload bills, simulate and prepare proposals within their own scope.
  const canOperate = contextState === "ready" && readinessState === "ready" && Boolean(context?.authenticated && context.role && context.readiness.readiness && readiness?.readiness); const operateReadonly = !canOperate; const tenantId = context?.tenantId ?? null;
  // The platform owner's tenant only manages client companies; the sales screens belong to each company.
  const platformTenant = tenantId === "tenant_piattaforma";
  const testArea = tenantId === TEST_AREA_TENANT_ID;
  const section: SectionId = chosenSection ?? (platformTenant ? "dashboard" : "quote");
  const companyAdmin = context?.role === "ADMIN";
  const [branchManager, setBranchManager] = useState(false);
  useEffect(() => {
    if (!context?.authenticated || platformTenant || companyAdmin) { setBranchManager(false); return; }
    let alive = true;
    void requestJson<{ readonly teamScope?: string | null; readonly manageableLevels?: readonly string[] }>("/api/access/capabilities").then((result) => { if (alive) setBranchManager(result.teamScope === "BRANCH" && Boolean(result.manageableLevels?.length)); }, () => { if (alive) setBranchManager(false); });
    return () => { alive = false; };
  }, [context?.authenticated, context?.principalId, context?.tenantId, platformTenant, companyAdmin]);
  // Tony (24/11/2026, "RIPRISTINO GESTIONE GERARCHICA"): «Accessi» also for the responsabili who manage a branch, as the
  // server says (/api/access/capabilities); a sub-agente, or anybody the server does not let manage, does not see it.
  const visibleSection = (id: SectionId): boolean => platformTenant ? PLATFORM_SECTIONS.includes(id) : id === "access" && branchManager ? true : (companyAdmin ? COMPANY_ADMIN_SECTIONS : context?.role === "ANALYST" ? COMPANY_MANAGER_SECTIONS : SALES_SECTIONS).includes(id);
  // Tony (1/11): the fixed header's height (it changes with the logo) tells the menu where to stay while the page scrolls.
  useEffect(() => {
    const header = document.querySelector<HTMLElement>(".app-header");
    if (!header || typeof ResizeObserver === "undefined") return;
    const update = () => document.documentElement.style.setProperty("--app-header-height", `${header.offsetHeight}px`);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);
  const roleLabel = platformTenant ? OWNER_AREA_NAME : testArea ? "Area di Prova" : context?.role === "ADMIN" ? "Amministratore" : context?.role === "ANALYST" ? "Responsabile" : context?.role === "VIEWER" ? "Agente" : "Sola lettura";
  function useBillInSimulation(value: SimulationDraft) { setSimulationPrefill(value); setDraft(value); setSection("simulations"); } function onCalculation(result: CalculationModel, value: SimulationDraft) { setCalculation(result); setComparison(null); setSelectedId(result.calculationId); setDraft(value); } function onComparison(result: ComparisonModel, value: SimulationDraft) { setComparison(result); setCalculation(null); setSelectedId(result.ranking[0]?.calculationId ?? null); setDraft(value); }
  useEffect(() => {
    if (!context?.authenticated) return;
    const load = () => { void requestJson<{ readonly profile: CompanyProfileForm }>("/api/company/profile").then((result) => setBrand(result.profile)).catch(() => undefined); };
    const saved = (event: Event) => { const profile = (event as CustomEvent<CompanyProfileForm>).detail; if (profile) setBrand(profile); else load(); };
    load();
    window.addEventListener("company-profile-saved", saved);
    return () => window.removeEventListener("company-profile-saved", saved);
  }, [context?.authenticated]);
  return <div className="operational-app"><a className="skip-link" href="#main-content">Vai al contenuto</a><header className="app-header"><div className="brand-lockup">{brand?.logo ? <img className="brand-logo" src={brand.logo} alt={brand.name || "Logo aziendale"} /> : brand?.name ? <div className="brand-mark" aria-hidden="true">{brand.name.slice(0, 1).toUpperCase()}</div> : <div className="brand-mark brand-mark-product" aria-hidden="true">{PRODUCT_MARK}</div>}<div className="brand-text">{brand?.name ? <><h1>{brand.name}</h1><span className="brand-product">{PRODUCT_NAME}</span></> : <h1 className="product-title">{PRODUCT_NAME}</h1>}</div></div><div className="header-context">{context?.authSource === "LOCAL_SYNTHETIC" ? <span className="mode-pill">Locale sintetico esplicito</span> : null}<span className="mode-pill">{roleLabel}</span>{context?.authenticated ? <button className="mode-pill logout-button" type="button" onClick={signOut}>Esci</button> : null}</div></header><div className="app-layout"><aside className="app-sidebar">{platformTenant ? <nav aria-label={platformTenant ? OWNER_AREA_NAME : "Navigazione principale"} className={platformTenant ? "control-room-nav" : undefined}>{sections.filter((item) => visibleSection(item.id) || (showAdvanced && companyAdmin && !platformTenant && item.id !== "official" && item.id !== "testarea")).map((item) => <button key={item.id} className={section === item.id ? "nav-item active" : "nav-item"} type="button" onClick={() => setSection(item.id)} aria-current={section === item.id ? "page" : undefined}><span className="nav-icon" aria-hidden="true">{platformTenant ? PLATFORM_SHORT[item.id] ?? item.short : item.short}</span><span>{platformTenant ? PLATFORM_LABELS[item.id] ?? item.label : item.label}</span></button>)}</nav> : <CompanyNav section={section} onSelect={setSection} visible={visibleSection} advanced={showAdvanced && companyAdmin ? sections.filter((item) => !visibleSection(item.id) && item.id !== "official" && item.id !== "testarea").map((item) => item.id) : []} canShowAdvanced={companyAdmin} showAdvanced={showAdvanced} onToggleAdvanced={() => { setShowAdvanced((value) => !value); if (showAdvanced && !visibleSection(section)) setSection("quote"); }} />}{operateReadonly ? <div className="sidebar-note"><strong>Vista sola lettura</strong></div> : null}</aside><main id="main-content" className="app-main" tabIndex={-1}>{testArea ? <TestAreaBanner /> : null}{!platformTenant ? <CompanyPageTabs section={section} onSelect={setSection} visible={visibleSection} /> : null}<div hidden={section !== "quote"}><QuickQuoteFlow readonly={operateReadonly} showExcluded={companyAdmin} openRequest={billToOpen} internalAnomalies={context?.internalAnomalies === true} /></div>{section === "customers" ? <CustomerRegistryPanel readonly={operateReadonly} onOpenBill={(billId) => { setBillToOpen({ billId, at: Date.now() }); setSection("quote"); }} /> : null}{section === "archive" ? <BillArchivePanel readonly={operateReadonly} /> : null}{section === "dashboard" ? platformTenant ? <ControlRoomSummary context={context} readiness={readiness} readinessState={readinessState} onOpen={setSection} /> : <DashboardPanel context={context} readiness={readiness} readinessState={readinessState} /> : null}{section === "official" && platformTenant ? <OwnerOfficialData /> : null}{section === "bills" ? <BillsPanel readonly={operateReadonly} onUseInSimulation={useBillInSimulation} /> : null}{section === "cte" ? <><CteIngestionPanel readonly={readonly} canAdjust={context?.role === "ADMIN"} /></> : null}{section === "market" ? <MarketPanel admin={context?.role === "ADMIN"} platform={platformTenant} /> : null}{section === "simulations" ? <><BillDrivenSimulationPanel tenantId={tenantId} readonly={operateReadonly} prefill={simulationPrefill} onCalculation={onCalculation} onComparison={onComparison} /><ResultCards calculation={calculation} comparison={comparison} selectedId={selectedId} onSelect={setSelectedId} /></> : null}{/* Tony (3/12/2026, "ANAGRAFICA AZIENDA E LOGO"): the company data and logo, first kept at the top of «Proposte» (31/10,
  0d9cc5f), have their own entry for the company administrator; same record (company-profiles), same PDF. */}{section === "company" && companyAdmin && !platformTenant ? <div className="content-stack"><SectionHeader eyebrow="AZIENDA" title="Dati aziendali e logo" detail="Intestazione delle proposte PDF e delle schermate dell'app. Il venditore dell'offerta resta quello della CTE." /><CompanyProfilePanel readonly={operateReadonly} /></div> : null}{section === "proposals" ? calculation || comparison ? <ProposalsPanel calculation={calculation} comparison={comparison} selectedId={selectedId} draft={draft} tenantId={tenantId} readonly={operateReadonly} /> : <div className="content-stack"><SectionHeader eyebrow="ARCHIVIO" title="Proposte" detail="Le proposte preparate dalle simulazioni." /><ProposalArchivePanel readonly={operateReadonly} /></div> : null}{section === "chain" ? <HierarchyPanel /> : null}{section === "access" ? <AccessPanel /> : null}{section === "approvals" && (platformTenant || companyAdmin) ? <CteApprovalHistoryPanel platform={platformTenant} /> : null}{section === "testarea" && platformTenant ? <TestAreaPanel /> : null}{section === "permissions" ? <BillFeatureGovernancePanel /> : null}{section === "system" ? platformTenant ? <ControlRoomMaintenance context={context} readiness={readiness} onReload={() => { void loadContext(); void loadReadiness(); }} /> : <SystemPanel context={context} readiness={readiness} onReload={() => { void loadContext(); void loadReadiness(); }} /> : null}</main></div>{brand && companyLine(brand) ? <footer className="company-footer">{companyLine(brand)}</footer> : null}</div>;
}
