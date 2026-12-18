"use client";
import { useCallback, useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { requestJson, UiApiError } from "../lib/ui/client";
import { CUSTOMER_CATEGORY_LABEL, CUSTOMER_KIND_LABEL, searchBillSummaries, searchCustomerViews, type AcquisitionOutcome, type AcquisitionPlan, type BillReadSummary, type CustomerView, type RegistryView, type SupplyRecord } from "../lib/customers/model";
import { CustomerBillLink } from "./CustomerBillLink";

// Tony (24/11/2026, "FASE 2: ANAGRAFICA CLIENTI E POD"): persistent customer registry. The server decides everything (company,
// commercial perimeter, who may change what, duplicates, POD read on the bill); this screen only asks and shows the outcome.
// Tony (3/12/2026, "MODULO CLIENTI", passo 1): the screen removed on 24/11 (77e6a21) is back as «Clienti», in the current
// design: a searchable list (nominativo, ragione sociale, codice fiscale, partita IVA, POD/PDR), a customer page with its
// anagrafica, POD/PDR, bills, simulations and proposals, and the bills still to link. A linked bill reopens in «Nuova
// simulazione» (onOpenBill) to go on to the simulation and the proposal. Same API (/api/customers), same checks.

type Load = { readonly status: "loading" } | { readonly status: "error"; readonly message: string } | { readonly status: "ready"; readonly view: RegistryView };
type Form =
  | { readonly kind: "customer"; readonly customer: CustomerView["customer"] | null }
  | { readonly kind: "supply"; readonly customerId: string; readonly supply: SupplyRecord | null }
  | { readonly kind: "holder"; readonly supply: SupplyRecord };
const NOT_READ = "Non indicato";

function message(cause: unknown): string { return cause instanceof UiApiError ? cause.message : "Operazione non riuscita: riprova."; }
function italianDate(iso: string | null | undefined): string { const match = iso ? /^(\d{4})-(\d{2})-(\d{2})/.exec(iso) : null; return match ? `${match[3]}/${match[2]}/${match[1]}` : NOT_READ; }
const value = (data: FormData, key: string) => { const raw = data.get(key); return typeof raw === "string" && raw.trim() ? raw.trim() : null; };
const podLabel = (vector: "EE" | "GAS" | null) => vector === "GAS" ? "PDR" : "POD";

function CustomerForm({ customer, busy, onSubmit, onCancel }: { readonly customer: CustomerView["customer"] | null; readonly busy: boolean; readonly onSubmit: (body: Record<string, unknown>) => void; readonly onCancel: () => void }): ReactNode {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({ ...(customer ? { action: "UPDATE_CUSTOMER", customerId: customer.customerId } : { action: "CREATE_CUSTOMER" }), kind: value(data, "kind"), name: value(data, "name"), taxCode: value(data, "taxCode"), vatNumber: value(data, "vatNumber"), category: value(data, "category"), contacts: { email: value(data, "email"), phone: value(data, "phone"), postalAddress: value(data, "postalAddress") }, reason: value(data, "reason") });
  }
  return <form className="ui-card customer-form form-grid" onSubmit={submit} aria-label={customer ? "Modifica cliente" : "Nuovo cliente"}>
    <label className="form-field"><span className="form-label">Tipo</span><select name="kind" defaultValue={customer?.kind ?? "PERSON"}>{Object.entries(CUSTOMER_KIND_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="form-field"><span className="form-label">Ragione sociale o nominativo</span><input name="name" required defaultValue={customer?.name ?? ""} /></label>
    <label className="form-field"><span className="form-label">Codice fiscale</span><input name="taxCode" defaultValue={customer?.taxCode ?? ""} /></label>
    <label className="form-field"><span className="form-label">Partita IVA</span><input name="vatNumber" defaultValue={customer?.vatNumber ?? ""} /></label>
    <label className="form-field"><span className="form-label">Tipologia</span><select name="category" defaultValue={customer?.category ?? ""}><option value="">Non indicata</option>{Object.entries(CUSTOMER_CATEGORY_LABEL).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
    <label className="form-field"><span className="form-label">Email</span><input name="email" type="email" defaultValue={customer?.contacts.email ?? ""} /></label>
    <label className="form-field"><span className="form-label">Telefono</span><input name="phone" defaultValue={customer?.contacts.phone ?? ""} /></label>
    <label className="form-field"><span className="form-label">Indirizzo di corrispondenza</span><input name="postalAddress" defaultValue={customer?.contacts.postalAddress ?? ""} /></label>
    {customer ? <label className="form-field"><span className="form-label">Motivo della modifica</span><input name="reason" /></label> : null}
    <div className="button-row"><button className="button compact" type="submit" disabled={busy}>{customer ? "Salva modifiche" : "Crea cliente"}</button><button className="button compact secondary" type="button" onClick={onCancel} disabled={busy}>Annulla</button></div>
  </form>;
}

function SupplyForm({ customerId, supply, busy, onSubmit, onCancel }: { readonly customerId: string; readonly supply: SupplyRecord | null; readonly busy: boolean; readonly onSubmit: (body: Record<string, unknown>) => void; readonly onCancel: () => void }): ReactNode {
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const technical = { voltageLevel: value(data, "voltageLevel"), powerKw: value(data, "powerKw"), annualConsumption: value(data, "annualConsumption"), distributor: value(data, "distributor") };
    onSubmit(supply ? { action: "UPDATE_SUPPLY", supplyId: supply.supplyId, address: value(data, "address"), technical, reason: value(data, "reason") } : { action: "ADD_SUPPLY", customerId, vector: value(data, "vector"), reference: value(data, "reference"), address: value(data, "address"), technical, from: value(data, "from") });
  }
  return <form className="ui-card customer-form form-grid" onSubmit={submit} aria-label={supply ? "Modifica POD" : "Aggiungi POD"}>
    {supply ? null : <><label className="form-field"><span className="form-label">Fornitura</span><select name="vector" defaultValue="EE"><option value="EE">Energia elettrica (POD)</option><option value="GAS">Gas (PDR)</option></select></label>
      <label className="form-field"><span className="form-label">POD o PDR</span><input name="reference" required /></label>
      <label className="form-field"><span className="form-label">Intestatario dal</span><input name="from" type="date" /></label></>}
    <label className="form-field"><span className="form-label">Indirizzo di fornitura</span><input name="address" defaultValue={supply?.address ?? ""} /></label>
    <label className="form-field"><span className="form-label">Tensione</span><input name="voltageLevel" defaultValue={supply?.technical.voltageLevel ?? ""} /></label>
    <label className="form-field"><span className="form-label">Potenza (kW)</span><input name="powerKw" inputMode="decimal" defaultValue={supply?.technical.powerKw ?? ""} /></label>
    <label className="form-field"><span className="form-label">Consumo annuo</span><input name="annualConsumption" inputMode="decimal" defaultValue={supply?.technical.annualConsumption ?? ""} /></label>
    <label className="form-field"><span className="form-label">Distributore</span><input name="distributor" defaultValue={supply?.technical.distributor ?? ""} /></label>
    {supply ? <label className="form-field"><span className="form-label">Motivo della modifica</span><input name="reason" /></label> : null}
    <div className="button-row"><button className="button compact" type="submit" disabled={busy}>{supply ? "Salva POD" : "Aggiungi POD"}</button><button className="button compact secondary" type="button" onClick={onCancel} disabled={busy}>Annulla</button></div>
  </form>;
}

function HolderForm({ supply, customers, busy, onSubmit, onCancel }: { readonly supply: SupplyRecord; readonly customers: readonly CustomerView[]; readonly busy: boolean; readonly onSubmit: (body: Record<string, unknown>) => void; readonly onCancel: () => void }): ReactNode {
  const current = supply.holders.find((holder) => holder.to === null)?.customerId;
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const data = new FormData(event.currentTarget); onSubmit({ action: "CHANGE_HOLDER", supplyId: supply.supplyId, customerId: value(data, "customerId"), from: value(data, "from"), reason: value(data, "reason") }); }
  return <form className="ui-card customer-form form-grid" onSubmit={submit} aria-label="Cambio di intestatario">
    <p className="muted">Cambio di intestatario di {supply.reference}: l&apos;intestatario attuale viene chiuso alla data indicata e resta nella storia con le sue bollette.</p>
    <label className="form-field"><span className="form-label">Nuovo intestatario</span><select name="customerId" required defaultValue="">{[<option key="" value="" disabled>Scegli il cliente</option>, ...customers.filter((view) => view.customer.customerId !== current).map((view) => <option key={view.customer.customerId} value={view.customer.customerId}>{view.customer.name}{view.customer.taxCode || view.customer.vatNumber ? ` · ${view.customer.taxCode ?? view.customer.vatNumber}` : ""}</option>)]}</select></label>
    <label className="form-field"><span className="form-label">Dal</span><input name="from" type="date" required /></label>
    <label className="form-field"><span className="form-label">Motivo</span><input name="reason" required placeholder="Voltura, subentro…" /></label>
    <div className="button-row"><button className="button compact" type="submit" disabled={busy}>Registra cambio</button><button className="button compact secondary" type="button" onClick={onCancel} disabled={busy}>Annulla</button></div>
  </form>;
}

function billLine(bill: BillReadSummary | undefined, billId: string): string {
  if (!bill) return "Bolletta non visibile";
  return [bill.periodStart || bill.periodEnd ? `${italianDate(bill.periodStart)} - ${italianDate(bill.periodEnd)}` : `bolletta ${billId.slice(0, 8)}`, bill.supplier, bill.supplyReference ? `${podLabel(bill.vector)} ${bill.supplyReference}` : null].filter(Boolean).join(" · ");
}

/** One row of the list: who the customer is, at a glance; the whole row opens the customer page. */
export function CustomerRow({ view, onOpen }: { readonly view: CustomerView; readonly onOpen: () => void }): ReactNode {
  const { customer } = view;
  const references = view.supplies.filter((supply) => supply.current).map((supply) => supply.reference);
  return <li><button type="button" className="customer-row" onClick={onOpen}>
    <span className="customer-row-name">{customer.name}</span>
    <span className="customer-row-facts">
      <span>{customer.vatNumber ? `P. IVA ${customer.vatNumber}` : customer.taxCode ? `CF ${customer.taxCode}` : "CF/P. IVA non indicati"}</span>
      <span>{references.length ? references.join(", ") : "nessun POD/PDR"}</span>
      <span>{view.billIds.length === 1 ? "1 bolletta" : `${view.billIds.length} bollette`}</span>
    </span>
  </button></li>;
}

/** The customer page: four boxes like «Dati letti», with the actions the server allows. */
export function CustomerPage({ view, names, bills, busy, readonly, onForm, onBack, onOpenBill }: { readonly view: CustomerView; readonly names: ReadonlyMap<string, string>; readonly bills: ReadonlyMap<string, BillReadSummary>; readonly busy: boolean; readonly readonly: boolean; readonly onForm: (form: Form) => void; readonly onBack: () => void; readonly onOpenBill?: (billId: string) => void }): ReactNode {
  const { customer } = view;
  const edit = view.canEdit && !readonly;
  return <div className="content-stack customer-page">
    <div className="customer-page-head">
      <button className="button compact secondary" type="button" onClick={onBack}>← Tutti i clienti</button>
      <div><h3>{customer.name}</h3><p className="muted">{CUSTOMER_KIND_LABEL[customer.kind]}{customer.category ? ` · ${CUSTOMER_CATEGORY_LABEL[customer.category]}` : ""}</p></div>
      {edit ? <div className="button-row"><button className="button compact secondary" type="button" disabled={busy} onClick={() => onForm({ kind: "customer", customer })}>Modifica cliente</button><button className="button compact secondary" type="button" disabled={busy} onClick={() => onForm({ kind: "supply", customerId: customer.customerId, supply: null })}>Aggiungi POD/PDR</button></div> : null}
    </div>
    <div className="bill-read-details">
      <section className="bill-read-section" aria-label="Anagrafica"><h4>Anagrafica</h4><dl className="bill-read-grid">
        <div className="bill-read-row"><dt>Codice fiscale</dt><dd>{customer.taxCode ?? NOT_READ}</dd></div>
        <div className="bill-read-row"><dt>Partita IVA</dt><dd>{customer.vatNumber ?? NOT_READ}</dd></div>
        <div className="bill-read-row"><dt>Email</dt><dd>{customer.contacts.email ?? NOT_READ}</dd></div>
        <div className="bill-read-row"><dt>Telefono</dt><dd>{customer.contacts.phone ?? NOT_READ}</dd></div>
        <div className="bill-read-row"><dt>Indirizzo di corrispondenza</dt><dd>{customer.contacts.postalAddress ?? NOT_READ}</dd></div>
        <div className="bill-read-row"><dt>Registrato il</dt><dd>{italianDate(customer.history[0]?.at)}</dd></div>
      </dl></section>
      <section className="bill-read-section" aria-label="Punti di fornitura"><h4>Punti di fornitura</h4>
        {view.supplies.length ? <ul className="customer-list-plain">{view.supplies.map((supply) => <li key={supply.supplyId}>
          <p className="customer-item-title">{supply.vector === "GAS" ? "PDR" : "POD"} {supply.reference}{supply.current ? "" : <small className="muted"> · intestatario precedente</small>}</p>
          <dl className="bill-read-grid">
            <div className="bill-read-row"><dt>Indirizzo di fornitura</dt><dd>{supply.address ?? NOT_READ}</dd></div>
            <div className="bill-read-row"><dt>Dati tecnici</dt><dd>{[supply.technical.voltageLevel, supply.technical.powerKw !== null ? `${supply.technical.powerKw.toLocaleString("it-IT")} kW` : null, supply.technical.annualConsumption !== null ? `${supply.technical.annualConsumption.toLocaleString("it-IT")} annui` : null, supply.technical.distributor].filter(Boolean).join(" · ") || NOT_READ}</dd></div>
            <div className="bill-read-row"><dt>Intestatari</dt><dd>{supply.holders.map((holder) => `${names.get(holder.customerId) ?? "cliente non visibile"} (${holder.from ? `dal ${italianDate(holder.from)}` : "dall'inizio"}${holder.to ? ` al ${italianDate(holder.to)}` : ", attuale"})`).join("; ")}</dd></div>
          </dl>
          {edit && supply.current ? <div className="button-row"><button className="button compact secondary" type="button" disabled={busy} onClick={() => onForm({ kind: "supply", customerId: customer.customerId, supply })}>Modifica POD/PDR</button><button className="button compact secondary" type="button" disabled={busy} onClick={() => onForm({ kind: "holder", supply })}>Cambio intestatario</button></div> : null}
        </li>)}</ul> : <p className="muted">Nessun POD/PDR registrato.</p>}
      </section>
      <section className="bill-read-section" aria-label="Bollette"><h4>Bollette ({view.billIds.length})</h4>
        {view.billIds.length ? <ul className="customer-list-plain">{view.billIds.map((billId) => <li key={billId} className="customer-line">
          <span>{billLine(bills.get(billId), billId)}</span>
          {onOpenBill && bills.has(billId) ? <button className="button compact secondary" type="button" onClick={() => onOpenBill(billId)}>Apri per simulare</button> : null}
        </li>)}</ul> : <p className="muted">Nessuna bolletta collegata: le bollette si collegano da sole quando confermi i dati letti.</p>}
      </section>
      <section className="bill-read-section" aria-label="Simulazioni e proposte"><h4>Simulazioni e proposte</h4>
        <p className="customer-item-title">Simulazioni ({view.simulations.length})</p>
        {view.simulations.length ? <ul className="customer-list-plain">{view.simulations.map((item) => <li key={item.comparisonId} className="customer-line"><span>{item.calculatedAt ? `Calcolata il ${italianDate(item.calculatedAt)}` : "Data non indicata"} · {billLine(bills.get(item.billId), item.billId)}</span></li>)}</ul> : <p className="muted">Nessuna simulazione sulle bollette collegate.</p>}
        <p className="customer-item-title">Proposte ({view.proposals.length})</p>
        {view.proposals.length ? <ul className="customer-list-plain">{view.proposals.map((item) => <li key={item.proposalId} className="customer-line"><span>Proposta {item.proposalId.slice(0, 8)} · {billLine(bills.get(item.billId), item.billId)}</span></li>)}</ul> : <p className="muted">Nessuna proposta: le proposte si consultano e si inviano dalla sezione «Proposte».</p>}
      </section>
    </div>
    {customer.history.length > 1 ? <section className="ui-card customer-history" aria-label="Storia delle modifiche"><h4>Storia delle modifiche</h4><ul className="customer-list-plain">{customer.history.map((change, index) => <li key={index} className="customer-line"><span>{italianDate(change.at)} · {change.action === "CREATED" ? "creato" : `modificati: ${Object.keys(change.changes).join(", ")}`}{change.reason ? ` · ${change.reason}` : ""}</span></li>)}</ul></section> : null}
  </div>;
}

type Tab = "customers" | "toLink";
const AUTOMATIC: readonly AcquisitionOutcome[] = ["LINK", "ADD_SUPPLY", "CREATE"];

export default function CustomerRegistryPanel({ readonly = false, onOpenBill }: { readonly readonly?: boolean; readonly onOpenBill?: (billId: string) => void }): ReactNode {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<Tab>("customers");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const reload = useCallback(() => { setLoad({ status: "loading" }); setAttempt((value) => value + 1); }, []);
  useEffect(() => {
    let current = true;
    requestJson<RegistryView>("/api/customers")
      .then((view) => { if (current) setLoad({ status: "ready", view }); })
      .catch((cause: unknown) => { if (current) setLoad({ status: "error", message: message(cause) }); });
    return () => { current = false; };
  }, [attempt]);
  const run = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true); setNotice(null);
    try {
      const result = await requestJson<{ readonly customer?: { readonly customerId: string }; readonly plan?: AcquisitionPlan; readonly applied?: boolean }>("/api/customers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      setForm(null); setNotice(result.plan ? { ok: result.applied === true, text: result.applied ? "Bolletta collegata automaticamente." : result.plan.message } : { ok: true, text: "Salvato." });
      if (body.action === "CREATE_CUSTOMER" && result.customer) { setOpenId(result.customer.customerId); setTab("customers"); }
      reload();
    } catch (cause) { setNotice({ ok: false, text: message(cause) }); }
    finally { setBusy(false); }
  }, [reload]);
  const view = load.status === "ready" ? load.view : null;
  const shown = useMemo(() => view ? searchCustomerViews(view.customers, query) : [], [view, query]);
  const names = useMemo(() => new Map((view?.customers ?? []).map((item) => [item.customer.customerId, item.customer.name])), [view]);
  const bills = useMemo(() => new Map((view?.bills ?? []).map((bill) => [bill.billId, bill])), [view]);
  // Tony (3/12/2026, "ACQUISIZIONE AUTOMATICA CLIENTI"): this list holds only the exceptions; bills confirmed before the automatic
  // acquisition are applied one at a time, never in bulk; bills not yet confirmed wait for their confirmation.
  const toLinkAll = useMemo(() => view ? view.bills.filter((bill) => bill.acquisition.outcome === "REVIEW") : [], [view]);
  const ready = useMemo(() => view ? searchBillSummaries(view.bills.filter((bill) => AUTOMATIC.includes(bill.acquisition.outcome)), query) : [], [view, query]);
  const waiting = view ? view.bills.filter((bill) => bill.acquisition.outcome === "WAITING").length : 0;
  const toLink = useMemo(() => searchBillSummaries(toLinkAll, query), [toLinkAll, query]);
  const opened = view && openId ? view.customers.find((item) => item.customer.customerId === openId) ?? null : null;
  const forms = <>
    {form?.kind === "customer" ? <CustomerForm customer={form.customer} busy={busy} onSubmit={(body) => void run(body)} onCancel={() => setForm(null)} /> : null}
    {form?.kind === "supply" ? <SupplyForm customerId={form.customerId} supply={form.supply} busy={busy} onSubmit={(body) => void run(body)} onCancel={() => setForm(null)} /> : null}
    {form?.kind === "holder" && view ? <HolderForm supply={form.supply} customers={view.customers} busy={busy} onSubmit={(body) => void run(body)} onCancel={() => setForm(null)} /> : null}
  </>;
  return <div className="content-stack customer-registry">
    <div className="section-header"><div><p className="eyebrow">CLIENTI</p><h2>Clienti</h2><p className="section-detail">Anagrafica dei clienti dell&apos;azienda con POD/PDR, bollette, simulazioni e proposte. Quando confermi i dati letti di una bolletta il cliente viene riconosciuto o creato e collegato da solo, se i dati sono certi; qui restano solo i casi da verificare. Nessun cliente viene unito o spostato in automatico.</p></div>
      {view?.canCreate && !readonly ? <button className="button compact" type="button" disabled={busy} onClick={() => { setOpenId(null); setForm({ kind: "customer", customer: null }); }}>Nuovo cliente</button> : null}</div>
    {notice ? <p className={notice.ok ? "inline-success" : "warning-text"} role={notice.ok ? "status" : "alert"}>{notice.text}</p> : null}
    {load.status === "loading" ? <p className="muted" role="status">Caricamento dei clienti…</p>
      : load.status === "error" ? <div className="warning-text" role="alert"><p>{load.message}</p><button className="button compact secondary" type="button" onClick={reload}>Riprova</button></div>
      : opened ? <>{forms}<CustomerPage view={opened} names={names} bills={bills} busy={busy} readonly={readonly} onForm={setForm} onBack={() => { setOpenId(null); setForm(null); }} onOpenBill={onOpenBill} /></>
      : <>
        <section className="ui-card customer-search" aria-label="Ricerca">
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome, ragione sociale, CF, P. IVA o POD" aria-label="Cerca per nominativo, ragione sociale, codice fiscale, partita IVA o POD/PDR" />
          <div className="customer-tabs" role="tablist" aria-label="Viste">
            <button type="button" role="tab" aria-selected={tab === "customers"} className={tab === "customers" ? "active" : ""} onClick={() => setTab("customers")}>Clienti ({shown.length})</button>
            <button type="button" role="tab" aria-selected={tab === "toLink"} className={tab === "toLink" ? "active" : ""} onClick={() => setTab("toLink")}>Bollette da verificare ({toLink.length})</button>
          </div>
        </section>
        {forms}
        {tab === "customers" ? <>
          {load.view.anomalies.length ? <section className="ui-card customer-anomalies" aria-label="Da verificare"><h4>Da verificare ({load.view.anomalies.length})</h4><ul>{load.view.anomalies.map((anomaly, index) => <li key={`${anomaly.code}-${index}`}>{anomaly.message}</li>)}</ul></section> : null}
          {!load.view.customers.length ? <p className="muted">Nessun cliente registrato: crealo con «Nuovo cliente» o dai dati letti di una bolletta.</p>
            : !shown.length ? <p className="muted">Nessun cliente corrisponde alla ricerca.</p>
            : <ul className="customer-rows" aria-label="Clienti">{shown.map((item) => <CustomerRow key={item.customer.customerId} view={item} onOpen={() => { setForm(null); setOpenId(item.customer.customerId); }} />)}</ul>}
        </>
          : <>
            {!toLinkAll.length ? <p className="muted">Nessuna bolletta da verificare: le bollette confermate sono collegate in automatico.</p>
              : !toLink.length ? <p className="muted">Nessuna bolletta da verificare corrisponde alla ricerca.</p>
              : <ul className="customer-rows" aria-label="Bollette da verificare">{toLink.map((bill) => <li key={bill.billId} className="ui-card customer-to-link">
                <p className="customer-item-title">{bill.customerName ?? "Intestatario non letto"} <small className="muted">{[bill.taxIdentifier, billLine(bill, bill.billId)].filter(Boolean).join(" · ")}</small></p>
                <p className="customer-exception">{bill.acquisition.message}</p>
                <CustomerBillLink bill={bill} view={load.view} busy={busy} readonly={readonly} onAction={(body) => void run(body)} />
                {onOpenBill ? <div className="button-row"><button className="button compact secondary" type="button" onClick={() => onOpenBill(bill.billId)}>Apri per simulare</button></div> : null}
              </li>)}</ul>}
            {ready.length ? <section className="ui-card customer-ready" aria-label="Pronte per il collegamento automatico">
              <h4>Pronte per il collegamento automatico ({ready.length})</h4>
              <p className="muted">Bollette confermate prima dell&apos;acquisizione automatica: si collegano quando le riapri o con «Collega», una alla volta.</p>
              <ul className="customer-list-plain">{ready.map((bill) => <li key={bill.billId} className="customer-line">
                <span>{bill.acquisition.message} <small className="muted">{billLine(bill, bill.billId)}</small></span>
                {readonly ? null : <button className="button compact secondary" type="button" disabled={busy} onClick={() => void run({ action: "AUTO_ACQUIRE", billId: bill.billId })}>Collega</button>}
              </li>)}</ul>
            </section> : null}
            {waiting ? <p className="muted">{waiting === 1 ? "1 bolletta attende" : `${waiting} bollette attendono`} la conferma dei dati letti: il cliente viene riconosciuto alla conferma.</p> : null}
          </>}
      </>}
  </div>;
}
