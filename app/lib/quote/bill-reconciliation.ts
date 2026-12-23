// Tony (21/12/2026, "RICONCILIAZIONE BOLLETTA"): the invoice total is reconciled from the document's own items:
// components compared with the offer + the extraordinary items (e.g. spese di sollecito 9,00 €, RID impagato 13,00 €) =
// invoice total (211,23 + 9,00 + 13,00 = 233,23 €). The two extraordinary items are shown separately on screen and in the PDF,
// never mixed into the comparison.

export interface ExcludedBillItem { readonly label: string; readonly amount: number }
export interface InvoiceReconciliation {
  readonly comparable: number;
  readonly extraordinary: readonly ExcludedBillItem[];
  readonly invoiceTotal: number;
  /** Tony 22/12/2026 18:02Z (protocollo di affidabilità, regola 5): RICONCILIATA when compared + extraordinary items give the
   *  printed total within 2 cents (rounding of the bill's lines to the cent); otherwise NON_RICONCILIATA, with the gap in
   *  euro and its cause. The gap is never compensated. */
  readonly status: "RICONCILIATA" | "NON_RICONCILIATA";
  readonly gap: number;
  readonly cause: string | null;
}

const cents = (value: number): number => Math.round(value * 100) / 100;

/** The reconciliation of the printed total, or null only when the printed or the compared total is not known. A total that
 *  does not reconcile is returned too, with the gap quantified and its cause, so screen and PDF show it instead of hiding it. */
export function invoiceReconciliation(compared: number | null | undefined, excluded: readonly ExcludedBillItem[], printedTotal: number | null | undefined, unclassified: readonly ExcludedBillItem[] = []): InvoiceReconciliation | null {
  if (compared === null || compared === undefined || printedTotal === null || printedTotal === undefined || !Number.isFinite(compared) || !Number.isFinite(printedTotal)) return null;
  const sum = excluded.reduce((total, item) => total + item.amount, 0);
  const gap = cents(printedTotal - compared - sum);
  // Collaudo economico 23/12/2026 (Tony 23/12 punto 5): a bill line the analysis could not classify is neither compared nor a
  // legitimate exclusion. The total is then not reconciled and the cause names each such line with its amount; nothing is
  // moved into the comparison or into the excluded items to make the total match (regola 4).
  // Audit 23/12/2026: when compared + excluded give the printed total, a detail line the analysis could not classify is already
  // inside the compared amounts (EE20829: UC3, UC6, uplift): it is named, but it does not make a total that matches unreconciled.
  const reconciled = Math.abs(printedTotal - compared - sum) <= 0.02 + 1e-9;
  const euro = (value: number): string => `${cents(value).toFixed(2).replace(".", ",")} €`;
  const named = unclassified.map((item) => `${item.label} ${euro(item.amount)}`).join("; ");
  const cause = reconciled
    ? [gap === 0 ? null : "arrotondamento al centesimo delle righe della bolletta", unclassified.length ? `voci di dettaglio non classificate, già comprese negli importi confrontati: ${named}` : null].filter(Boolean).join("; ") || null
    : unclassified.length
      ? `voci della bolletta non classificate, né confrontate né escluse: ${named}`
      : "differenza non attribuita a voci lette della bolletta: dato mancante nella lettura (voci non lette o non classificate)";
  return { comparable: cents(compared), extraordinary: excluded.map((item) => ({ label: item.label, amount: cents(item.amount) })), invoiceTotal: cents(printedTotal), status: reconciled ? "RICONCILIATA" : "NON_RICONCILIATA", gap, cause };
}

/** Why an item stays out of the comparison, in the customer's words. */
export function excludedItemReason(label: string): string {
  if (/^Ricalcoli/i.test(label)) return "riferiti a periodi precedenti, non al periodo confrontato";
  if (/\bCMOR\b|morosit/i.test(label)) return "corrispettivo di morosità (CMOR) per un debito verso un precedente fornitore, non legato ai consumi del periodo confrontato";
  if (/interessi/i.test(label)) return "interessi per ritardato pagamento, non legati ai consumi del periodo confrontato";
  if (/penal/i.test(label)) return "penale contrattuale, non legata ai consumi del periodo confrontato";
  if (/indennizz/i.test(label)) return "indennizzo riconosciuto al cliente, non legato ai consumi del periodo confrontato";
  if (/insolut|bollette precedenti|fattura n\.?/i.test(label) && !/\bRID\b|\bSDD\b|spese|costo|commission/i.test(label)) return "importo di bollette precedenti non pagate, non legato ai consumi del periodo confrontato";
  if (/sollecit/i.test(label)) return "spesa straordinaria di sollecito, non legata ai consumi del periodo confrontato";
  if (/\bRID\b|\bSDD\b|impagat|insolut/i.test(label)) return "spesa straordinaria per un pagamento non andato a buon fine, non legata ai consumi del periodo confrontato";
  return "partita della bolletta non legata ai consumi del periodo confrontato";
}

/** The invoice number: the reviewed field, else the document's own "Documento n. …" / "Fattura n. …" line. */
export function billDocumentNumber(reviewed: string | null | undefined, sources: readonly { readonly text?: string | null }[] = []): string {
  if (reviewed && reviewed.trim()) return reviewed.trim();
  for (const source of sources) {
    const match = /\b(?:Documento|Fattura|Bolletta)\s+(?:n\.?|nr\.?|numero)\s*([A-Z0-9][A-Z0-9/\-]{2,30})/i.exec(source.text ?? "");
    if (match) return match[1];
  }
  return "";
}
