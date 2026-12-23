import type { ComponentCoverage, CoverageIssue, CoverageReport } from "../official-monitor/coverage";
import type { Anomaly, OfficialDataOverview } from "../official-monitor/service-overview";

/**
 * Control Room semplificata (Tony 14/12/2026). Presentation only: these helpers regroup what the server already returned
 * (anomalies of the official data service and coverage of the archives) so that one real problem is shown once, with source,
 * period, problem and action. Nothing is recalculated, nothing is written, no value, source, validation or formula changes:
 * every original message stays available in the details of its group.
 */

export type IssueLevel = "URGENT" | "CHECK" | "INFO";
export const ISSUE_LEVEL_LABEL: Readonly<Record<IssueLevel, string>> = { URGENT: "Da risolvere", CHECK: "Da verificare", INFO: "Informativo" };
const LEVEL_ORDER: Readonly<Record<IssueLevel, number>> = { URGENT: 0, CHECK: 1, INFO: 2 };

export interface IssueGroup {
  readonly key: string;
  readonly source: string;
  readonly title: string;
  readonly problem: string;
  readonly action: string;
  readonly level: IssueLevel;
  readonly periods: readonly string[];
  /** The periods in short form (e.g. «gennaio–dicembre 2026»), as the server wrote them when available. */
  readonly periodLabel: string;
  readonly companies: readonly string[];
  /** The original messages behind the group, word for word, for the expandable details. */
  readonly details: readonly string[];
  readonly link: string | null;
}

/** Where the server texts still name the old menu (shared official-data code, not changed here): the new place in the menu. */
const MENU_PATHS: readonly (readonly [RegExp, string])[] = [
  [/Menu Stato sistema → Control Room Produttore → Archivi ufficiali/g, "Control Room → Dati ufficiali → Aggiornamenti da completare"],
  [/(Menu )?Stato sistema → Azione richiesta: tabelle ARERA → Carica tabella/g, "Control Room → Dati ufficiali → Tabelle ARERA da caricare"],
  [/(Menu )?Stato sistema → Aggiorna dati ufficiali/g, "Control Room → Dati ufficiali → Aggiorna i dati ufficiali"],
  [/Stato sistema/g, "Control Room → Dati ufficiali"],
];
export function currentMenuPath(text: string): string { return MENU_PATHS.reduce((value, [from, to]) => value.replace(from, to), text); }

const COVERAGE_TITLE: Readonly<Record<CoverageIssue["kind"], string>> = {
  MISSING: "Dato mancante",
  STALE: "Da aggiornare",
  UNVERIFIED: "Da verificare",
  DIVERGENT: "Copie aziendali diverse",
  OUTSIDE_WINDOW: "Fuori dalla finestra operativa",
};
const coverageLevel = (issue: CoverageIssue): IssueLevel => issue.kind === "OUTSIDE_WINDOW" || issue.severity === "INFO" ? "INFO" : issue.severity === "CRITICAL" ? "URGENT" : "CHECK";
const anomalyLevel = (anomaly: Anomaly): IssueLevel => anomaly.severity === "BLOCKING" ? "URGENT" : anomaly.severity === "WARNING" ? "CHECK" : "INFO";
const MONTHS = ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"];
export const periodName = (period: string): string => /^\d{4}-\d{2}$/.test(period) ? `${MONTHS[Number(period.slice(5)) - 1]} ${period.slice(0, 4)}` : period;

/** A value that stopped at its last period is not wrong: the sentence says what is still valid and what is missing. */
function staleProblem(component: ComponentCoverage | undefined, issue: CoverageIssue): string {
  const last = component?.lastAvailable ? periodName(component.lastAvailable) : null;
  return `${last ? `L'ultimo periodo disponibile è ${last}: quel valore resta valido per il suo periodo. ` : ""}Manca il periodo successivo (${issue.periodLabel}).`;
}

type Draft = { key: string; source: string; title: string; problem: string; action: string; level: IssueLevel; periods: string[]; labels: string[]; companies: string[]; details: string[]; link: string | null; component?: { readonly name: string; readonly kind: CoverageIssue["kind"] } };
function merge(groups: Map<string, Draft>, next: Draft): void {
  const current = groups.get(next.key);
  if (!current) { groups.set(next.key, next); return; }
  for (const period of next.periods) if (!current.periods.includes(period)) current.periods.push(period);
  for (const label of next.labels) if (!current.labels.includes(label)) current.labels.push(label);
  for (const company of next.companies) if (!current.companies.includes(company)) current.companies.push(company);
  for (const detail of next.details) if (!current.details.includes(detail)) current.details.push(detail);
  if (LEVEL_ORDER[next.level] < LEVEL_ORDER[current.level]) current.level = next.level;
}

const MONTH_TENANT = /^(missing|unofficial|derived-monthly)-(\d{4}-\d{2})-(tenant_[a-z0-9_-]+)$/;
const DIVERGENT = /^divergent-(\d{4}-\d{2})-(tenant_[a-z0-9_-]+)-(f1|f2|f3|monthly)$/;
const MONTH_CODE = /^(gme|punop)-(\d{4}-\d{2})-([A-Z0-9_]+)$/;
const REPLACEMENT = /^replacement-(partial|blocked)-(\d{4}-\d{2})$/;
const SERVICE_STATE = /^(never|late|failed)-(GME|ARERA|TERNA)$/;

/**
 * One group per real problem. Coverage issues are grouped by component and kind (periods and company copies merged); service
 * anomalies by kind (months and companies merged). The PUN missing for a month is already a coverage issue of «PUN Index
 * mensile», so the service's per-company copy of it is not repeated for the months the coverage already reports; the Control Room alerts are
 * the «Aggiornamenti da completare», shown there with their own action, not here a second time.
 */
export function groupOfficialIssues(overview: OfficialDataOverview | null, coverage: CoverageReport | null): readonly IssueGroup[] {
  const groups = new Map<string, Draft>();
  const components = new Map((coverage?.archives ?? []).flatMap((archive) => archive.components.map((component) => [component.key, component] as const)));
  for (const issue of coverage?.alerts ?? []) {
    const component = components.get(issue.component);
    merge(groups, {
      key: `coverage|${issue.component}|${issue.kind}`, source: issue.archive, title: `${issue.componentName}: ${COVERAGE_TITLE[issue.kind].toLowerCase()}`,
      problem: issue.kind === "STALE" ? staleProblem(component, issue) : `${issue.detail.charAt(0).toUpperCase()}${issue.detail.slice(1)}.`,
      action: currentMenuPath(issue.action), level: coverageLevel(issue), periods: [...issue.periods].map(periodName), labels: [issue.periodLabel], companies: [...issue.copies],
      details: [`${issue.componentName} · ${issue.kindLabel} · ${issue.periodLabel} · ${issue.copies.join(", ")}: ${issue.detail}`], link: issue.officialLink,
      component: { name: issue.componentName, kind: issue.kind },
    });
  }
  // Same cause for several items of one archive (same kind, periods, archives and action, e.g. every ARERA tariff missing for
  // the same months): one card that names the items, instead of one card per item.
  const buckets = new Map<string, Draft[]>();
  for (const draft of groups.values()) if (draft.component) { const key = [draft.source, draft.component.kind, draft.level, draft.periods.join(","), draft.companies.join(","), draft.action].join("|"); buckets.set(key, [...(buckets.get(key) ?? []), draft]); }
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const first = bucket[0]; const kind = first.component!.kind;
    for (const draft of bucket) groups.delete(draft.key);
    const names = bucket.map((draft) => draft.component!.name);
    groups.set(`coverage|${first.source}|${kind}|${first.periods.join(",")}|${first.companies.join(",")}`, {
      ...first, key: `coverage|${first.source}|${kind}|${first.periods.join(",")}|${first.companies.join(",")}`,
      title: `${first.source}: ${COVERAGE_TITLE[kind].toLowerCase()} per ${bucket.length} voci`,
      problem: `${kind === "STALE" ? "Valori presenti fino al loro ultimo periodo, che resta valido; manca il periodo successivo" : kind === "MISSING" ? "Nessun valore utilizzabile" : kind === "UNVERIFIED" ? "Valori presenti ma non utilizzabili" : kind === "DIVERGENT" ? "Le copie aziendali non coincidono" : "Valori fuori dalla finestra operativa"} per: ${names.join(", ")}.`,
      details: bucket.flatMap((draft) => draft.details), component: undefined,
    });
  }
  const punCovered = new Set((coverage?.alerts ?? []).filter((issue) => issue.component === "GME:PUN" && issue.kind !== "OUTSIDE_WINDOW").flatMap((issue) => issue.periods));
  const labels = new Map((overview?.gme ?? []).flatMap((month) => month.used.map((item) => [item.tenantId, item.label] as const)));
  const label = (tenantId: string) => labels.get(tenantId) ?? tenantId;
  for (const anomaly of overview?.anomalies ?? []) {
    if (anomaly.id.startsWith("alert-")) continue;
    const level = anomalyLevel(anomaly);
    const detail = `${anomaly.period ? `${anomaly.period} · ` : ""}${anomaly.message}`;
    const base = { source: anomaly.source, level, details: [detail], link: null, labels: [] as string[] };
    let match = MONTH_TENANT.exec(anomaly.id);
    if (match) {
      const [, kind, month, tenantId] = match;
      if (kind === "missing" && punCovered.has(month)) continue;
      merge(groups, {
        ...base, key: `service|pun-${kind}`, periods: [periodName(month)], companies: [label(tenantId)],
        title: kind === "missing" ? "PUN non approvato per il mese" : kind === "unofficial" ? "PUN in uso senza documento GME come fonte" : "PUN mensile in uso ricavato dalle fasce",
        problem: kind === "missing" ? "Nessuna versione approvata del PUN: le simulazioni con bollette di questi mesi non possono essere calcolate." : kind === "unofficial" ? "La versione in uso non indica un documento GME ufficiale come fonte." : "Il valore mensile in uso è calcolato dalle fasce o dai 15 minuti: nessun documento GME lo stampa.",
        action: kind === "missing" ? "Verifica la pubblicazione GME del mese e completa l'aggiornamento. Il PUN si legge solo dai documenti GME, mai a mano." : "Serve la sostituzione con la versione documentata dal GME, da autorizzare. Il valore in uso non viene cambiato automaticamente.",
      });
      continue;
    }
    match = DIVERGENT.exec(anomaly.id);
    if (match) {
      merge(groups, { ...base, key: "service|divergent", periods: [periodName(match[1])], companies: [label(match[2])], title: "Valore GME diverso da quello usato dalle simulazioni", problem: "Il valore letto dal documento GME non coincide, a due decimali, con quello approvato in archivio.", action: "Confronta i valori nei dettagli del PUN mese per mese. Nessuna correzione automatica." });
      continue;
    }
    match = MONTH_CODE.exec(anomaly.id);
    if (match) {
      merge(groups, { ...base, key: `service|${match[1]}|${match[3]}`, periods: [periodName(match[2])], companies: [], title: match[1] === "punop" ? "Parametro 300/05 non letto" : "Documento GME non letto", problem: anomaly.message, action: "Controlla il documento GME indicato nei dettagli e avvia di nuovo la lettura GME." });
      continue;
    }
    match = REPLACEMENT.exec(anomaly.id);
    if (match) {
      merge(groups, { ...base, key: `service|replacement-${match[1]}`, periods: [periodName(match[2])], companies: [], title: match[1] === "partial" ? "Sostituzione del PUN mensile incompleta" : "Sostituzione del PUN mensile non possibile", problem: anomaly.message, action: "Controlla i dettagli del mese: nessuna versione viene scritta senza documenti validati." });
      continue;
    }
    match = SERVICE_STATE.exec(anomaly.id);
    if (match || anomaly.origin === "Ultima esecuzione del servizio" || anomaly.origin === "Stato del servizio") {
      const state = match?.[1];
      merge(groups, {
        ...base, key: `service|run|${anomaly.source}`, periods: anomaly.period ? [anomaly.period] : [], companies: [],
        title: `Lettura automatica ${anomaly.source}: ${state === "never" ? "mai eseguita" : state === "late" ? "in ritardo" : state === "failed" ? "non riuscita" : "con anomalie"}`,
        problem: anomaly.message, action: "Controlla l'ultima esecuzione nei dettagli tecnici e, se serve, avvia di nuovo la lettura della fonte.",
      });
      continue;
    }
    merge(groups, { ...base, key: `service|${anomaly.source}|${anomaly.origin}|${anomaly.message}`, periods: anomaly.period ? [anomaly.period] : [], companies: [], title: anomaly.origin, problem: anomaly.message, action: "Controlla i dettagli tecnici della fonte." });
  }
  return [...groups.values()].map(({ labels, component, ...group }) => { void component; return { ...group, periodLabel: labels.length ? labels.join("; ") : group.periods.join(", ") }; }).sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || a.source.localeCompare(b.source) || a.title.localeCompare(b.title));
}

/** What the Riepilogo counts: groups to resolve and to verify (the informative ones are not «problems»). */
export function issueCounts(groups: readonly IssueGroup[]): Readonly<Record<IssueLevel, number>> {
  const counts: Record<IssueLevel, number> = { URGENT: 0, CHECK: 0, INFO: 0 };
  for (const group of groups) counts[group.level] += 1;
  return counts;
}

/** Shapes of the Archivi ufficiali model needed to know what is still to complete (same rules as the panel, server decides again). */
export interface PendingArchive { readonly source: string; readonly label: string; readonly alerts: readonly { readonly alertId: string; readonly code: string; readonly period: string; readonly status: string }[]; readonly history: readonly { readonly kind: string; readonly documentId: string | null }[] }
export interface PendingDocument { readonly documentId: string; readonly code: string; readonly period: string; readonly version: number; readonly status: string; readonly checks: readonly { readonly ok: boolean }[]; readonly provenance: { readonly level: string } }
export type PublishState = "PUBLISHABLE" | "PUBLISHED" | "SUPERSEDED" | "BLOCKED";

/** Which validated documents may still be published and which alerts are open, from what the server returned. */
export function pendingUpdates<D extends PendingDocument, A extends PendingArchive>(archives: readonly A[], documents: readonly D[]): { readonly stateOf: (doc: D) => PublishState; readonly publishable: ReadonlyMap<string, D>; readonly openAlerts: readonly { readonly archive: A; readonly alert: A["alerts"][number] }[] } {
  const publishedIds = new Set(archives.flatMap((item) => item.history.filter((entry) => entry.kind === "PUBLICATION" && entry.documentId).map((entry) => entry.documentId as string)));
  const publishedVersion = new Map<string, number>();
  for (const doc of documents) if (publishedIds.has(doc.documentId)) { const key = `${doc.code}|${doc.period}`; publishedVersion.set(key, Math.max(publishedVersion.get(key) ?? 0, doc.version)); }
  const stateOf = (doc: D): PublishState => {
    if (doc.status !== "VALIDATED" || !doc.checks.every((check) => check.ok) || doc.provenance.level === "DIFFERS_FROM_OFFICIAL_DOWNLOAD") return "BLOCKED";
    if (publishedIds.has(doc.documentId)) return "PUBLISHED";
    const published = publishedVersion.get(`${doc.code}|${doc.period}`);
    return published !== undefined && published >= doc.version ? "SUPERSEDED" : "PUBLISHABLE";
  };
  const publishable = new Map<string, D>();
  for (const doc of documents) {
    if (stateOf(doc) !== "PUBLISHABLE") continue;
    const key = `${doc.code}|${doc.period}`; const current = publishable.get(key);
    if (!current || doc.version > current.version) publishable.set(key, doc);
  }
  const openAlerts = archives.flatMap((archive) => archive.alerts.filter((alert) => alert.status !== "RESOLVED" && !publishable.has(`${alert.code}|${alert.period}`)).map((alert) => ({ archive, alert })));
  return { stateOf, publishable, openAlerts };
}
