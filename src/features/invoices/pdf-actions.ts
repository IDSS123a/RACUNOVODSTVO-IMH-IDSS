import { save } from '@tauri-apps/plugin-dialog';
import { z } from 'zod';
import boldFont from '@/assets/fonts/NotoSans-Bold-Latin.ttf?inline';
import regularFont from '@/assets/fonts/NotoSans-Regular-Latin.ttf?inline';
import idssLogo from '@/assets/logos/idss.png?inline';
import imhLogo from '@/assets/logos/imh.png?inline';
import { INVOICE_MAILBOX, MAIL_DRAFT_PDF_BYTES } from '@/constants';
import { formatKM, sum } from '@/features/billing/money';
import type { LegalEntityCode } from '@/features/price-lists/types';
import { getSettings, listInstitutions, type Institution } from '@/features/settings/repository';
import { formatDate } from '@/lib/format';
import { call, type Result } from '@/lib/tauri/invoke';
import { buildEml, chunkBySize, zipFiles } from './bundle';
import { letterheadOf } from '@/features/settings/letterheads';
import { renderInvoiceDocx } from './docx';
import { amountToPay, paymentReceiptFileName, renderDataSectionsPdf, renderPaymentReceiptPdf, type PaymentReceipt, invoiceFileName, remainderFigures, remainderNoticeFileName, renderInvoicePdf, renderRemainderNoticePdf, type InvoicePdfData, type PdfAssets } from './pdf';
import { getInvoice, listChildBalances, listInvoices, listPrepayments, type InvoiceDetail, type InvoiceSummary } from './repository';
import { getFamily } from '@/features/families/repository';
import { familyDataFileName, familyDataSections } from '@/features/families/family-data';
import { buildWorkbook } from '@/lib/export/xlsx';

/**
 * Application layer for invoice PDFs (DL-P007): render one invoice, export a period as .zip (BR-31),
 * and open an Outlook draft to the invoice mailbox with every PDF and the .zip (BR-28, DL-P006).
 * Assets are inlined at build time (no network, no CSP change).
 */

const LOGO: Readonly<Record<LegalEntityCode, string>> = { IMH: imhLogo, IDSS: idssLogo };

function dataUrlBytes(dataUrl: string): Uint8Array {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function assetsFor(entity: LegalEntityCode): PdfAssets {
  return { regularFont: dataUrlBytes(regularFont), boldFont: dataUrlBytes(boldFont), logoPng: dataUrlBytes(LOGO[entity]) };
}

function fail(error: string, code = 'VALIDATION'): Result<never> {
  return { success: false, error, code };
}

/** Letterheads and the operator name, loaded once per batch. */
interface PdfContext {
  readonly institutions: ReadonlyArray<Institution>;
  readonly operatorName: string;
}

async function loadContext(): Promise<Result<PdfContext>> {
  const [institutions, settings] = await Promise.all([listInstitutions(), getSettings()]);
  if (!institutions.success) return institutions;
  if (!settings.success) return settings;
  const operatorName = settings.data?.operator.fullName;
  if (!operatorName) return fail('unesite ime operatera u Postavkama (štampa se kao „Fakturisao/la“)');
  return { success: true, data: { institutions: institutions.data, operatorName } };
}

export interface InvoicePdf {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  readonly number: string;
  readonly summary: InvoiceSummary;
}

/** What both renderers need: the institution, the operator and, for a credit note, the invoice it cancels. */
async function documentData(detail: InvoiceDetail, context: PdfContext): Promise<Result<InvoicePdfData>> {
  const institution = context.institutions.find((i) => i.code === detail.invoice.entity);
  if (!institution) return fail(`podaci ustanove ${detail.invoice.entity} nisu uneseni`, 'NOT_FOUND');
  // A credit note names the invoice it cancels (storno S1/S5).
  let original: { number: string; issueDate: string } | null = null;
  if (detail.invoice.kind === 'CREDIT_NOTE' && detail.invoice.creditsInvoiceId) {
    const found = await getInvoice(detail.invoice.creditsInvoiceId);
    if (!found.success) return found;
    original = { number: found.data.invoice.number, issueDate: found.data.invoice.issueDate };
  }
  return { success: true, data: { detail, institution, operatorName: context.operatorName, original } };
}

async function render(detail: InvoiceDetail, context: PdfContext, format: 'pdf' | 'docx' = 'pdf'): Promise<Result<InvoicePdf>> {
  const data = await documentData(detail, context);
  if (!data.success) return data;
  try {
    const bytes = format === 'pdf' ? await renderInvoicePdf(data.data, assetsFor(detail.invoice.entity)) : renderInvoiceDocx(data.data, letterheadOf(detail.invoice.entity));
    const fileName = invoiceFileName(detail.invoice.number, detail.invoice.childName).replace(/\.pdf$/, `.${format}`);
    return { success: true, data: { bytes, fileName, number: detail.invoice.number, summary: detail.invoice } };
  } catch (error: unknown) {
    return fail(`${format.toUpperCase()} računa ${detail.invoice.number} nije napravljen: ${error instanceof Error ? error.message : String(error)}`, 'PDF');
  }
}

/** Render the PDF of one issued invoice. */
export async function buildInvoicePdf(invoiceId: string): Promise<Result<InvoicePdf>> {
  const [detail, context] = await Promise.all([getInvoice(invoiceId), loadContext()]);
  if (!detail.success) return detail;
  if (!context.success) return context;
  return render(detail.data, context.data);
}

/** Invoices issued in a period (by issue date), optionally for one entity. */
export interface PeriodFilter {
  readonly from: string;
  readonly to: string;
  readonly entity: LegalEntityCode | null;
  /** Guided flow: the invoices OF a billing month (`YYYY-MM`, by period) instead of those issued from–to. */
  readonly billingMonth?: string;
  /** Guided flow: only these kinds (e.g. the monthly ones, or OTHER for „ostalo fakturisanje“). */
  readonly kinds?: ReadonlyArray<string>;
}

export function periodLabel(filter: PeriodFilter): string {
  return `${filter.entity ?? 'IMH i IDSS'}, ${formatDate(filter.from)} – ${formatDate(filter.to)}`;
}

/** Invoices of the period, oldest number first. */
export async function invoicesInPeriod(filter: PeriodFilter): Promise<Result<InvoiceSummary[]>> {
  if (!filter.billingMonth && (!filter.from || !filter.to || filter.from > filter.to)) return fail('odaberite ispravan period (od – do)');
  const all = await listInvoices({ entity: filter.entity, month: filter.billingMonth ?? null });
  if (!all.success) return all;
  const rows = all.data
    .filter((i) => filter.billingMonth !== undefined || (i.issueDate >= filter.from && i.issueDate <= filter.to))
    .filter((i) => i.status === 'ISSUED' && (filter.kinds === undefined || filter.kinds.includes(i.kind)))
    .sort((a, b) => a.entity.localeCompare(b.entity) || a.issueDate.localeCompare(b.issueDate) || a.number.localeCompare(b.number));
  return { success: true, data: rows };
}

/** Render every invoice of the list (one failure stops the batch — nothing is half-exported). */
async function renderAll(
  invoices: ReadonlyArray<InvoiceSummary>,
  context: PdfContext,
  onProgress?: (done: number) => void,
  format: 'pdf' | 'docx' = 'pdf',
): Promise<Result<InvoicePdf[]>> {
  if (invoices.length === 0) return fail('u odabranom periodu nema računa');
  const pdfs: InvoicePdf[] = [];
  for (const invoice of invoices) {
    const detail = await getInvoice(invoice.id);
    if (!detail.success) return detail;
    const pdf = await render(detail.data, context, format);
    if (!pdf.success) return pdf;
    pdfs.push(pdf.data);
    onProgress?.(pdfs.length);
  }
  return { success: true, data: pdfs };
}

function zipName(filter: PeriodFilter, part?: { index: number; count: number }): string {
  const suffix = part && part.count > 1 ? `_dio-${part.index}-od-${part.count}` : '';
  return `Racuni_${filter.entity ?? 'IMH-IDSS'}_${filter.from}_${filter.to}${suffix}.zip`;
}

/**
 * Ask where to save, then write the document. Returns the saved path, or null when the operator cancelled.
 */
export async function saveDocument(bytes: Uint8Array, fileName: string, reference: string): Promise<Result<string | null>> {
  const extension = (/\.([a-z]+)$/.exec(fileName)?.[1] ?? 'pdf').toLowerCase();
  let path: string | null;
  try {
    path = await save({ defaultPath: fileName, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
  } catch (error: unknown) {
    return fail(`dijalog za spremanje nije otvoren: ${String(error)}`, 'DIALOG');
  }
  if (!path) return { success: true, data: null };
  const result = await call('save_document', z.null(), { path, bytes: Array.from(bytes), reference });
  return result.success ? { success: true, data: path } : result;
}

/** BR-31: all invoices of the period as one .zip of PDFs, saved where the operator chooses. */
export async function exportPeriodZip(filter: PeriodFilter, onProgress?: (done: number, total: number) => void): Promise<Result<string | null>> {
  const [invoices, context] = await Promise.all([invoicesInPeriod(filter), loadContext()]);
  if (!invoices.success) return invoices;
  if (!context.success) return context;
  const pdfs = await renderAll(invoices.data, context.data, (done) => onProgress?.(done, invoices.data.length));
  if (!pdfs.success) return pdfs;
  const zip = zipFiles(pdfs.data.map((p) => ({ name: p.fileName, bytes: p.bytes })));
  return saveDocument(zip, zipName(filter), `ZIP ${periodLabel(filter)} (${pdfs.data.length} računa)`);
}

/** DEFINICIJA M5: all invoices of the filter as Word documents in one .zip. */
export async function exportPeriodDocxZip(filter: PeriodFilter, onProgress?: (done: number, total: number) => void): Promise<Result<string | null>> {
  const [invoices, context] = await Promise.all([invoicesInPeriod(filter), loadContext()]);
  if (!invoices.success) return invoices;
  if (!context.success) return context;
  const docs = await renderAll(invoices.data, context.data, (done) => onProgress?.(done, invoices.data.length), 'docx');
  if (!docs.success) return docs;
  const zip = zipFiles(docs.data.map((d) => ({ name: d.fileName, bytes: d.bytes })));
  return saveDocument(zip, zipName(filter).replace(/\.zip$/, '_DOCX.zip'), `DOCX ${periodLabel(filter)} (${docs.data.length} računa)`);
}

function mailBody(pdfs: ReadonlyArray<InvoicePdf>, filter: PeriodFilter, zip: string, operatorName: string): string {
  // the same amount as UKUPNO ZA UPLATU on each PDF: after credit notes
  const rows = pdfs.map((p) => `${p.number} | ${p.summary.childName || '—'} | ${p.summary.buyerName} | ${formatKM(amountToPay(p.summary))}`);
  return [
    'Poštovani,',
    '',
    `u prilogu su računi (${periodLabel(filter)}): ${pdfs.length} računa, ukupno ${formatKM(sum(pdfs.map((p) => amountToPay(p.summary))))}.`,
    `Svaki račun je zaseban PDF za prosljeđivanje roditelju; isti računi su i u datoteci ${zip}.`,
    '',
    'Broj računa | Dijete | Kupac | Iznos',
    ...rows,
    '',
    'Srdačan pozdrav,',
    operatorName,
  ].join('\n');
}

/**
 * BR-28 / DL-P006: open Outlook draft(s) to the invoice mailbox with every PDF and one .zip attached.
 * Large periods are split into several drafts. Returns the number of drafts opened.
 */
export async function openMailDrafts(filter: PeriodFilter, onProgress?: (done: number, total: number) => void): Promise<Result<number>> {
  const [invoices, context] = await Promise.all([invoicesInPeriod(filter), loadContext()]);
  if (!invoices.success) return invoices;
  if (!context.success) return context;
  const pdfs = await renderAll(invoices.data, context.data, (done) => onProgress?.(done, invoices.data.length));
  if (!pdfs.success) return pdfs;

  const groups = chunkBySize(pdfs.data, (p) => p.bytes.length, MAIL_DRAFT_PDF_BYTES);
  for (const [index, group] of groups.entries()) {
    const part = { index: index + 1, count: groups.length };
    const zip = zipName(filter, part);
    const subject = `Računi ${periodLabel(filter)}${groups.length > 1 ? ` (dio ${part.index}/${part.count})` : ''}`;
    const eml = buildEml(
      {
        to: INVOICE_MAILBOX,
        subject,
        body: mailBody(group, filter, zip, context.data.operatorName),
        attachments: [...group.map((p) => ({ name: p.fileName, bytes: p.bytes })), { name: zip, bytes: zipFiles(group.map((p) => ({ name: p.fileName, bytes: p.bytes }))) }],
      },
      `----=_fakturisanje_${crypto.randomUUID()}`,
    );
    const opened = await call('open_mail_draft', z.null(), {
      fileName: zip.replace(/\.zip$/, '.eml'),
      content: eml,
      reference: `${subject} (${group.length} računa)`,
    });
    if (!opened.success) return opened;
  }
  return { success: true, data: groups.length };
}

/**
 * „Obavijest o neplaćenom ostatku“ of an invoice that is not fully paid (Director, 2026-11-22): the invoice stays as
 * issued; this separate notice states the payments and the remainder, with a slip for the remainder.
 * @param dueDate the day by which the remainder is to be paid
 */
export async function buildRemainderNotice(invoiceId: string, issueDate: string, dueDate: string): Promise<Result<{ bytes: Uint8Array; fileName: string; number: string }>> {
  const [detail, context] = await Promise.all([getInvoice(invoiceId), loadContext()]);
  if (!detail.success) return detail;
  if (!context.success) return context;
  if (remainderFigures(detail.data).remainder <= 0) return fail(`račun ${detail.data.invoice.number} nema neplaćen ostatak`);
  if (dueDate < issueDate) return fail('rok uplate ne može biti prije datuma obavijesti');
  const data = await documentData(detail.data, context.data);
  if (!data.success) return data;
  try {
    const bytes = await renderRemainderNoticePdf({ ...data.data, detail: detail.data }, { issueDate, dueDate }, assetsFor(detail.data.invoice.entity));
    return { success: true, data: { bytes, fileName: remainderNoticeFileName(detail.data.invoice.number, detail.data.invoice.childName), number: detail.data.invoice.number } };
  } catch (error: unknown) {
    return fail(`obavijest za račun ${detail.data.invoice.number} nije napravljena: ${error instanceof Error ? error.message : String(error)}`, 'PDF');
  }
}

/** „Potvrda o uplati“ (specs/family-advance Q5): a payment on an invoice or without one, with the child's saldo today. */
export async function buildPaymentReceipt(input: {
  readonly entity: LegalEntityCode;
  readonly familyId: string;
  readonly childId: string | null;
  readonly receipt: Omit<PaymentReceipt, 'saldo' | 'issuedOn'>;
}): Promise<Result<{ bytes: Uint8Array; fileName: string }>> {
  const [context, balances] = await Promise.all([loadContext(), listChildBalances(input.familyId)]);
  if (!context.success) return context;
  if (!balances.success) return balances;
  const institution = context.data.institutions.find((i) => i.code === input.entity);
  if (!institution) return fail(`podaci ustanove ${input.entity} nisu uneseni`, 'NOT_FOUND');
  const saldo = balances.data.find((b) => b.entity === input.entity && b.childId === input.childId)?.saldo ?? 0;
  const issuedOn = new Date().toISOString().slice(0, 10);
  try {
    const bytes = await renderPaymentReceiptPdf(institution, context.data.operatorName, { ...input.receipt, saldo, issuedOn }, assetsFor(input.entity));
    return { success: true, data: { bytes, fileName: paymentReceiptFileName(input.receipt.paidOn, input.receipt.childName) } };
  } catch (error: unknown) {
    return fail(`potvrda o uplati nije napravljena: ${error instanceof Error ? error.message : String(error)}`, 'PDF');
  }
}

/**
 * „Izvoz podataka porodice…“ (specs/gdpr G4; Director, 2026-11-28): everything the application knows about one family —
 * XLSX for the records, PDF on the chosen institution's letterhead for the parent. Saved where the operator chooses;
 * the export is written to the audit log with the family id only (BR-22).
 */
export async function exportFamilyData(familyId: string, format: 'xlsx' | 'pdf', entity: LegalEntityCode): Promise<Result<string | null>> {
  const [detail, all, prepayments, context] = await Promise.all([getFamily(familyId), listInvoices({ entity: null, month: null }), listPrepayments(familyId), loadContext()]);
  if (!detail.success) return detail;
  if (!all.success) return all;
  if (!prepayments.success) return prepayments;
  if (!context.success) return context;
  const invoices: InvoiceDetail[] = [];
  for (const summary of all.data.filter((i) => i.familyId === familyId)) {
    const one = await getInvoice(summary.id);
    if (!one.success) return one;
    invoices.push(one.data);
  }
  const sections = familyDataSections(detail.data, invoices, prepayments.data);
  const today = new Date().toISOString().slice(0, 10);
  const fileName = familyDataFileName(today, format);
  if (format === 'xlsx') return saveDocument(buildWorkbook(sections.map((s) => ({ name: s.title, rows: s.rows }))), fileName, `family-data:${familyId}`);
  const institution = context.data.institutions.find((i) => i.code === entity);
  if (!institution) return fail(`podaci ustanove ${entity} nisu uneseni`, 'NOT_FOUND');
  try {
    const bytes = await renderDataSectionsPdf(
      institution,
      `Podaci o porodici ${detail.data.family.displayName}`,
      `Svi podaci koje ${institution.shortName} vodi u aplikaciji za fakturisanje, na dan ${formatDate(today)}. Izradio/la: ${context.data.operatorName}.`,
      sections,
      assetsFor(entity),
    );
    return saveDocument(bytes, fileName, `family-data:${familyId}`);
  } catch (error: unknown) {
    return fail(`PDF podataka porodice nije napravljen: ${error instanceof Error ? error.message : String(error)}`, 'PDF');
  }
}
