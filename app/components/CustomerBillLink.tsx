"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { requestJson, UiApiError } from "../lib/ui/client";
import type { AcquisitionOutcome, AcquisitionPlan, BillReadSummary, RegistryView } from "../lib/customers/model";

const AUTOMATIC: readonly AcquisitionOutcome[] = ["LINK", "ADD_SUPPLY", "CREATE"];

// Tony (3/12/2026, "MODULO CLIENTI", passo 2): the link between a bill and a customer, shared by «Dati letti» and the Clienti
// screen. It only proposes what the server already finds (codice fiscale / partita IVA or POD read on the bill,
// suggestedCustomerIds) and asks the operator to confirm before anything is linked or created; duplicates are refused by the
// server (registry.ts: CUSTOMER_ALREADY_REGISTERED, SUPPLY_ALREADY_REGISTERED, BILL_SUPPLY_MISMATCH).

type Pending = { readonly kind: "link"; readonly customerId: string; readonly supplyId: string; readonly label: string } | { readonly kind: "create" } | null;

/** The customer and POD a bill can be linked to: the POD read on the bill, held (now or before) by a visible customer. */
export function linkOptions(bill: BillReadSummary, view: Pick<RegistryView, "customers">): readonly { readonly customerId: string; readonly supplyId: string; readonly label: string; readonly suggested: boolean }[] {
  return view.customers.flatMap((item) => item.supplies
    .filter((supply) => bill.supplyReference ? supply.reference === bill.supplyReference : bill.suggestedCustomerIds.includes(item.customer.customerId))
    .map((supply) => ({ customerId: item.customer.customerId, supplyId: supply.supplyId, label: `${item.customer.name} · ${supply.vector === "GAS" ? "PDR" : "POD"} ${supply.reference}${supply.current ? "" : " (intestatario precedente)"}`, suggested: bill.suggestedCustomerIds.includes(item.customer.customerId) })))
    .sort((a, b) => Number(b.suggested) - Number(a.suggested) || a.label.localeCompare(b.label, "it"));
}

/** Customers found by the identifier read on the bill who do not hold its POD: the POD must be added to them first. */
export function sameIdWithoutPod(bill: BillReadSummary, view: Pick<RegistryView, "customers">): readonly string[] {
  if (!bill.supplyReference) return [];
  return view.customers.filter((item) => bill.suggestedCustomerIds.includes(item.customer.customerId) && !item.supplies.some((supply) => supply.reference === bill.supplyReference)).map((item) => item.customer.name);
}

export function CustomerBillLink({ bill, view, busy, readonly, onAction }: { readonly bill: BillReadSummary; readonly view: Pick<RegistryView, "customers" | "canCreate">; readonly busy: boolean; readonly readonly: boolean; readonly onAction: (body: Record<string, unknown>) => void }): ReactNode {
  const [pending, setPending] = useState<Pending>(null);
  if (bill.linked) {
    const customer = view.customers.find((item) => item.customer.customerId === bill.linked!.customerId);
    const supply = customer?.supplies.find((item) => item.supplyId === bill.linked!.supplyId);
    return <p className="customer-link-state" role="status"><span className="customer-link-mark" aria-hidden="true">✓</span> Collegata a <strong>{customer?.customer.name ?? "un cliente non visibile"}</strong>{supply ? ` · ${supply.vector === "GAS" ? "PDR" : "POD"} ${supply.reference}` : ""}</p>;
  }
  const options = linkOptions(bill, view);
  const withoutPod = sameIdWithoutPod(bill, view);
  const canCreate = view.canCreate && Boolean(bill.customerName && bill.supplyReference) && !options.length && !withoutPod.length;
  if (pending) {
    const text = pending.kind === "link"
      ? <>Collegare la bolletta a <strong>{pending.label}</strong>? La bolletta non viene modificata.</>
      : <>Creare il cliente <strong>{bill.customerName}</strong>{bill.taxIdentifier ? ` (${bill.taxIdentifier})` : ""} con {bill.vector === "GAS" ? "PDR" : "POD"} <strong>{bill.supplyReference}</strong> dai dati letti e collegarlo a questa bolletta?</>;
    return <div className="customer-link-confirm" role="group" aria-label="Conferma">
      <p>{text}</p>
      <div className="button-row">
        <button className="button compact" type="button" disabled={busy} onClick={() => { onAction(pending.kind === "link" ? { action: "LINK_BILL", billId: bill.billId, customerId: pending.customerId, supplyId: pending.supplyId, reason: "collegata dall'operatore" } : { action: "CREATE_FROM_BILL", billId: bill.billId }); setPending(null); }}>{pending.kind === "link" ? "Conferma collegamento" : "Conferma creazione"}</button>
        <button className="button compact secondary" type="button" disabled={busy} onClick={() => setPending(null)}>Annulla</button>
      </div>
    </div>;
  }
  return <div className="customer-link">
    {options.length ? <ul className="customer-link-options">{options.map((option) => <li key={option.supplyId + option.customerId}>
      <span>{option.label}{option.suggested ? <small className="customer-link-hint"> stesso codice fiscale, partita IVA o POD letto</small> : null}</span>
      {readonly ? null : <button className="button compact secondary" type="button" disabled={busy} onClick={() => setPending({ kind: "link", customerId: option.customerId, supplyId: option.supplyId, label: option.label })}>Collega</button>}
    </li>)}</ul> : null}
    {withoutPod.length ? <p className="muted">{withoutPod.join(", ")}: stesso codice fiscale o partita IVA, ma senza il {bill.vector === "GAS" ? "PDR" : "POD"} {bill.supplyReference}. Aggiungilo nella scheda del cliente (sezione Clienti), poi collega la bolletta.</p> : null}
    {canCreate && !readonly ? <button className="button compact secondary" type="button" disabled={busy} onClick={() => setPending({ kind: "create" })}>Crea cliente dai dati letti</button> : null}
    {!options.length && !withoutPod.length && !canCreate ? <p className="muted">{!bill.customerName ? "Intestatario non letto: crea il cliente dalla sezione Clienti." : !bill.supplyReference ? "POD/PDR non letto: crea il cliente e il POD dalla sezione Clienti." : "Nessun cliente corrispondente."}</p> : null}
  </div>;
}

/**
 * Tony (3/12/2026, "MODULO CLIENTI", passo 2): the «Cliente» box of «Dati letti». It reads the registry the user may see
 * (/api/customers) and shows whether this bill is linked. It never stops the flow: if the registry cannot be read the box says
 * so and «Cerca le CTE utilizzabili» works as before.
 * Tony (3/12/2026, "ACQUISIZIONE AUTOMATICA CLIENTI"): once the bill is confirmed, a certain match is applied by itself (once per
 * bill on this screen; the server repeats nothing); before the confirmation the box says when it will happen; an uncertain case
 * says why and offers the manual link or creation, each confirmed by the operator.
 */
export function BillCustomerBox({ billId, readonly }: { readonly billId: string; readonly readonly: boolean }): ReactNode {
  const [view, setView] = useState<RegistryView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ readonly ok: boolean; readonly text: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const tried = useRef(new Set<string>());
  useEffect(() => {
    let current = true;
    requestJson<RegistryView>("/api/customers")
      .then((loaded) => { if (current) { setView(loaded); setFailure(null); } })
      .catch((cause: unknown) => { if (current) setFailure(cause instanceof UiApiError ? cause.message : "Anagrafica clienti non disponibile."); });
    return () => { current = false; };
  }, [billId, attempt]);
  const run = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true); setNotice(null);
    try {
      const result = await requestJson<{ readonly plan?: AcquisitionPlan; readonly applied?: boolean }>("/api/customers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      setNotice(body.action === "AUTO_ACQUIRE" ? (result.applied ? { ok: true, text: "Collegata automaticamente." } : null) : { ok: true, text: body.action === "CREATE_FROM_BILL" ? "Cliente creato e bolletta collegata." : "Bolletta collegata." });
      setAttempt((value) => value + 1);
    }
    catch (cause) { setNotice({ ok: false, text: cause instanceof UiApiError ? cause.message : "Operazione non riuscita: riprova." }); }
    finally { setBusy(false); }
  }, []);
  const bill = view?.bills.find((item) => item.billId === billId) ?? null;
  const automatic = Boolean(bill && AUTOMATIC.includes(bill.acquisition.outcome));
  useEffect(() => {
    if (!bill || !automatic || readonly || !view?.canCreate || tried.current.has(bill.billId)) return;
    tried.current.add(bill.billId);
    void run({ action: "AUTO_ACQUIRE", billId: bill.billId });
  }, [bill, automatic, readonly, view?.canCreate, run]);
  const plan = bill?.acquisition ?? null;
  return <section className="bill-read-section customer-box" aria-label="Cliente">
    <h4>Cliente</h4>
    {failure ? <p className="muted">{failure} Puoi proseguire con la simulazione e collegare il cliente in seguito dalla sezione Clienti.</p>
      : !view ? <p className="muted" role="status">Ricerca del cliente…</p>
      : !bill || !plan ? <p className="muted">Bolletta non presente nell&apos;anagrafica visibile.</p>
      : bill.linked ? <CustomerBillLink bill={bill} view={view} busy={busy} readonly={readonly} onAction={(body) => void run(body)} />
      : plan.outcome === "WAITING" ? <p className="muted">{plan.message}</p>
      : automatic ? <p className="muted" role="status">{busy ? "Collegamento automatico in corso…" : plan.message}</p>
      : <><p className="customer-exception">{plan.message}</p><CustomerBillLink bill={bill} view={view} busy={busy} readonly={readonly} onAction={(body) => void run(body)} /></>}
    {notice ? <p className={notice.ok ? "inline-success" : "warning-text"} role={notice.ok ? "status" : "alert"}>{notice.text}</p> : null}
    {bill && !bill.linked ? <p className="muted customer-box-note">Facoltativo: la simulazione prosegue anche senza cliente collegato.</p> : null}
  </section>;
}
