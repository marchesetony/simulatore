import type { ReactNode } from "react";
import type { BillReadRow, BillReadSection, BillReadSectionId } from "../lib/ui/bill-read-details";

// Tony (10/11/2026): "Dati letti" in four sections; each value says whether it was read, is not printed, must be checked or
// was calculated. Tony (10/11/2026, "ottimizzazione grafica"): compact grid, short labels, no "Letto" on every row: a value
// is the printed one unless it carries the asterisk of the legend (calculated by the simulator) or "da verificare"; the
// secondary values (not printed, zero, auxiliary such as the GME PUN) stay one click away under "Altri dettagli".
// Tony (11/11/2026, "pulizia finale"): the simulator's different classification is folded too, under its own heading.
// Tony (3/12/2026, "PASSO 2 — DATI LETTI"): every value read is shown at once, in its own section. The former "Altri dettagli"
// are no longer folded: they follow the main values in the same grid, with their notes (source, not printed, auxiliary) in view.
// Tony (3/12/2026, grafica «Dati letti»): four boxes named Fornitura, Consumi e potenza, Contratto attuale, Costi della bolletta;
// no general legend, no expandable panel: the simulator's own classification follows in the same grid, named as such.

/** The names of the four boxes on screen; the sections and their rows are unchanged (lib/ui/bill-read-details.ts). */
const BOX_TITLE: Readonly<Record<BillReadSectionId, string>> = { SUPPLY: "Fornitura", TECHNICAL: "Consumi e potenza", CONTRACT: "Contratto attuale", ECONOMICS: "Costi della bolletta" };

export interface CalculatedFact { readonly label: string; readonly value: ReactNode; readonly note: string; readonly section: BillReadSectionId; readonly secondary?: boolean; readonly noteShown?: boolean }

type Entry = { readonly key: string; readonly label: string; readonly value: ReactNode; readonly state: BillReadRow["state"]; readonly note?: string; readonly noteShown?: boolean };

function Item({ entry, detailed }: { readonly entry: Entry; readonly detailed: boolean }): ReactNode {
  const calculated = entry.state === "CALCULATED";
  const review = entry.state === "REVIEW";
  const note = entry.note && (detailed || entry.noteShown || review) ? entry.note : null;
  // Tony (3/12/2026, grafica «Dati letti»): no asterisk and no legend; a calculated value carries a discreet «calcolato» tag
  // beside its label (read by screen readers too), a value to check says «da verificare», and the note stays beside it.
  return <div className={`bill-read-row bill-read-${entry.state.toLowerCase()}`}>
    <dt>{entry.label}{calculated ? <span className="bill-read-tag" title="Calcolato dal simulatore, non stampato in fattura"> calcolato</span> : null}</dt>
    <dd title={entry.note && !note ? entry.note : undefined}>{entry.value}{review && !note ? <small className="bill-read-note">da verificare</small> : null}{note ? <small className="bill-read-note">{note}</small> : null}</dd>
  </div>;
}

function entriesOf(section: BillReadSection, calculated: readonly CalculatedFact[]): { readonly main: readonly Entry[]; readonly simulator: readonly Entry[]; readonly more: readonly Entry[] } {
  const rows = section.rows.map((row, index): Entry & { readonly secondary?: boolean; readonly group?: string } => ({ key: `r${index}-${row.label}`, ...row }));
  const facts = calculated.filter((fact) => fact.section === section.id).map((fact, index): Entry & { readonly secondary?: boolean } => ({ key: `c${index}-${fact.label}`, label: fact.label, value: fact.value, state: "CALCULATED", note: fact.note, secondary: fact.secondary, ...(fact.noteShown ? { noteShown: true } : {}) }));
  return {
    main: [...rows.filter((row) => !row.secondary && row.group !== "SIMULATOR"), ...facts.filter((fact) => !fact.secondary)],
    simulator: rows.filter((row) => row.group === "SIMULATOR" && !row.secondary),
    // Tony (14/11/2026): a simulator grouping folded with the technical details keeps its name, so it never reads as the bill's.
    more: [...rows.filter((row) => row.secondary).map((row) => row.group === "SIMULATOR" ? { ...row, label: `${row.label} · classificazione del simulatore` } : row), ...facts.filter((fact) => fact.secondary)],
  };
}

export function BillReadDetails({ sections, calculated = [] }: { readonly sections: readonly BillReadSection[]; readonly calculated?: readonly CalculatedFact[] }): ReactNode {
  if (!sections.length && !calculated.length) return null;
  const known = new Set(sections.map((section) => section.id));
  const orphan = calculated.filter((fact) => !known.has(fact.section));
  return <div className="bill-read-details">
    {sections.map((section) => {
      const { main, simulator, more } = entriesOf(section, calculated);
      const title = BOX_TITLE[section.id] ?? section.title;
      return <section key={section.id} className="bill-read-section" aria-label={title}>
        <h4>{title}</h4>
        <dl className="bill-read-grid">
          {main.map((entry) => <Item key={entry.key} entry={entry} detailed={false} />)}
          {more.map((entry) => <Item key={entry.key} entry={entry} detailed />)}
          {simulator.map((entry) => <Item key={entry.key} entry={{ ...entry, label: `${entry.label} · classificazione del simulatore`, noteShown: true }} detailed={false} />)}
        </dl>
      </section>;
    })}
    {orphan.length ? <section className="bill-read-section" aria-label="Valori del simulatore">
      <h4>Valori del simulatore</h4>
      <dl className="bill-read-grid">{orphan.map((fact, index) => <Item key={`o${index}`} entry={{ key: `o${index}`, label: fact.label, value: fact.value, state: "CALCULATED", note: fact.note }} detailed />)}</dl>
    </section> : null}
  </div>;
}
