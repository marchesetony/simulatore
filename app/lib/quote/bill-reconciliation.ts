// Tony (21/12/2026, "RICONCILIAZIONE BOLLETTA"): the invoice total is reconciled from the document's own items:
// components compared with the offer + the extraordinary items (e.g. spese di sollecito 9,00 €, RID impagato 13,00 €) =
// invoice total (211,23 + 9,00 + 13,00 = 233,23 €). The two extraordinary items are shown separately on screen and in the PDF,
// never mixed into the comparison.

export interface ExcludedBillItem { readonly label: string; readonly amount: number }
export interface InvoiceReconciliation {
  readonly comparable: number;
  readonly extraordinary: readonly ExcludedBillItem[];
  readonly invoiceTotal: number;
}

const cents = (value: number): number => Math.round(value * 100) / 100;

/** The reconciliation, or null when compared + extraordinary items do not give the printed total (within 2 cents). */
export function invoiceReconciliation(compared: number | null | undefined, excluded: readonly ExcludedBillItem[], printedTotal: number | null | undefined): InvoiceReconciliation | null {
  if (compared === null || compared === undefined || printedTotal === null || printedTotal === undefined || !Number.isFinite(compared) || !Number.isFinite(printedTotal)) return null;
  const sum = excluded.reduce((total, item) => total + item.amount, 0);
  if (Math.abs(compared + sum - printedTotal) > 0.02) return null;
  return { comparable: cents(compared), extraordinary: excluded.map((item) => ({ label: item.label, amount: cents(item.amount) })), invoiceTotal: cents(printedTotal) };
}

/** Why an item stays out of the comparison, in the customer's words. */
export function excludedItemReason(label: string): string {
  if (/^Ricalcoli/i.test(label)) return "riferiti a periodi precedenti, non al periodo confrontato";
  if (/sollecit/i.test(label)) return "spesa straordinaria di sollecito, non legata ai consumi del periodo confrontato";
  if (/\bRID\b|impagat/i.test(label)) return "spesa straordinaria per un pagamento non andato a buon fine, non legata ai consumi del periodo confrontato";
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
