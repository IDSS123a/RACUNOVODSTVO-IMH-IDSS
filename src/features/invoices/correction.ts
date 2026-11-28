import { formatKM } from '@/features/billing/money';
import { formatDate } from '@/lib/format';
import { normalizeUnit } from '@/lib/validation/formats';
import { parsePrice, parseQuantity } from './manual';
import type { InvoiceDetail, InvoiceDraftPayload } from './repository';

/**
 * „Ispravi fakturu“ (specs/correct-invoice; Director, 2026-11-28, P1–P4). The form starts from a copy of the issued
 * invoice. A price-list line is kept exactly as issued or removed (P1); a line outside the price list is edited like
 * a manual line. The backend re-checks all of it in one transaction (src-tauri/src/corrections.rs).
 */

export interface CorrectionLineInput {
  /** Position of the line on the original invoice; null for a line added in the correction. */
  readonly position: number | null;
  /** A price-list line: kept unchanged or removed, never edited. */
  readonly priceList: boolean;
  readonly keep: boolean;
  readonly description: string;
  readonly quantity: string;
  readonly unitPrice: string;
  readonly unit: string;
  /** A price-list line computed again by „Preračunaj po cjenovniku“ (replaces the issued price-list lines). */
  readonly repriced?: InvoiceDraftPayload['lines'][number];
}

export interface CorrectionInput {
  readonly buyerName: string;
  readonly buyerAddress: string;
  readonly issueDate: string;
  readonly dueDate: string;
  readonly basis: string;
  readonly lines: ReadonlyArray<CorrectionLineInput>;
  readonly reason: string;
  readonly transferPayments: boolean;
  /** The price-list lines were computed again from the price list (P1); the backend then takes them as computed. */
  readonly repriced: boolean;
}

export interface CorrectionResult {
  readonly draft: InvoiceDraftPayload | null;
  readonly errors: ReadonlyArray<string>;
  /** What differs from the original invoice, for the review („Dalje — pregled“). */
  readonly changes: ReadonlyArray<string>;
}

const kmText = (fenings: number): string => (fenings / 100).toFixed(2).replace('.', ',');

/** A service outside the price list may be added to a monthly or a manual invoice (same rule as issuing). */
export function canAddLines(detail: InvoiceDetail): boolean {
  return ['OTHER', 'MONTHLY', 'INSTALMENT'].includes(detail.invoice.kind);
}

/** „Osnov“ is needed (and shown) for a manual invoice, an invoice that has one, or any kept line outside the price list. */
export function needsBasis(detail: InvoiceDetail, input: CorrectionInput): boolean {
  return detail.invoice.kind === 'OTHER' || detail.invoice.reason.trim() !== '' || input.lines.some((l) => l.keep && !l.priceList);
}

/** The form's starting values: a copy of the invoice, dated today (the due date keeps its distance from the issue date). */
export function correctionStart(detail: InvoiceDetail, today: string): CorrectionInput {
  const { invoice } = detail;
  const span = Math.max(0, (Date.parse(invoice.dueDate) - Date.parse(invoice.issueDate)) / 86_400_000);
  const issueDate = today < invoice.issueDate ? invoice.issueDate : today;
  const due = new Date(Date.parse(issueDate) + span * 86_400_000).toISOString().slice(0, 10);
  return {
    buyerName: invoice.buyerName,
    buyerAddress: invoice.buyerAddress,
    issueDate,
    dueDate: invoice.dueDate >= issueDate ? invoice.dueDate : due,
    basis: invoice.reason,
    lines: detail.lines.map((line, index) => ({
      position: index + 1,
      priceList: line.itemCode !== 'OTHER',
      keep: true,
      description: line.description,
      quantity: String(line.quantity),
      unitPrice: kmText(line.amount / line.quantity),
      unit: line.unit ?? '',
    })),
    reason: '',
    transferPayments: true,
    repriced: false,
  };
}

/** Replace the price-list rows by the repriced lines; rows outside the price list stay as they are. */
export function withRepricedLines(input: CorrectionInput, lines: InvoiceDraftPayload['lines']): CorrectionInput {
  const repriced: CorrectionLineInput[] = lines.map((line) => ({
    position: null,
    priceList: true,
    keep: true,
    description: line.description,
    quantity: String(line.quantity ?? 1),
    unitPrice: kmText(line.amount / (line.quantity ?? 1)),
    unit: line.unit ?? '',
    repriced: line,
  }));
  return { ...input, repriced: true, lines: [...repriced, ...input.lines.filter((l) => !l.priceList)] };
}

/** Validate the form and build the corrected invoice; `newId` is the id of the corrected invoice. */
export function buildCorrection(detail: InvoiceDetail, input: CorrectionInput, newId: string): CorrectionResult {
  const { invoice } = detail;
  const errors: string[] = [];
  const changes: string[] = [];
  const buyerName = input.buyerName.trim();
  const buyerAddress = input.buyerAddress.trim();
  if (!input.reason.trim()) errors.push('Upišite razlog ispravke (npr. „pogrešna adresa kupca“).');
  if (!buyerName) errors.push('Kupac na računu ne može biti prazan.');
  if (!buyerAddress) errors.push('Adresa kupca ne može biti prazna.');
  if (input.issueDate < invoice.issueDate) errors.push(`Datum ispravljene fakture ne može biti prije ${formatDate(invoice.issueDate)} (datum stare fakture).`);
  if (input.dueDate < input.issueDate) errors.push('Rok plaćanja ne može biti prije datuma izdavanja.');
  // every invoice with a service outside the price list carries its basis — the backend's rule (C-13, 2026-11-28:
  // a line added to a monthly IDSS invoice was refused while the field was not even shown)
  if (needsBasis(detail, input) && !input.basis.trim()) errors.push('Upišite osnov za uslugu van cjenovnika (odluka, ugovor, obavijest …).');

  // an added service on a monthly invoice belongs to the child's enrolment, like on every monthly invoice
  const enrolmentLine = detail.lines.find((l) => l.itemCode !== 'OTHER' && l.enrolmentId !== '');
  const lines: InvoiceDraftPayload['lines'] = [];
  input.lines.forEach((row, index) => {
    const original = row.position === null ? null : detail.lines[row.position - 1] ?? null;
    const label = `Red ${index + 1}`;
    if (!row.keep) {
      if (original) changes.push(`Uklonjena stavka „${original.description}“ (${formatKM(original.amount)}).`);
      return;
    }
    if (row.priceList && row.repriced) {
      lines.push(row.repriced);
      return;
    }
    if (row.priceList && original) {
      lines.push({ ...original, itemCode: original.itemCode as InvoiceDraftPayload['lines'][number]['itemCode'], unit: original.unit });
      return;
    }
    const description = row.description.trim();
    const quantity = parseQuantity(row.quantity);
    const unitPrice = parsePrice(row.unitPrice);
    const unit = row.unit.trim() === '' ? null : normalizeUnit(row.unit);
    if (!description) errors.push(`${label}: upišite naziv usluge.`);
    if (quantity === null) errors.push(`${label}: količina je cijeli broj od 1 do 999.`);
    if (unitPrice === null || unitPrice === 0) errors.push(`${label}: upišite cijenu veću od nule (npr. 150,00).`);
    if (unit === null) errors.push(`${label}: upišite jedinicu mjere (npr. kom, srv, sedm.).`);
    if (!description || quantity === null || unitPrice === null || unitPrice === 0 || unit === null) return;
    const amount = quantity * unitPrice;
    const onEnrolment = invoice.kind !== 'OTHER' && enrolmentLine;
    lines.push({
      itemCode: 'OTHER',
      description,
      childId: invoice.childId,
      enrolmentId: original ? original.enrolmentId : onEnrolment ? enrolmentLine.enrolmentId : '',
      program: original ? original.program : onEnrolment ? enrolmentLine.program : '',
      listAmount: amount,
      boardDecisionId: null,
      amount,
      quantity,
      unit,
    });
    if (!original) changes.push(`Nova stavka „${description}“ (${formatKM(amount)}).`);
    else if (original.description !== description || original.amount !== amount || original.quantity !== quantity || (original.unit ?? '') !== unit) {
      changes.push(`Stavka „${original.description}“ (${formatKM(original.amount)}) → „${description}“ (${formatKM(amount)}).`);
    }
  });
  if (lines.length === 0) errors.push('Ispravljena faktura mora imati barem jednu stavku. Za poništenje bez nove fakture koristite „Knjižno odobrenje (storno)…“.');

  if (buyerName !== invoice.buyerName) changes.push(`Kupac: „${invoice.buyerName}“ → „${buyerName}“.`);
  if (buyerAddress !== invoice.buyerAddress) changes.push(`Adresa: „${invoice.buyerAddress || 'bez adrese'}“ → „${buyerAddress}“.`);
  if (input.dueDate !== invoice.dueDate) changes.push(`Rok plaćanja: ${formatDate(invoice.dueDate)} → ${formatDate(input.dueDate)}`);
  if (input.basis.trim() !== invoice.reason) changes.push(`Osnov: „${invoice.reason || '—'}“ → „${input.basis.trim() || '—'}“.`);

  if (input.repriced) {
    const before = detail.lines.filter((l) => l.itemCode !== 'OTHER').reduce((sum, l) => sum + l.amount, 0);
    const after = lines.filter((l) => l.itemCode !== 'OTHER').reduce((sum, l) => sum + l.amount, 0);
    changes.push(`Stavke po cjenovniku preračunate: ${formatKM(before)} → ${formatKM(after)}.`);
  }
  const total = lines.reduce((sum, l) => sum + l.amount, 0);
  if (total !== invoice.total) changes.push(`Ukupno: ${formatKM(invoice.total)} → ${formatKM(total)}.`);
  if (errors.length > 0) return { draft: null, errors, changes };
  if (changes.length === 0) {
    return { draft: null, errors: ['Ništa nije izmijenjeno — ispravljena faktura bila bi ista kao stara.'], changes };
  }
  return {
    draft: {
      id: newId,
      entity: invoice.entity,
      kind: invoice.kind,
      familyId: invoice.familyId,
      childId: invoice.childId,
      childName: invoice.childName || buyerName,
      buyerName,
      buyerAddress,
      issueDate: input.issueDate,
      dueDate: input.dueDate,
      periodFrom: invoice.periodFrom,
      periodTo: invoice.periodTo,
      lines,
      total,
      planItems: [],
      reason: input.basis.trim(),
    },
    errors: [],
    changes,
  };
}

/** P2: the note on the PDF and DOCX of a corrected invoice; null for every other invoice (one text, M-7). */
export function replacementNote(invoice: { correctsNumber?: string | null | undefined; correctsCreditNumber?: string | null | undefined }): string | null {
  if (!invoice.correctsNumber) return null;
  const credit = invoice.correctsCreditNumber ? ` (knjižno odobrenje ${invoice.correctsCreditNumber})` : '';
  return `Ova faktura zamjenjuje fakturu ${invoice.correctsNumber}${credit}.`;
}
