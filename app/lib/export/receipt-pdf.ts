// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { SPECIAL_CONDITIONS_FOOTNOTE, SPECIAL_CONDITIONS_TITLE, specialConditionLines } from "../eligibility/special-conditions.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { pdfBytes, pdfText, type PdfImage, type PdfPage } from "./pdf.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { jpegSize } from "../company/profile.ts";
import { SAME_CTE_TOLERANCE_PERCENT } from "../quote/receipt";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { economicOutcome, OUTCOME_LABEL, outcomeAmount, outcomeTitle } from "../quote/economic-outcome.ts";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { appliedConditions, appliedIndexLines, unverifiedRegulatoryLines, COMPARISON_NATURE_FOOTER, COMPARISON_NATURE_NOTICE, cteFormula, customerCategoryLabel, PARTIAL_NOTICE, PARTIAL_TITLE, REGULATORY_REFERENCES, type MarketSources } from "./comparison-facts.ts";
import type { CompanyProfile } from "../company/profile";
import type { ProposalPresentation } from "../proposal/presentation";
import type { ProposalCanonicalSnapshot } from "../proposal/types";

/**
 * Tony (31/10): "l'offerta deve essere formulata come una bolletta come lo scontrino elettrico, con logo dell'azienda dati
 * aziendali percentuale e importo di risparmio annuale e mensile, oltre al nome della cte utilizzata e a uno specchietto che
 * paragona l'offerta alla bolletta che è stata simulata" — "in lingua italiana".
 * One A4 proposal laid out like a bill: company header with logo, customer and offer boxes, the savings, the scontrino
 * (bill against offer, voice by voice) and the comparison box.
 */
const W = 595;
const H = 842;
const L = 36;
const R = 559;
const BOTTOM = 56;
const INK = "0.10 0.16 0.26";
const MUTED = "0.40 0.45 0.53";
const TEAL = "0.03 0.49 0.46";
const TEAL_SOFT = "0.89 0.96 0.95";
const RED = "0.66 0.20 0.20";
const RED_SOFT = "0.99 0.93 0.93";
const LINE = "0.86 0.89 0.93";
const PANEL = "0.96 0.97 0.98";
const NAVY = "0.10 0.22 0.37";

// Helvetica widths (1/1000 em) for the characters a proposal prints; others take an average.
const NARROW = new Set([..." ,.;:'!|iIjlft()[]"]);
function charWidth(character: string, bold: boolean): number {
  if (/[0-9]/.test(character) || character === "€" || character === "$") return 556;
  if (NARROW.has(character)) return character === " " || character === "," || character === "." ? 278 : 300;
  if (character === "%") return 889;
  if (character === "-" || character === "−") return 333;
  if (character === "+") return 584;
  if (/[mwMW]/.test(character)) return bold ? 890 : 833;
  if (/[A-Z]/.test(character)) return bold ? 722 : 667;
  return bold ? 611 : 556;
}
function textWidth(value: string, size: number, bold = false): number { let total = 0; for (const character of value) total += charWidth(character, bold); return total * size / 1000; }

const EURO = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true });
const PERCENT = new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 });
/** «Risparmio ricorrente 1,00 €», «maggior costo ricorrente 2,49 €» or «nessuna differenza ricorrente» (Tony, 3/12/2026). */
function recurringText(saving: number): string {
  const outcome = economicOutcome(saving);
  return outcome === "EQUAL" ? "nessuna differenza ricorrente" : `${OUTCOME_LABEL[outcome].toLowerCase()} ricorrente ${euro(Math.abs(saving))}`;
}
function euro(value: number | null): string { return value === null ? "—" : `${EURO.format(value)} €`; }
function signed(value: number | null): string { return value === null ? "—" : Math.abs(value) < 0.005 ? "=" : `${value > 0 ? "+" : "-"}${EURO.format(Math.abs(value))} €`; }
function italianDate(value: string | null): string { return value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}` : "non indicata"; }

function wrap(value: string, width: number, size: number, bold = false): string[] {
  const words = value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [""];
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next, size, bold) <= width || !line) line = next; else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines.flatMap((item) => {
    if (textWidth(item, size, bold) <= width) return [item];
    const pieces: string[] = []; let piece = "";
    for (const character of item) { if (textWidth(piece + character, size, bold) > width && piece) { pieces.push(piece); piece = character; } else piece += character; }
    return piece ? [...pieces, piece] : pieces;
  });
}

class Sheet {
  readonly pages: PdfPage[] = [];
  y = H - 36;
  private readonly header: (sheet: Sheet, first: boolean) => void;
  constructor(header: (sheet: Sheet, first: boolean) => void) { this.header = header; this.page(true); }
  private page(first: boolean): void { this.pages.push({ commands: [], cursor: H }); this.y = H - 36; this.header(this, first); }
  get cmd(): string[] { return this.pages[this.pages.length - 1].commands; }
  need(height: number): void { if (this.y - height < BOTTOM) this.page(false); }
  text(value: string, x: number, y: number, size: number, options: { readonly bold?: boolean; readonly color?: string; readonly align?: "left" | "right" | "center" } = {}): void {
    const width = textWidth(value, size, options.bold);
    const left = options.align === "right" ? x - width : options.align === "center" ? x - width / 2 : x;
    this.cmd.push(`BT /${options.bold ? "F2" : "F1"} ${size} Tf ${options.color ?? INK} rg 1 0 0 1 ${left.toFixed(2)} ${y.toFixed(2)} Tm (${pdfText(value)}) Tj ET`);
  }
  rect(x: number, y: number, width: number, height: number, fill: string, stroke?: string): void {
    this.cmd.push(`q ${fill} rg ${stroke ? `${stroke} RG 0.6 w ` : ""}${x.toFixed(2)} ${y.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re ${stroke ? "B" : "f"} Q`);
  }
  line(x1: number, y1: number, x2: number, y2: number, color = LINE, width = 0.6): void { this.cmd.push(`q ${color} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`); }
  image(name: string, x: number, y: number, width: number, height: number): void { this.cmd.push(`q ${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /${name} Do Q`); }
  paragraph(value: string, x: number, width: number, size: number, options: { readonly bold?: boolean; readonly color?: string; readonly lineHeight?: number } = {}): void {
    const lineHeight = options.lineHeight ?? size * 1.4;
    for (const line of wrap(value, width, size, options.bold)) { this.need(lineHeight); this.text(line, x, this.y - size, size, options); this.y -= lineHeight; }
  }
  section(title: string): void {
    // Tony (19/12/2026): a title never stays alone at the bottom of a page, apart from the first lines of its content.
    this.need(64);
    this.y -= 14;
    this.text(title.toUpperCase(), L, this.y - 10, 9, { bold: true, color: TEAL });
    this.y -= 16;
    this.line(L, this.y, R, this.y, TEAL, 0.8);
    this.y -= 6;
  }
}

function companyLines(profile: CompanyProfile | null): string[] {
  if (!profile) return [];
  return [profile.address, [profile.vatNumber ? `P. IVA ${profile.vatNumber}` : "", profile.phone ? `Tel. ${profile.phone}` : ""].filter(Boolean).join(" · "), [profile.email, profile.website].filter(Boolean).join(" · ")].filter(Boolean);
}

function box(sheet: Sheet, x: number, top: number, width: number, title: string, lines: readonly (readonly [string, string])[]): number {
  const labelWidth = 70;
  const rows = lines.map(([label, value]) => ({ label, value: wrap(value || "—", width - labelWidth - 20, 8.5) }));
  const height = 26 + rows.reduce((total, row) => total + row.value.length * 11.5 + 2, 0) + 6;
  sheet.rect(x, top - height, width, height, PANEL, LINE);
  sheet.text(title.toUpperCase(), x + 10, top - 15, 7.5, { bold: true, color: TEAL });
  let y = top - 30;
  for (const row of rows) {
    sheet.text(row.label, x + 10, y, 7.5, { color: MUTED });
    row.value.forEach((line, index) => sheet.text(line, x + 10 + labelWidth, y - index * 11.5, 8.5, { bold: index === 0 && row.label === "Nome CTE" }));
    y -= row.value.length * 11.5 + 2;
  }
  return height;
}

/**
 * options.testAreaNotice (Tony 14/12/2026, «AREA DI PROVA»): text printed in red on every page of the PDFs generated in the
 * Area di Prova; without it (every commercial PDF) the document is exactly as before.
 */
/**
 * Tony (19/12/2026, «PDF di comparazione e norme ARERA»): presentation.documentKind TECHNICAL_PARTIAL prints a «PROSPETTO
 * TECNICO PARZIALE» (no overall saving, no convenience, no offer total) with options.gaps, the components not determinable;
 * options.marketSources gives the archive source of each market record the engine applied (read-only lookup by the server).
 */
export function renderReceiptProposal(proposal: ProposalCanonicalSnapshot, presentation: ProposalPresentation, profile: CompanyProfile | null, specialConditionCodes: readonly string[] = [], options: { readonly testAreaNotice?: string; readonly gaps?: readonly string[]; readonly marketSources?: MarketSources } = {}): Uint8Array {
  const partial = presentation.documentKind === "TECHNICAL_PARTIAL";
  const documentLabel = partial ? "Prospetto tecnico parziale" : "Proposta commerciale";
  const images: PdfImage[] = [];
  const logoBytes = profile?.logo ? new Uint8Array(Buffer.from(profile.logo.slice(profile.logo.indexOf(",") + 1), "base64")) : null;
  const logoSize = logoBytes ? jpegSize(logoBytes) : null;
  if (logoBytes && logoSize) images.push({ name: "Logo", jpeg: logoBytes, ...logoSize });
  const companyName = profile?.name || "";
  const issued = italianDate(proposal.generatedAt.slice(0, 10));

  const sheet = new Sheet((page, first) => {
    if (!first) {
      // Later pages: a slim band with the company and the proposal number.
      page.rect(0, H - 6, W, 6, NAVY);
      page.text(companyName || documentLabel, L, H - 28, 9, { bold: true });
      page.text(`${documentLabel} del ${issued}`, R, H - 28, 8, { color: MUTED, align: "right" });
      page.line(L, H - 36, R, H - 36);
      page.y = H - 48;
      return;
    }
    page.rect(0, H - 8, W, 8, NAVY);
    let textLeft = L;
    if (logoSize) {
      const scale = Math.min(110 / logoSize.width, 52 / logoSize.height);
      const width = logoSize.width * scale; const height = logoSize.height * scale;
      page.image("Logo", L, H - 30 - height, width, height);
      textLeft = L + width + 14;
    }
    if (companyName) page.text(companyName, textLeft, H - 40, 13, { bold: true });
    companyLines(profile).forEach((line, index) => page.text(line, textLeft, H - 54 - index * 10.5, 7.5, { color: MUTED }));
    page.text(partial ? PARTIAL_TITLE : "PROPOSTA COMMERCIALE", R, H - 38, 14, { bold: true, color: partial ? RED : NAVY, align: "right" });
    page.text(`Emesso il ${issued}`, R, H - 52, 8, { color: MUTED, align: "right" });
    if (!partial) page.text(`Offerta valida fino al ${italianDate(presentation.validUntil)}`, R, H - 63, 8, { bold: true, color: TEAL, align: "right" });
    page.line(L, H - 96, R, H - 96, LINE, 0.8);
    page.y = H - 106;
  });

  // Tony (19/12/2026, correzione 3): what the document is not, under the title of every PDF.
  sheet.paragraph(COMPARISON_NATURE_NOTICE, L, R - L, 7.5, { color: MUTED });
  if (partial) { sheet.y -= 2; sheet.paragraph(PARTIAL_NOTICE, L, R - L, 8.5, { bold: true, color: RED }); }
  sheet.y -= 6;

  // Tony (19/12/2026, correzione 6): customer and supply, then the analysed bill, side by side; then the CTE applied.
  const half = (R - L - 12) / 2;
  const top = sheet.y;
  const left = box(sheet, L, top, half, "Cliente e fornitura", [
    ["Cliente", presentation.customerName || proposal.customer?.displayName || ""],
    ["Categoria", customerCategoryLabel(proposal.customer?.category)],
    ["Fornitura", presentation.supplyLabel],
    ["Consumi", presentation.consumptionLabel],
  ]);
  const right = box(sheet, L + half + 12, top, half, "Bolletta analizzata", [
    ["Fornitore", [presentation.billSupplier, presentation.billOfferName].filter(Boolean).join(" · ")],
    ["Numero", presentation.billNumber || "non letto"],
    ["Emessa il", presentation.billIssueDate ? italianDate(presentation.billIssueDate) : "non letta"],
    ["Periodo", presentation.periodLabel],
    ["Totale", presentation.billTotal === undefined || presentation.billTotal === null ? "—" : euro(presentation.billTotal)],
    // Tony (21/12/2026, "RICONCILIAZIONE BOLLETTA"): the compared components beside the invoice total.
    ...(typeof presentation.billComparableTotal === "number" ? [["Confrontato", `${euro(presentation.billComparableTotal)} (senza partite escluse)`] as const] : []),
  ]);
  sheet.y = top - Math.max(left, right) - 8;
  const cteValidity = presentation.cteValidFrom || presentation.cteValidTo ? `dal ${italianDate(presentation.cteValidFrom ?? null)} al ${italianDate(presentation.cteValidTo ?? null)}` : "non indicata";
  const cteHeight = box(sheet, L, sheet.y, R - L, "CTE utilizzata", [
    ["Fornitore", presentation.offerSupplier || proposal.selectedOffer.supplier],
    ["Nome CTE", presentation.offerName],
    ["Codice", [presentation.offerCode || proposal.selectedOffer.offerCode, proposal.cte?.version ? `versione ${proposal.cte.version}` : ""].filter(Boolean).join(" · ")],
    ["Validità CTE", cteValidity],
    ["Formula", cteFormula(proposal)],
    ["Condizioni", appliedConditions(proposal, presentation).join(" ")],
    ...(partial ? [] : [["Proposta", `valida fino al ${italianDate(presentation.validUntil)}`] as const]),
  ]);
  sheet.y -= cteHeight + 4;

  // Tony (19/12/2026, correzioni 4–5): the index the engine applied (PUN GME or PSV) with its source, never the bill's.
  const indexLines = appliedIndexLines(proposal, options.marketSources ?? {});
  sheet.section("Prezzo di mercato applicato e fonti");
  for (const line of indexLines.length ? indexLines : ["Nessun indice di mercato registrato nella proposta."]) sheet.paragraph(`- ${line}`, L + 4, R - L - 4, 8);
  sheet.y -= 4;

  // Savings: annual, monthly and on the simulated bill, in euro and percent.
  const annual = presentation.annualSaving;
  const annualPercent = annual !== null && presentation.annualCurrent ? annual / presentation.annualCurrent * 100 : null;
  const saving = presentation.savings;
  // Tony (3/12/2026, intervento 2): the box says the outcome (economic-outcome.ts): green only for a real saving, red for a
  // maggior costo, neutral for no difference or a comparison that is not determinable.
  const leading = economicOutcome(annual ?? saving);
  const positive = leading === "SAVING";
  const neutral = leading === "EQUAL" || leading === "UNDETERMINED";
  const savingsHeight = partial ? 0 : 74;
  sheet.need(savingsHeight + 10);
  const sTop = sheet.y;
  if (!partial) {
  sheet.rect(L, sTop - savingsHeight, R - L, savingsHeight, neutral ? PANEL : positive ? TEAL_SOFT : RED_SOFT);
  const tone = neutral ? MUTED : positive ? TEAL : RED;
  const third = (R - L) / 3;
  const cell = (index: number, title: string, value: string, sub: string) => {
    const x = L + third * index + 14;
    sheet.text(title.toUpperCase(), x, sTop - 18, 7.5, { bold: true, color: tone });
    sheet.text(value, x, sTop - 42, 19, { bold: true, color: tone });
    sheet.text(sub, x, sTop - 58, 7.5, { color: MUTED });
    if (index) sheet.line(L + third * index, sTop - savingsHeight + 10, L + third * index, sTop - 10, neutral ? "0.85 0.87 0.90" : positive ? "0.70 0.86 0.84" : "0.92 0.75 0.75");
  };
  if (presentation.sameOffer) {
    sheet.text("STESSA OFFERTA DELLA BOLLETTA", L + 14, sTop - 18, 7.5, { bold: true, color: tone });
    // Tony (16/11/2026): a same-CTE gap is a recalculation gap, never by itself a claim that the bill charges more than due.
    // Tony 22/12/2026 18:02Z (regola 5): the gap named by its cause, as on screen.
    sheet.text(`${presentation.sameOfferHeadline ? presentation.sameOfferHeadline.replace(/^Stessa CTE(?: della bolletta)? — /, "").replace(/^./, (letter) => letter.toUpperCase()).replace(/\s*\([^)]*%[^)]*\)/, "") : presentation.savingsPercent !== null && Math.abs(presentation.savingsPercent) <= SAME_CTE_TOLERANCE_PERCENT ? "Scostamento di ricalcolo da attribuire voce per voce" : "Scostamento da verificare voce per voce"}: ${euro(saving === null ? null : Math.abs(saving))}`, L + 14, sTop - 42, 12, { bold: true, color: tone });
    sheet.text("Verifica voce per voce nello scontrino qui sotto.", L + 14, sTop - 58, 7.5, { color: MUTED });
  } else {
    const title = (value: number | null, masculine: string, feminine: string) => { const outcome = economicOutcome(value); return outcome === "UNDETERMINED" ? OUTCOME_LABEL.UNDETERMINED : outcomeTitle(outcome, masculine, feminine); };
    const shown = (value: number | null) => { const amount = outcomeAmount(value); return amount === null ? value === null ? "—" : euro(0) : euro(amount); };
    const percent = (value: number | null, share: number | null, text: string) => share === null || outcomeAmount(value) === null ? null : `${PERCENT.format(Math.abs(share))}% ${text}`;
    // Tony (21/12/2026): the annual saving is only ever an estimate.
    cell(0, title(annual, "annuo stimato", "annua stimata"), shown(annual), percent(annual, annualPercent, "della spesa annua stimata") ?? (presentation.annualBasisLabel || "stima su 12 mesi"));
    // Tony (16/11/2026, "costi una tantum"): the monthly saving is the comparable recurring month, never the one-off spread
    // over 12 months; without the costs summary (older screens) it stays the annual average.
    const monthly = presentation.costs ? presentation.costs.monthly.saving : annual === null ? null : annual / 12;
    const monthlyEstimated = !presentation.costs || presentation.costs.monthly.basis === "ANNUAL_AVERAGE";
    cell(1, title(monthly, monthlyEstimated ? "mensile stimato" : "mensile", monthlyEstimated ? "mensile stimata" : "mensile"), shown(monthly), presentation.costs ? (presentation.costs.monthly.basis === "ANNUAL_AVERAGE" ? "stima: media mensile, senza una tantum" : "costo ricorrente del periodo") : "stima: media su 12 mesi");
    cell(2, title(saving, "sulla bolletta", "sulla bolletta"), shown(saving), percent(saving, presentation.savingsPercent, "della bolletta simulata") ?? "sulla bolletta simulata");
  }
  }
  sheet.y = sTop - savingsHeight - 4;
  if (!partial && presentation.annualBasisLabel && !presentation.sameOffer) { sheet.y -= 4; sheet.paragraph(presentation.annualBasisLabel, L, R - L, 7.5, { color: MUTED }); }
  // Tony (16/11/2026): the one-off initial cost, the recurring cost and the annual spend, the same lines as on screen.
  const costs = presentation.sameOffer || partial ? undefined : presentation.costs;
  if (costs) {
    const parts = [
      costs.oneOff ? `Costo iniziale una tantum ${euro(costs.oneOff.total)} (${euro(costs.oneOff.net)}${presentation.taxesIncluded ? ` + IVA ${euro(costs.oneOff.taxes)}` : ""}), dovuto una sola volta sulla prima bolletta: la bolletta simulata costa ${euro(costs.periodOffer)}, le successive ${euro(costs.periodOfferRecurring)} (${recurringText(costs.periodRecurringSaving)}).` : "",
      `Costo mensile ricorrente confrontabile: bolletta attuale ${euro(costs.monthly.current)}, nuova offerta ${euro(costs.monthly.offer)}.`,
      costs.annual ? `Spesa annua stimata (stima, non un importo verificato): attuale ${euro(costs.annual.current)}, nuova offerta ${euro(costs.annual.offer)}${costs.annual.oneOff ? ` (ricorrente ${euro(costs.annual.offerRecurring)} + una tantum ${euro(costs.annual.oneOff)} una sola volta)` : ""}.` : "",
    ].filter(Boolean);
    sheet.y -= 2; sheet.paragraph(parts.join(" "), L, R - L, 7.5, { color: MUTED });
  }

  // Tony (1/11, "queste le voci che dobbiamo avere visibili nell'offerta come una fattura reale, poi il dettaglio con il
  // paragone"): the new offer first as the ARERA "Scontrino dell'energia" (quantità × prezzo medio = importi).
  const scontrinoBlocks = [
    // Tony (19/12/2026, correzione 3): the voci of del. 315/2024, never titled as the seller's regulated «Scontrino dell'energia».
    ...(presentation.billScontrino?.length ? [{ title: `Ricostruzione della bolletta attuale: ${presentation.billSupplier || "fornitore attuale"}`, lines: presentation.billScontrino }] : []),
    ...(presentation.scontrino?.length && !partial ? [{ title: `Simulazione con la nuova offerta: ${presentation.offerName || presentation.offerSupplier}`, lines: presentation.scontrino }] : []),
  ];
  for (const block of scontrinoBlocks) {
    sheet.section(block.title);
    const at = { label: L + 6, price: L + 380, amount: R - 6 };
    sheet.need(22);
    sheet.rect(L, sheet.y - 18, R - L, 18, NAVY);
    sheet.text("Quantità", at.label, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1" });
    sheet.text("Prezzo medio", at.price, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1", align: "right" });
    sheet.text("Importi", at.amount, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1", align: "right" });
    sheet.y -= 18;
    for (const line of block.lines) {
      const height = line.kind === "total" ? 20 : 14;
      sheet.need(height);
      if (line.kind === "section" || line.kind === "total") sheet.rect(L, sheet.y - height, R - L, height, line.kind === "total" ? TEAL_SOFT : PANEL);
      const size = line.kind === "sub" ? 7.5 : 8.5;
      const bold = line.kind !== "sub" && line.kind !== "item";
      const baseline = sheet.y - height / 2 - 3;
      const full = line.kind === "main" ? `${line.quantity ?? ""}${line.quantity ? " x" : ""}` : line.label;
      // A note under the total (amount null) starts at the left edge; long printed labels (altre partite) are cut to the row.
      const note = line.kind === "sub" && line.amount === null;
      const max = note ? 110 : 70;
      const label = full.length > max ? `${full.slice(0, max - 3)}...` : full;
      const right = (line.kind === "main" || line.kind === "sub") && !note;
      sheet.text(label, right ? at.price - 70 : at.label, baseline, size, { bold, color: line.kind === "sub" ? MUTED : INK, align: right ? "right" : undefined });
      if (line.price) sheet.text(line.price, at.price, baseline, size, { bold, color: line.kind === "sub" ? MUTED : INK, align: "right" });
      if (line.amount !== null) sheet.text(line.kind === "total" ? `= ${euro(line.amount)}` : `${line.amount < 0 ? "-" : "+"} ${euro(Math.abs(line.amount))}`, at.amount, baseline, size, { bold, color: line.kind === "sub" ? MUTED : INK, align: "right" });
      sheet.y -= height;
    }
    sheet.y -= 8;
  }

  // Scontrino: every voice of the bill against the offer.
  sheet.section("Dettaglio e confronto con la bolletta attuale");
  const cols = { label: L + 6, current: L + 330, offer: L + 420, diff: R - 6 };
  const headerRow = () => {
    sheet.need(22);
    sheet.rect(L, sheet.y - 18, R - L, 18, NAVY);
    sheet.text("Voce", cols.label, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1" });
    sheet.text("Bolletta attuale", cols.current, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1", align: "right" });
    sheet.text("Nuova offerta", cols.offer, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1", align: "right" });
    sheet.text("Differenza", cols.diff, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1", align: "right" });
    sheet.y -= 18;
  };
  headerRow();
  // Tony (19/12/2026, anomalia BTA6): in the partial prospect a quota whose details include an undetermined component shows
  // no offer amount (it would be partial): only verified amounts are printed.
  const incomplete = new Set<number>();
  presentation.rows.forEach((row, index) => { if (row.detail) return; for (let next = index + 1; next < presentation.rows.length && presentation.rows[next].detail; next++) { const item = presentation.rows[next]; if (item.offer === null && item.note && /^non calcolato/i.test(item.note)) incomplete.add(index); } });
  presentation.rows.forEach((source, index) => {
    const row = partial && incomplete.has(index) ? { ...source, offer: null, difference: null, note: "importo dell'offerta non determinabile" } : source;
    const size = row.detail ? 7.5 : 8.5;
    const labelLines = wrap(row.label + (row.note ? ` (${row.note})` : ""), cols.current - cols.label - 70, size, !row.detail);
    const height = Math.max(15, labelLines.length * (size + 3) + 5);
    const pagesBefore = sheet.pages.length;
    sheet.need(height);
    if (sheet.pages.length !== pagesBefore) headerRow();
    if (!row.detail) sheet.rect(L, sheet.y - height, R - L, height, PANEL);
    labelLines.forEach((line, index) => sheet.text(line, cols.label + (row.detail ? 10 : 0), sheet.y - size - 3 - index * (size + 3), size, { bold: !row.detail, color: row.detail ? MUTED : INK }));
    const baseline = sheet.y - size - 3;
    sheet.text(euro(row.current), cols.current, baseline, size, { bold: !row.detail, align: "right" });
    sheet.text(euro(row.offer), cols.offer, baseline, size, { bold: !row.detail, align: "right" });
    const changed = row.difference !== null && Math.abs(row.difference) >= 0.005;
    sheet.text(signed(row.difference), cols.diff, baseline, size, { bold: !row.detail, align: "right", color: !changed ? MUTED : row.difference! < 0 ? TEAL : RED });
    sheet.y -= height;
    sheet.line(L, sheet.y, R, sheet.y);
  });
  sheet.need(24);
  sheet.rect(L, sheet.y - 22, R - L, 22, partial ? PANEL : TEAL_SOFT);
  const totalLabel = presentation.taxesIncluded ? "Totale (imposte comprese)" : "Totale imposte escluse";
  sheet.text(partial ? `${totalLabel}: offerta non totalizzabile` : totalLabel, cols.label, sheet.y - 15, 9.5, { bold: true });
  sheet.text(euro(presentation.currentTotal), cols.current, sheet.y - 15, 9.5, { bold: true, align: "right" });
  if (!partial) {
    sheet.text(euro(presentation.offerTotal), cols.offer, sheet.y - 15, 9.5, { bold: true, align: "right", color: TEAL });
    sheet.text(signed(saving === null ? null : -saving), cols.diff, sheet.y - 15, 9.5, { bold: true, align: "right", color: saving !== null && saving >= 0 ? TEAL : RED });
  } else { sheet.text("—", cols.offer, sheet.y - 15, 9.5, { bold: true, align: "right", color: MUTED }); sheet.text("—", cols.diff, sheet.y - 15, 9.5, { bold: true, align: "right", color: MUTED }); }
  sheet.y -= 26;
  // Tony (19/12/2026): the customer tells apart verified components (the table above), the components not determinable and
  // the bill items excluded from the comparison, each with its reason.
  if (options.gaps?.length) {
    sheet.section("Componenti non determinabili");
    for (const gap of options.gaps) sheet.paragraph(`- ${gap}`, L + 4, R - L - 4, 8);
  }
  // Tony (21/12/2026): amounts that depend on a regulatory point not yet verified are never presented as verified.
  const unverified = unverifiedRegulatoryLines(proposal);
  if (unverified.length) {
    sheet.section("Componenti normative non accertate");
    for (const line of unverified) sheet.paragraph(`- ${line}`, L + 4, R - L - 4, 8);
  }
  // Tony 22/12/2026 18:02Z (protocollo di affidabilità, regola 5): a printed total that does not reconcile is stated with the
  // gap in euro and its cause; nothing compensates it.
  if (presentation.billUnreconciled && typeof presentation.billTotal === "number" && typeof presentation.billComparableTotal === "number") {
    sheet.section("Totale della bolletta non riconciliato");
    sheet.paragraph(`Totale fattura ${euro(presentation.billTotal)}; componenti confrontate ${euro(presentation.billComparableTotal)}${presentation.excluded.map((item) => ` + ${item.label.replace(/^Altre partite\s*-\s*/i, "")} ${euro(item.amount)}`).join("")}. Differenza ${euro(presentation.billUnreconciled.gap)}: ${presentation.billUnreconciled.cause}.`, L + 4, R - L - 4, 8);
  }
  if (presentation.excluded.length) {
    sheet.section("Partite escluse dal confronto");
    for (const item of presentation.excluded) sheet.paragraph(`- ${item.label}: ${euro(item.amount)}${item.reason ? `, ${item.reason}` : ""}.`, L + 4, R - L - 4, 8);
    // Tony (21/12/2026): the invoice total reconciled from the document's items, the extraordinary items one by one.
    if (!presentation.billUnreconciled && typeof presentation.billComparableTotal === "number" && typeof presentation.billTotal === "number") sheet.paragraph(`Riconciliazione: componenti confrontabili ${euro(presentation.billComparableTotal)}${presentation.excluded.map((item) => ` + ${item.label.replace(/^Altre partite\s*-\s*/i, "")} ${euro(item.amount)}`).join("")} = totale fattura ${euro(presentation.billTotal)}.`, L + 4, R - L - 4, 8);
  }

  // Specchietto: the offer against the simulated bill.
  if (presentation.comparison.length) {
    sheet.section("Confronto tra l'offerta e la bolletta simulata");
    const c1 = L + 6; const c2 = L + 175; const c3 = L + 355; const w2 = c3 - c2 - 10; const w3 = R - c3 - 6;
    sheet.need(22);
    sheet.rect(L, sheet.y - 18, R - L, 18, NAVY);
    sheet.text("Caratteristica", c1, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1" });
    sheet.text("Bolletta attuale", c2, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1" });
    sheet.text("Offerta proposta", c3, sheet.y - 12.5, 7.5, { bold: true, color: "1 1 1" });
    sheet.y -= 18;
    for (const row of presentation.comparison) {
      const label = wrap(row.label, c2 - c1 - 10, 8, true); const bill = wrap(row.bill || "—", w2, 8); const offer = wrap(row.offer || "—", w3, 8, true);
      const height = Math.max(label.length, bill.length, offer.length) * 11 + 7;
      sheet.need(height);
      label.forEach((line, index) => sheet.text(line, c1, sheet.y - 11 - index * 11, 8, { bold: true }));
      bill.forEach((line, index) => sheet.text(line, c2, sheet.y - 11 - index * 11, 8, { color: MUTED }));
      offer.forEach((line, index) => sheet.text(line, c3, sheet.y - 11 - index * 11, 8, { bold: true, color: TEAL }));
      sheet.y -= height;
      sheet.line(L, sheet.y, R, sheet.y);
    }
  }

  // Tony (20/11/2026): an offer obtained through an authorized forcing states the conditions actually applied, in the
  // customer's words; nothing about who authorized it or the company's permissions.
  const conditions = specialConditionLines(specialConditionCodes);
  if (conditions.length) {
    sheet.section(SPECIAL_CONDITIONS_TITLE);
    sheet.paragraph("Offerta proposta in deroga ai seguenti requisiti di accesso della CTE:", L, R - L, 8.5, { bold: true });
    for (const line of conditions) sheet.paragraph(`- ${line}`, L + 8, R - L - 8, 8.5);
    sheet.paragraph(SPECIAL_CONDITIONS_FOOTNOTE, L, R - L, 7.5, { color: MUTED });
  }

  // Tony (19/12/2026, correzioni 2 e 6): hypotheses, calculation date and references; 315/2024 for the bill's voci.
  sheet.section("Ipotesi, data di calcolo e riferimenti");
  const indexed = indexLines.some((line) => /^(PUN|PSV)/.test(line));
  const fingerprint = typeof proposal.calculationFingerprint === "string" ? proposal.calculationFingerprint.slice(0, 12) : "";
  sheet.paragraph([
    `Calcolo del ${italianDate(presentation.calculationDate ?? null)}${fingerprint ? ` (impronta ${fingerprint})` : ""}, documento emesso il ${issued}.`,
    "Simulazione sugli stessi consumi e sullo stesso periodo della bolletta analizzata. Tariffa per l'uso della rete, oneri generali di sistema e accise non dipendono dal fornitore.",
    `Importi ${presentation.taxesIncluded ? "comprensivi di IVA e accise" : "al netto di IVA e imposte"}.`,
    indexed ? "Indici di mercato dall'archivio ufficiale del simulatore (non dalla bolletta); spesa e importi annui stimati con prezzi indicizzati sono indicativi." : "",
    partial ? "" : `L'offerta va sottoscritta entro il ${italianDate(presentation.validUntil)}.`,
    REGULATORY_REFERENCES,
  ].filter(Boolean).join(" "), L, R - L, 7.5, { color: MUTED });

  // Footer on every page.
  sheet.pages.forEach((page, index) => {
    page.commands.push(`q ${LINE} RG 0.5 w ${L} 40 m ${R} 40 l S Q`);
    page.commands.push(`BT /F1 7 Tf ${MUTED} rg 1 0 0 1 ${L} 31 Tm (${pdfText([companyName, documentLabel, issued].filter(Boolean).join(" · "))}) Tj ET`);
    page.commands.push(`BT /F1 6.5 Tf ${MUTED} rg 1 0 0 1 ${L} 23 Tm (${pdfText(COMPARISON_NATURE_FOOTER)}) Tj ET`);
    const label = `Pagina ${index + 1} di ${sheet.pages.length}`;
    page.commands.push(`BT /F1 7 Tf ${MUTED} rg 1 0 0 1 ${(R - textWidth(label, 7)).toFixed(2)} 31 Tm (${pdfText(label)}) Tj ET`);
    if (options.testAreaNotice) {
      page.commands.push(`BT /F2 9 Tf ${RED} rg 1 0 0 1 ${L} 11 Tm (${pdfText(options.testAreaNotice)}) Tj ET`);
      page.commands.push(`BT /F2 10 Tf ${RED} rg 1 0 0 1 ${(R - textWidth("AREA DI PROVA", 10, true)).toFixed(2)} ${H - 19} Tm (${pdfText("AREA DI PROVA")}) Tj ET`);
    }
  });
  return pdfBytes(sheet.pages, images);
}
