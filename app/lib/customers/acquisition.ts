import type { CustomerBillFact } from "../ui/customer-registry";
import type { AcquisitionPlan, BillLinkRecord, CustomerRecord, SupplyRecord } from "./model";

/**
 * Tony (3/12/2026, "ACQUISIZIONE AUTOMATICA CLIENTI"): after a bill is read and validated (approved by the operator with «Cerca
 * le CTE utilizzabili») the customer is found or created and the POD and the bill are linked by themselves, only when the match
 * is certain. Anything uncertain (identifier not read or with a wrong check character, POD of another holder, same identifier
 * with another name, possible homonym, customer outside the user's perimeter) is left to the operator, so a bill is never
 * filed under the wrong customer. This file only decides; registry.ts writes, with audit, history and duplicate protection.
 */

const ODD: Readonly<Record<string, number>> = { "0": 1, "1": 0, "2": 5, "3": 7, "4": 9, "5": 13, "6": 15, "7": 17, "8": 19, "9": 21, A: 1, B: 0, C: 5, D: 7, E: 9, F: 13, G: 15, H: 17, I: 19, J: 21, K: 2, L: 4, M: 18, N: 20, O: 11, P: 3, Q: 6, R: 8, S: 12, T: 14, U: 16, V: 10, W: 22, X: 25, Y: 24, Z: 23 };

/** Codice fiscale of a person (16 characters) with its check character; omocodic codes are not accepted here. */
export function validPersonTaxCode(value: string): boolean {
  if (!/^[A-Z]{6}\d{2}[A-Z]\d{2}[A-Z]\d{3}[A-Z]$/.test(value)) return false;
  let sum = 0;
  for (let index = 0; index < 15; index += 1) {
    const char = value[index];
    sum += index % 2 === 0 ? ODD[char] : /\d/.test(char) ? Number(char) : char.charCodeAt(0) - 65;
  }
  return String.fromCharCode(65 + (sum % 26)) === value[15];
}

/** Partita IVA (or numeric codice fiscale of a company) with its check digit. */
export function validVatNumber(value: string): boolean {
  if (!/^\d{11}$/.test(value) || value === "00000000000") return false;
  let sum = 0;
  for (let index = 0; index < 10; index += 1) {
    const digit = Number(value[index]);
    if (index % 2 === 0) sum += digit;
    else { const doubled = digit * 2; sum += doubled > 9 ? doubled - 9 : doubled; }
  }
  return (10 - (sum % 10)) % 10 === Number(value[10]);
}

export function reliableTaxIdentifier(value: string | null): boolean { return Boolean(value && (validPersonTaxCode(value) || validVatNumber(value))); }

/** A name as a set of words, legal form and punctuation aside: «ROSSI MARIO» = «Mario Rossi», «Alfa S.r.l.» = «ALFA SRL». */
export function holderNameKey(value: string): string {
  return value.toLocaleLowerCase("it").normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/\b(s\.?r\.?l\.?s?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?|s\.?c\.?a\.?r\.?l\.?|soc\.?|societa|coop\.?)(?=\s|$|[^a-z])/g, " ")
    .replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean).sort().join(" ");
}

const POD = /^IT\d{3}E[0-9A-Z]{8,9}$/; const PDR = /^\d{14}$/;
const label = (vector: "EE" | "GAS") => vector === "GAS" ? "PDR" : "POD";
const ids = (customer: CustomerRecord) => [customer.taxCode, customer.vatNumber].filter((value): value is string => Boolean(value));

export interface AcquisitionInput {
  readonly fact: CustomerBillFact;
  readonly customers: readonly CustomerRecord[];
  readonly supplies: readonly SupplyRecord[];
  readonly links: readonly BillLinkRecord[];
  /** Every bill of the company as read: a POD read under two identifiers is a conflict to verify. */
  readonly facts: readonly CustomerBillFact[];
  readonly visibleCustomerIds: ReadonlySet<string>;
  readonly canEdit: (customer: CustomerRecord) => boolean;
}

/** What the automatic acquisition does with a bill. Pure: the same data always give the same plan. */
export function planAcquisition(input: AcquisitionInput): AcquisitionPlan {
  const { fact } = input;
  const review = (reason: AcquisitionPlan["reason"], message: string, extra: Partial<AcquisitionPlan> = {}): AcquisitionPlan => ({ outcome: "REVIEW", reason, message, customerId: null, supplyId: null, ...extra });
  const link = input.links.find((item) => item.billId === fact.billId);
  if (link) return { outcome: "LINKED", reason: "LINKED", message: "Bolletta collegata al cliente.", customerId: link.customerId, supplyId: link.supplyId };
  if (!fact.approved) return { outcome: "WAITING", reason: "NOT_VALIDATED", message: "Il cliente viene riconosciuto quando confermi i dati letti con «Cerca le CTE utilizzabili».", customerId: null, supplyId: null };
  if (!fact.customerName) return review("HOLDER_NOT_READ", "Intestatario non letto: collega o crea il cliente a mano.");
  if (!fact.vector || !fact.supplyReference || !(fact.vector === "EE" ? POD : PDR).test(fact.supplyReference)) return review("SUPPLY_NOT_READ", "POD/PDR non letto o non valido: collega o crea il cliente a mano.");
  const kind = label(fact.vector);
  if (!fact.taxIdentifier) return review("TAX_ID_NOT_READ", "Codice fiscale o partita IVA non letti: il cliente non viene creato né collegato in automatico.");
  if (!reliableTaxIdentifier(fact.taxIdentifier)) return review("TAX_ID_INVALID", `Codice fiscale o partita IVA letti (${fact.taxIdentifier}) non validi: possibile errore di lettura, verifica sulla bolletta.`);
  const readIds = new Set(input.facts.filter((item) => item.supplyReference === fact.supplyReference && item.taxIdentifier).map((item) => item.taxIdentifier!));
  if (readIds.size > 1) return review("POD_READ_WITH_DIFFERENT_IDS", `Il ${kind} ${fact.supplyReference} è letto in bollette con codici fiscali o partite IVA diversi: verifica se c'è stato un cambio di intestatario.`);

  const sameId = input.customers.filter((customer) => ids(customer).includes(fact.taxIdentifier!));
  if (sameId.length > 1) return review("MULTIPLE_MATCHES", "Più clienti registrati con lo stesso codice fiscale o partita IVA: verifica l'anagrafica.");
  const supply = input.supplies.find((item) => item.reference === fact.supplyReference);
  if (supply) {
    const current = supply.holders.find((holder) => holder.to === null);
    const holder = current ? input.customers.find((customer) => customer.customerId === current.customerId) : undefined;
    if (!holder || !ids(holder).includes(fact.taxIdentifier)) return review("POD_OTHER_HOLDER", `Il ${kind} ${fact.supplyReference} è registrato a un altro intestatario: possibile voltura o subentro, collega a mano o registra il cambio di intestatario.`, { supplyId: supply.supplyId });
    if (!input.visibleCustomerIds.has(holder.customerId)) return review("OUT_OF_PERIMETER", "Il cliente è già registrato ma non è nel tuo perimetro: serve un responsabile o l'amministratore.");
    return { outcome: "LINK", reason: "CUSTOMER_AND_SUPPLY_FOUND", message: `Cliente riconosciuto: ${holder.name}, ${kind} ${supply.reference}.`, customerId: holder.customerId, supplyId: supply.supplyId };
  }
  const readName = holderNameKey(fact.customerName);
  if (sameId.length === 1) {
    const customer = sameId[0];
    if (holderNameKey(customer.name) !== readName) return review("NAME_MISMATCH", `Stesso codice fiscale o partita IVA di ${customer.name}, ma il nome letto è «${fact.customerName}»: verifica prima di collegare.`, { customerId: customer.customerId });
    if (!input.visibleCustomerIds.has(customer.customerId)) return review("OUT_OF_PERIMETER", "Il cliente è già registrato ma non è nel tuo perimetro: serve un responsabile o l'amministratore.");
    if (!input.canEdit(customer)) return review("NOT_EDITABLE", `Il ${kind} va aggiunto alla scheda di ${customer.name}, che non puoi modificare: serve un responsabile o l'amministratore.`, { customerId: customer.customerId });
    return { outcome: "ADD_SUPPLY", reason: "CUSTOMER_FOUND", message: `Cliente riconosciuto: ${customer.name}; il ${kind} ${fact.supplyReference} viene aggiunto alla sua scheda.`, customerId: customer.customerId, supplyId: null };
  }
  const homonyms = input.customers.filter((customer) => holderNameKey(customer.name) === readName);
  if (homonyms.length) return review("POSSIBLE_HOMONYM", `Esiste già un cliente con lo stesso nome (${homonyms.map((customer) => customer.name).join(", ")}) ma con codice fiscale o partita IVA diverso o mancante: possibile omonimia, verifica a mano.`, { customerId: homonyms.length === 1 ? homonyms[0].customerId : null });
  return { outcome: "CREATE", reason: "NEW_CUSTOMER", message: `Nuovo cliente dai dati letti: ${fact.customerName}, ${kind} ${fact.supplyReference}.`, customerId: null, supplyId: null };
}
