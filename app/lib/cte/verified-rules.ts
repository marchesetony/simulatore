// Tony (22/12/2026 14:43Z, correzione del validatore CTE, punto 8): «Registra le regole generali già verificate affinché
// possano essere riutilizzate per CTE successive, mantenendo il controllo di versione, periodo, tipologia di cliente e
// tensione». Each rule below was checked on its official source or decided by Tony; the validator applies it to a CTE only
// when vector, customers, voltage and period all fall inside its scope, and records the rule id and version it used.
// No rule names an offer, a supplier or a constant of one CTE: BPower CTEs stay test cases, never models.

import type { VoltageLevel } from "../energy/types";
// @ts-expect-error Node's strip-only test runner requires the explicit extension.
import { TIS_TABLE_4_COLUMN_A_PERIODS } from "../calculation/network-losses.ts";

export type CteVerifiedRuleId = "LOSS_FACTOR_TIS_TABLE_4" | "LOSS_STATEMENT_PER_COMPONENT" | "SCHEDA_TOTAL_IS_SUMMARY" | "REGULATED_PASS_THROUGH_ARERA";

export interface CteVerifiedRule {
  readonly id: CteVerifiedRuleId;
  readonly version: number;
  readonly vector: readonly ("EE" | "GAS")[];
  readonly customerTypes: readonly ("RESIDENTIAL" | "NON_RESIDENTIAL")[];
  /** Empty: any voltage (or gas). */
  readonly voltageLevels: readonly VoltageLevel[];
  readonly validFrom: string;
  /** Inclusive; null: open. */
  readonly validTo: string | null;
  readonly source: string;
  readonly text: string;
  readonly verifiedOn: string;
}

const table4 = TIS_TABLE_4_COLUMN_A_PERIODS[TIS_TABLE_4_COLUMN_A_PERIODS.length - 1];
const lastDay = (exclusive: string) => new Date(Date.parse(`${exclusive}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

export const CTE_VERIFIED_RULES: readonly CteVerifiedRule[] = [
  {
    id: "LOSS_FACTOR_TIS_TABLE_4",
    version: 1,
    vector: ["EE"],
    customerTypes: ["RESIDENTIAL", "NON_RESIDENTIAL"],
    voltageLevels: ["LV", "MV", "HV", "EHV"],
    validFrom: TIS_TABLE_4_COLUMN_A_PERIODS[0].effectiveFrom,
    validTo: lastDay(table4.effectiveTo),
    source: table4.source,
    text: `Il fattore convenzionale delle perdite di rete dei punti di prelievo è il coefficiente della Tabella 4, colonna A, del TIS per livello di tensione (BT ${table4.percent.LV}%, MT ${String(table4.percent.MV).replace(".", ",")}%). Un simbolo (1+λ) che moltiplica l'indice vale come questo fattore solo se la CTE riconduce le perdite alla Tabella 4 del TIS o al fattore stabilito dall'Autorità e non definisce λ in altro modo.`,
    verifiedOn: "2026-11-15",
  },
  {
    id: "LOSS_STATEMENT_PER_COMPONENT",
    version: 1,
    vector: ["EE"],
    customerTypes: ["RESIDENTIAL", "NON_RESIDENTIAL"],
    voltageLevels: [],
    validFrom: "2023-01-01",
    validTo: null,
    source: "Regola Tony 15/11/2026, precisata il 21/12/2026",
    text: "«Al netto» o «al lordo delle perdite» riferito a un prezzo unitario dice se a quel prezzo si applica il fattore perdite; riferito a un valore d'esempio dell'indice non è una condizione economica; le perdite si applicano solo come scritto nella formula della CTE, mai presunte.",
    verifiedOn: "2026-12-21",
  },
  {
    id: "SCHEDA_TOTAL_IS_SUMMARY",
    version: 1,
    vector: ["EE", "GAS"],
    customerTypes: ["RESIDENTIAL", "NON_RESIDENTIAL"],
    voltageLevels: [],
    validFrom: "2023-01-01",
    validTo: null,
    source: "ARERA, Scheda sintetica / indicatori dell'offerta (Codice di condotta commerciale)",
    text: "Le righe «Totale», «Costo fisso anno» e «Costo per potenza impegnata» della Scheda sintetica riepilogano le componenti della CTE: confermano gli importi, non si sommano a quelli analitici.",
    verifiedOn: "2026-12-21",
  },
  {
    id: "REGULATED_PASS_THROUGH_ARERA",
    version: 1,
    vector: ["EE", "GAS"],
    customerTypes: ["RESIDENTIAL", "NON_RESIDENTIAL"],
    voltageLevels: [],
    validFrom: "2023-01-01",
    validTo: null,
    source: "ARERA: TIS art. 24 (dispacciamento), TIV comma 34.8 bis (mercato della capacità), oneri di sistema e trasporto",
    text: "I corrispettivi regolati che la CTE dichiara passanti si prendono dalle delibere ARERA del periodo, mai dalla CTE né dalla bolletta.",
    verifiedOn: "2026-11-05",
  },
];

export interface CteRuleScope {
  readonly vector: "EE" | "GAS";
  readonly customerTypes: readonly string[];
  readonly voltageLevels: readonly string[];
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
}

/** The rule when the CTE falls inside its scope (vector, at least one customer type and voltage, overlapping period); otherwise null. */
export function applicableVerifiedRule(id: CteVerifiedRuleId, scope: CteRuleScope): CteVerifiedRule | null {
  const rule = CTE_VERIFIED_RULES.find((candidate) => candidate.id === id);
  if (!rule || !rule.vector.includes(scope.vector)) return null;
  if (scope.customerTypes.length && !scope.customerTypes.some((type) => (rule.customerTypes as readonly string[]).includes(type))) return null;
  if (rule.voltageLevels.length && scope.vector === "EE") {
    if (!scope.voltageLevels.length || !scope.voltageLevels.every((level) => (rule.voltageLevels as readonly string[]).includes(level))) return null;
  }
  if (scope.periodStart && rule.validTo && scope.periodStart > rule.validTo) return null;
  if (scope.periodEnd && scope.periodEnd < rule.validFrom) return null;
  return rule;
}

export const verifiedRuleLabel = (rule: CteVerifiedRule): string => `${rule.id} v${rule.version}`;
