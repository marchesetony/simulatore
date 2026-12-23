export function formatEuro(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return "Non disponibile";
  return new Intl.NumberFormat("it-IT", { style: "currency", currency: "EUR" }).format(amount);
}

// Tony (11/11/2026, "visualizzazione consumi"): consumption in kWh is shown without decimals, mathematically rounded
// (2.672,07 → 2.672; 526,62 → 527). Only the display: the data and the calculations keep the full value, and a total is
// rounded from the exact sum, never rebuilt from rounded parts.
const KWH = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 0, useGrouping: "always" });
export function formatKwh(value: number): string { return `${KWH.format(value)} kWh`; }

export function formatNumber(value: number | null | undefined, unit = ""): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "Non disponibile";
  const absolute = Math.abs(value);
  const display = absolute > 0 && absolute < 0.000005 ? "< 0,00001" : new Intl.NumberFormat("it-IT", { maximumFractionDigits: 5 }).format(value);
  return `${display}${unit ? ` ${unit}` : ""}`;
}

export function statusLabel(value: string | null | undefined): string {
  if (!value) return "Non disponibile";
  const labels: Record<string, string> = {
    REVIEW_REQUIRED: "Revisione richiesta",
    CONFIRMED: "Confermato",
    UNCERTAIN: "Da verificare",
    NOT_FOUND: "Non rilevato",
    CORRECTED: "Corretto",
    FAILED: "Non riuscito",
    APPROVED: "Approvato",
    UPLOADED: "Caricato",
    OCR_PROCESSING: "Analisi OCR in corso",
    EXTRACTION_PROCESSING: "Estrazione in corso",
    PROVIDER_NOT_CONFIGURED: "Provider non configurato",
  };
  return labels[value] ?? value.replaceAll("_", " ").toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
}

export function safeText(value: unknown, fallback = "Non disponibile"): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

export function formatDisplayDate(value: string | null | undefined): string {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value;
}

export function formatInclusivePeriodEnd(endExclusive: string | null | undefined): string | null {
  if (!endExclusive) return null;
  const date = new Date(`${endExclusive}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return endExclusive;
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

/**
 * Tony (3/12/2026): «se il documento indica 31/08, l'interfaccia deve visualizzare 31/08, non 30/08». A stored period end is
 * exclusive only in the form read from month names («Agosto 2026» → 2026-08-01, 2026-09-01): an end on the 1st after a later
 * start. Printed day dates keep their last day and are shown as printed. Same rule as ingestion/bta6-power-basis.ts
 * (lastBilledDay) and the calculation (simulationPeriodOf).
 */
export function billDisplayEnd(start: string | null | undefined, end: string | null | undefined): string | null {
  const exclusive = Boolean(start && end && /^\d{4}-\d{2}-01$/.test(end) && start < end);
  return exclusive ? formatInclusivePeriodEnd(end) : end || null;
}
export function formatBillDisplayPeriod(start: string | null | undefined, end: string | null | undefined): string {
  const inclusiveEnd = billDisplayEnd(start, end);
  return start && inclusiveEnd ? `${formatDisplayDate(start)} – ${formatDisplayDate(inclusiveEnd)}` : "";
}
