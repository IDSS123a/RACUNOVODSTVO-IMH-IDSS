import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2Icon, FileTextIcon } from 'lucide-react';
import { toast } from 'sonner';
import { ErrorBlock, LoadingBlock } from '@/components/feedback';
import { FormDialog } from '@/components/form-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatKM, kmToFenings, MAX_AMOUNT, MoneyError } from '@/features/billing/money';
import { Field } from '@/features/settings/components/OperatorForm';
import { formatDate } from '@/lib/format';
import { useAsyncResult } from '@/lib/use-async-result';
import { z } from 'zod';
import { FORMAT, fullNameField, isRealDate } from '@/lib/validation/formats';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { BALANCE_LABEL, invoiceBalance, paymentWarnings, saldoText } from '../credit-notes';
import { getInvoice, recordPayment, reversePayment, type InvoiceDetail, type Payment } from '../repository';
import { InvoicePrepaymentUses, ReceiptButton } from './PrepaymentActions';
import { PrepaymentOffer } from './PrepaymentOffer';
import { PayerRelationInput } from './PayerRelationInput';
import { CreditNotePanel } from './CreditNotePanel';
import { CorrectInvoicePanel } from './CorrectInvoicePanel';
import { TemplateText } from './TemplateText';
import { PARENT_RELATION, PAYMENT_PURPOSE_TEMPLATES, PAYMENT_REFERENCE_TEMPLATES, REVERSAL_REASON_TEMPLATES, relationForPayer } from '../text-templates';
import { MONTH_NAME } from '../types';

const PaymentFormSchema = z.object({
  paidOn: z.string().refine((d) => isRealDate(d) && d <= new Date().toISOString().slice(0, 10), 'unesite stvarni datum uplate (ne u budućnosti)'),
  amountKm: z.string().refine((value) => {
    try {
      const amount = kmToFenings(value);
      return amount > 0 && amount <= MAX_AMOUNT;
    } catch (error: unknown) {
      if (error instanceof MoneyError) return false;
      throw error;
    }
  }, `unesite iznos od 0,01 do ${formatKM(MAX_AMOUNT)}, npr. 710,00`),
  payerName: fullNameField(),
  // who paid, as relation to the child: a parent, a grandparent, an aunt … (specs/family-advance §1, BR-24)
  payerRelation: z.string().trim().min(1, 'izaberite ili upišite odnos uplatioca prema djetetu'),
  // both come from a template (identical syntax); empty = a template field is still missing
  reference: z.string().trim().min(1, 'popunite šablon reference'),
  note: z.string().trim().min(1, 'popunite šablon svrhe uplate'),
});
type PaymentForm = z.infer<typeof PaymentFormSchema>;

/**
 * Invoice detail: lines, credit notes, payments, effective balance, "record payment" (any family member may pay),
 * and the storno actions — credit note, payment reversal, credit move / refund (specs/storno-credit-notes).
 */
export function InvoiceDetailDialog({
  invoiceId,
  onClose,
  onChanged,
  onShowPdf,
  readOnly = false,
}: {
  invoiceId: string | null;
  onClose: () => void;
  onChanged: () => void;
  onShowPdf: (invoiceId: string) => void;
  /** Reporting (DEFINICIJA §4, task 3): look only — no payment, no credit note, no reversal. */
  readOnly?: boolean;
}): React.JSX.Element {
  return (
    <FormDialog open={invoiceId !== null} onOpenChange={(open) => !open && onClose()} title={readOnly ? 'Račun (pregled)' : 'Račun'} wide>
      {invoiceId && <InvoiceBody invoiceId={invoiceId} onChanged={onChanged} onShowPdf={onShowPdf} readOnly={readOnly} />}
    </FormDialog>
  );
}

function InvoiceBody({ invoiceId, onChanged, onShowPdf, readOnly }: { invoiceId: string; onChanged: () => void; onShowPdf: (invoiceId: string) => void; readOnly: boolean }): React.JSX.Element {
  const load = useCallback(() => getInvoice(invoiceId), [invoiceId]);
  const detail = useAsyncResult(load);
  // what was just saved, said on the invoice itself: it survives the re-mount below (Director, 2026-11-28: „Mislio sam
  // da ne prihvata promjene pa sam par puta unio 300 KM“ — the form came back empty and only a small toast said it)
  const [saved, setSaved] = useState<string | null>(null);
  if (detail.state.status === 'loading') return <LoadingBlock />;
  if (detail.state.status === 'error') return <ErrorBlock message={detail.state.error} onRetry={detail.reload} />;
  const data = detail.state.data;
  // key: re-mount after every change so defaults (open amount, panels) reflect the new balance
  return (
    <InvoiceContent
      key={`${data.payments.length}|${data.payments.filter((p) => p.reversedOn).length}|${data.creditNotes.length}|${data.invoice.paid}`}
      detail={data}
      saved={saved}
      readOnly={readOnly}
      onShowPdf={() => onShowPdf(invoiceId)}
      onOpenPdf={onShowPdf}
      onPaid={(message) => {
        setSaved(message ?? null);
        detail.reload();
        onChanged();
      }}
    />
  );
}

/** Day `days` after an ISO date. */
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * „Obavijest o neplaćenom ostatku“ (Director, 2026-11-22): a separate PDF on the letterhead with the payments, the
 * remainder and a payment slip for it; the issued invoice is not changed.
 */
function RemainderNoticePanel({ invoiceId, open, paid, onClose }: { invoiceId: string; open: number; paid: number; onClose: () => void }): React.JSX.Element {
  const today = new Date().toISOString().slice(0, 10);
  const [dueDate, setDueDate] = useState(addDays(today, 8));
  const [busy, setBusy] = useState(false);
  async function save(): Promise<void> {
    setBusy(true);
    try {
      const actions = await import('../pdf-actions');
      const notice = await actions.buildRemainderNotice(invoiceId, today, dueDate);
      if (!notice.success) return void toast.error(notice.error);
      const saved = await actions.saveDocument(notice.data.bytes, notice.data.fileName, `Obavijest o neplaćenom ostatku ${notice.data.number}`);
      if (!saved.success) toast.error(saved.error);
      else if (saved.data) {
        toast.success(`Sačuvano: ${saved.data}`);
        onClose();
      }
      else toast.info('Spremanje otkazano — dokument nije sačuvan.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-3 rounded-md border p-3">
      <p className="text-sm">
        {paid > 0 ? (
          <>
            Uplaćeno <strong className="tabular-nums">{formatKM(paid)}</strong>, neplaćen ostatak <strong className="tabular-nums">{formatKM(open)}</strong>.
          </>
        ) : (
          <>
            Neplaćeno <strong className="tabular-nums">{formatKM(open)}</strong>.
          </>
        )}{' '}
        Račun ostaje kakav je izdat; roditelj dobija posebnu obavijest na memorandumu, s uplatnicom na {formatKM(open)}.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <label htmlFor="notice-due" className="text-sm font-medium">Rok za uplatu ostatka</label>
          <Input id="notice-due" type="date" className="h-9 w-44" min={today} value={dueDate} onChange={(e) => setDueDate(e.target.value || addDays(today, 8))} />
        </div>
        <Button disabled={busy || dueDate < today} onClick={() => void save()}>
          <FileTextIcon aria-hidden /> {busy ? 'Pravim…' : 'Sačuvaj obavijest (PDF)'}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onClose}>
          Odustani
        </Button>
      </div>
    </div>
  );
}

function InvoiceContent({
  detail,
  saved,
  onPaid,
  onShowPdf,
  onOpenPdf,
  readOnly,
}: {
  detail: InvoiceDetail;
  saved: string | null;
  onPaid: (message?: string) => void;
  onShowPdf: () => void;
  /** The PDF of another invoice: the corrected one, right after „Ispravi fakturu“. */
  onOpenPdf: (invoiceId: string) => void;
  readOnly: boolean;
}): React.JSX.Element {
  const { invoice, lines, payments, creditNotes } = detail;
  // Effective balance from the backend: reversed payments and moved credit are already accounted for.
  const summary = invoiceBalance(invoice);
  const [showCreditNote, setShowCreditNote] = useState(false);
  const [showCorrection, setShowCorrection] = useState(false);
  const isCreditNote = invoice.kind === 'CREDIT_NOTE';
  const canCredit = !readOnly && !isCreditNote && invoice.status === 'ISSUED' && summary.net > 0;
  const canPay = !readOnly && !isCreditNote && invoice.status === 'ISSUED';
  // a not fully paid invoice: the remainder notice for the parent (Director, 2026-11-22); the invoice stays as issued
  const canNotify = !readOnly && !isCreditNote && invoice.status === 'ISSUED' && summary.open > 0;
  const [showNotice, setShowNotice] = useState(false);
  // the parent's own payments, as the notice lists them (remainderFigures); prepayment applied is already deducted from
  // the amount due, so an invoice paid only from the prepayment gets „… neplaćenom računu“, as its PDF says
  const parentPaid = payments.filter((p) => !p.reversedOn).reduce((total, p) => total + p.amount, 0);
  const form = useForm<PaymentForm>({
    resolver: zodResolver(PaymentFormSchema),
    defaultValues: {
      paidOn: new Date().toISOString().slice(0, 10),
      amountKm: formatKM(summary.open).replace(' KM', ''),
      payerName: invoice.buyerName,
      payerRelation: PARENT_RELATION,
      reference: '',
      note: '',
    },
  });
  const { errors, isSubmitting } = form.formState;
  // a paid invoice, an overpayment or the same payment again: said before saving and confirmed (Director, 2026-11-28)
  const [payAnyway, setPayAnyway] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const enteredAmount = (() => {
    try {
      return kmToFenings(form.watch('amountKm'));
    } catch {
      return 0;
    }
  })();
  const warnings = paymentWarnings(summary.open, enteredAmount, form.watch('paidOn'), payments);
  const warningKey = warnings.join('|');
  useEffect(() => {
    setConfirmed(false);
  }, [warningKey]);
  const setReference = useCallback((text: string | null) => form.setValue('reference', text ?? ''), [form]);
  const setNote = useCallback((text: string | null) => form.setValue('note', text ?? ''), [form]);
  // what the payment templates already know: this invoice and the month it covers
  const periodMonth = Number(invoice.periodFrom.slice(5, 7));
  const periodYear = Number(invoice.periodFrom.slice(0, 4));
  const known = {
    racun: invoice.number,
    mjesec: MONTH_NAME[periodMonth - 1] ?? '',
    godina: String(periodYear),
    skolska: periodMonth >= 9 ? `${periodYear}/${periodYear + 1}` : `${periodYear - 1}/${periodYear}`,
  };

  async function submit(values: PaymentForm): Promise<void> {
    const result = await recordPayment({
      id: crypto.randomUUID(),
      invoiceId: invoice.id,
      paidOn: values.paidOn,
      amount: kmToFenings(values.amountKm),
      payerName: values.payerName,
      payerRelation: values.payerRelation,
      reference: values.reference,
      note: values.note,
    });
    if (result.success) {
      const text = `Uplata od ${formatKM(kmToFenings(values.amountKm))} (${formatDate(values.paidOn)}, ${values.payerName}) je evidentirana.`;
      toast.success(text);
      onPaid(text);
    } else toast.error(result.error);
  }

  return (
    <div className="grid gap-5">
      {saved && <SavedNotice text={saved} open={summary.open} />}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xl font-semibold">{invoice.number}</p>
          <p className="text-sm text-muted-foreground">
            {invoice.childName ? `${invoice.childName} · ` : ''}kupac {invoice.buyerName} · {invoice.buyerAddress || 'bez adrese'}
          </p>
          <p className="text-sm text-muted-foreground">
            Izdat {formatDate(invoice.issueDate)} · rok {formatDate(invoice.dueDate)} · period {formatDate(invoice.periodFrom)} – {formatDate(invoice.periodTo)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={summary.status === 'PAID' ? 'default' : summary.status === 'CANCELLED' ? 'secondary' : 'outline'}>
            {isCreditNote ? 'Knjižno odobrenje' : BALANCE_LABEL[summary.status]}
          </Badge>
          <Button variant="outline" onClick={onShowPdf}>
            <FileTextIcon aria-hidden /> PDF / štampa
          </Button>
          {canNotify && !showNotice && (
            <Button variant="outline" onClick={() => setShowNotice(true)}>
              <FileTextIcon aria-hidden /> {parentPaid > 0 ? 'Obavijest o neplaćenom ostatku…' : 'Obavijest o neplaćenom računu…'}
            </Button>
          )}
          {canCredit && !showCreditNote && !showCorrection && (
            <Button variant="outline" onClick={() => setShowCorrection(true)}>
              Ispravi fakturu…
            </Button>
          )}
          {canCredit && !showCreditNote && !showCorrection && (
            <Button variant="outline" onClick={() => setShowCreditNote(true)}>
              Knjižno odobrenje (storno)…
            </Button>
          )}
        </div>
      </div>
      {canNotify && showNotice && <RemainderNoticePanel invoiceId={invoice.id} open={summary.open} paid={parentPaid} onClose={() => setShowNotice(false)} />}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stavka</TableHead>
            <TableHead className="text-right">Po cjenovniku</TableHead>
            <TableHead className="text-right">Iznos</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {lines.map((line, index) => (
            <TableRow key={`${line.enrolmentId}-${index}`}>
              <TableCell>
                {line.description}
                {line.boardDecisionId && <span className="ml-2 text-xs text-muted-foreground">(odluka odbora)</span>}
                {line.quantity > 1 && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    ({line.quantity} {line.unit ?? 'srv'} × {formatKM(line.amount / line.quantity)})
                  </span>
                )}
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatKM(line.listAmount)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatKM(line.amount)}</TableCell>
            </TableRow>
          ))}
          <TableRow>
            <TableCell colSpan={2} className="font-medium">{isCreditNote ? 'Ukupno odobreno' : 'Ukupno'}</TableCell>
            <TableCell className="text-right font-semibold tabular-nums">{formatKM(invoice.total)}</TableCell>
          </TableRow>
          {creditNotes.map((cn) => (
            <TableRow key={cn.id}>
              <TableCell colSpan={2} className="text-sm">
                Knjižno odobrenje {cn.number} od {formatDate(cn.issueDate)}
                {cn.reason && <span className="text-muted-foreground"> · {cn.reason}</span>}
              </TableCell>
              <TableCell className="text-right tabular-nums">{formatKM(cn.total)}</TableCell>
            </TableRow>
          ))}
          {creditNotes.length > 0 && (
            <TableRow>
              <TableCell colSpan={2} className="font-medium">Za uplatu nakon knjižnih odobrenja</TableCell>
              <TableCell className="text-right font-semibold tabular-nums">{formatKM(summary.net)}</TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>

      {isCreditNote && <CreditNoteOrigin creditsInvoiceId={invoice.creditsInvoiceId} reason={invoice.reason} />}
      {!isCreditNote && invoice.kind === 'OTHER' && invoice.source === 'APP' && invoice.reason && (
        <p className="text-sm text-muted-foreground">Ručni račun · osnov: {invoice.reason}</p>
      )}

      {invoice.correctsNumber && (
        <p className="text-sm text-muted-foreground">
          Zamjenjuje fakturu {invoice.correctsNumber}
          {invoice.correctsCreditNumber ? ` (knjižno odobrenje ${invoice.correctsCreditNumber})` : ''}.
        </p>
      )}
      {invoice.correctedByNumber && <p className="text-sm font-medium">Ispravljena — zamijenjena fakturom {invoice.correctedByNumber}.</p>}
      {showCreditNote && <CreditNotePanel detail={detail} onCancel={() => setShowCreditNote(false)} onIssued={() => onPaid()} />}
      {showCorrection && (
        <CorrectInvoicePanel
          detail={detail}
          onCancel={() => setShowCorrection(false)}
          onCorrected={(newId) => {
            onPaid('Faktura je ispravljena: stara je stornirana, a ispravljena je izdata s novim brojem.');
            onOpenPdf(newId);
          }}
        />
      )}

      {!isCreditNote && (
        <div className="grid gap-1 text-sm">
          <p>Uplaćeno: <strong className="tabular-nums">{formatKM(summary.paid)}</strong></p>
          <p>
            Saldo računa: <strong className="tabular-nums">{saldoText(summary.open)}</strong>
          </p>
          {summary.credit > 0 && (
            <p className="text-emerald-700 dark:text-emerald-400">
              Višak <strong className="tabular-nums">{formatKM(summary.credit)}</strong> je pretplata djeteta (saldo djeteta: kartica porodice → „Saldo porodice“).
            </p>
          )}
          {(invoice.appliedPrepayment ?? 0) > 0 && (
            <p>
              Plaćeno iz pretplate: <strong className="tabular-nums">{formatKM(invoice.appliedPrepayment ?? 0)}</strong>
            </p>
          )}
          {payments.map((p) => (
            <PaymentRow key={p.id} payment={p} invoice={invoice} onReversed={onPaid} readOnly={readOnly} />
          ))}
        </div>
      )}

      {!isCreditNote && <InvoicePrepaymentUses invoiceId={invoice.id} readOnly={readOnly} onChanged={() => onPaid()} />}
      {canPay && summary.open > 0 && <PrepaymentOffer invoiceIds={[invoice.id]} onApplied={() => onPaid()} />}

      {canPay && summary.open === 0 && !payAnyway && (
        <Alert>
          <AlertTitle>Račun je plaćen u cijelosti</AlertTitle>
          <AlertDescription>
            <p>Nova uplata nije potrebna. Ako je roditelj zaista uplatio još jednom, uplata postaje pretplata djeteta (negativan saldo djeteta).</p>
            <Button className="mt-2" variant="outline" size="sm" onClick={() => setPayAnyway(true)}>
              Ipak evidentiraj uplatu…
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {canPay && (summary.open > 0 || payAnyway) && (
        <form className="grid gap-4 rounded-lg border p-4 md:grid-cols-4" onSubmit={form.handleSubmit(submit)} noValidate>
          <p className="text-sm font-medium md:col-span-4">Evidentiraj uplatu (uplatiti može bilo ko iz porodice)</p>
          <Field id="pay-date" label="Datum uplate" error={errors.paidOn?.message}>
            <Input id="pay-date" type="date" {...form.register('paidOn')} />
          </Field>
          <Field id="pay-amount" label="Iznos (KM)" error={errors.amountKm?.message}>
            <Input id="pay-amount" inputMode="decimal" {...form.register('amountKm')} aria-invalid={Boolean(errors.amountKm)} />
          </Field>
          <Field id="pay-payer" label="Uplatio/la" hint={FORMAT.fullName} error={errors.payerName?.message}>
            <Input
              id="pay-payer"
              {...form.register('payerName', {
                onChange: (e: React.ChangeEvent<HTMLInputElement>) =>
                  form.setValue('payerRelation', relationForPayer(e.target.value, [invoice.buyerName], form.getValues('payerRelation'))),
              })}
            />
          </Field>
          <Field id="pay-relation" label="Odnos prema djetetu" error={errors.payerRelation?.message}>
            <PayerRelationInput
              id="pay-relation"
              value={form.watch('payerRelation')}
              onChange={(v) => form.setValue('payerRelation', v, { shouldValidate: true })}
              invalid={Boolean(errors.payerRelation)}
            />
          </Field>
          <div className="grid gap-1 md:col-span-2">
            <TemplateText id="pay-ref" label="Referenca" templates={PAYMENT_REFERENCE_TEMPLATES} onChange={setReference} />
            {errors.reference && <p className="text-xs text-destructive">{errors.reference.message}</p>}
          </div>
          <div className="grid gap-1 md:col-span-2">
            <TemplateText id="pay-note" label="Svrha uplate" templates={PAYMENT_PURPOSE_TEMPLATES} known={known} onChange={setNote} />
            {errors.note && <p className="text-xs text-destructive">{errors.note.message}</p>}
          </div>
          {warnings.length > 0 && (
            <div role="alert" className="grid gap-2 rounded-md border border-amber-500/60 bg-amber-50 p-3 text-sm md:col-span-4 dark:bg-amber-950/30">
              {warnings.map((w) => (
                <p key={w}>{w}</p>
              ))}
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" className="size-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                Provjerio/la sam — ova uplata je stvarna i nije već unesena
              </label>
            </div>
          )}
          <div className="md:col-span-4">
            <Button type="submit" disabled={isSubmitting || (warnings.length > 0 && !confirmed)}>
              {isSubmitting ? 'Spremanje…' : 'Evidentiraj uplatu'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** One payment, with „Storno uplate“ (S4): a counter-entry with a reason; the payment itself stays visible. */
function PaymentRow({ payment, invoice, onReversed, readOnly }: { payment: Payment; invoice: InvoiceDetail['invoice']; onReversed: (message: string) => void; readOnly: boolean }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function reverse(): Promise<void> {
    setBusy(true);
    try {
      if (!reason) return;
      const result = await reversePayment({ paymentId: payment.id, reversedOn: new Date().toISOString().slice(0, 10), reason });
      if (!result.success) return void toast.error(result.error);
      const text = `Uplata od ${formatKM(payment.amount)} (${formatDate(payment.paidOn)}) je stornirana protuknjiženjem.`;
      toast.success(text);
      onReversed(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="text-muted-foreground">
      <span className={payment.reversedOn ? 'line-through' : undefined}>
        {formatDate(payment.paidOn)} · {formatKM(payment.amount)} · uplatio/la {payment.payerName}
        {payment.payerRelation ? ` (${payment.payerRelation})` : ''}
        {payment.reference ? ` · ${payment.reference}` : ''}
      </span>
      {payment.reversedOn && ` · stornirano ${formatDate(payment.reversedOn)}: ${payment.reversalReason ?? ''}`}
      {!payment.reversedOn && (
        <>
          {' · '}
          <ReceiptButton
            request={{
              entity: invoice.entity,
              familyId: invoice.familyId,
              childId: invoice.childId || null,
              receipt: {
                invoiceNumber: invoice.number,
                paidOn: payment.paidOn,
                amount: payment.amount,
                payerName: payment.payerName,
                payerRelation: payment.payerRelation ?? '',
                childName: invoice.childName,
                buyerName: invoice.buyerName,
                purpose: payment.note,
                reference: payment.reference,
              },
            }}
          />
        </>
      )}
      {!readOnly && !payment.reversedOn && !open && (
        <Button variant="link" size="sm" className="h-auto px-2 py-0" onClick={() => setOpen(true)}>
          Storno uplate…
        </Button>
      )}
      {open && (
        <span className="mt-1 flex flex-wrap items-end gap-2 text-foreground">
          <TemplateText id={`rev-${payment.id}`} label="Razlog storna uplate" templates={REVERSAL_REASON_TEMPLATES} onChange={setReason} />
          <Button size="sm" variant="destructive" disabled={busy || !reason} onClick={() => void reverse()}>
            Storniraj uplatu
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setOpen(false)}>
            Odustani
          </Button>
        </span>
      )}
    </div>
  );
}

/** For a credit note: the invoice it cancels and the reason (legacy ones may still be unlinked — S5). */
function CreditNoteOrigin({ creditsInvoiceId, reason }: { creditsInvoiceId: string | null; reason: string }): React.JSX.Element {
  const [origin, setOrigin] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (creditsInvoiceId) {
      void getInvoice(creditsInvoiceId).then((result) => {
        if (alive && result.success) setOrigin(`${result.data.invoice.number} od ${formatDate(result.data.invoice.issueDate)}`);
      });
    }
    return () => {
      alive = false;
    };
  }, [creditsInvoiceId]);
  return (
    <p className="text-sm">
      {creditsInvoiceId ? (
        <>
          Poništava račun <strong>{origin ?? '…'}</strong>
        </>
      ) : (
        'Nije povezano s računom — povežite ga u meniju „Za provjeru“.'
      )}
      {reason && <> · razlog: {reason}</>}
    </p>
  );
}

/** The green confirmation on top of the invoice after a payment or its storno, scrolled into view, with what is left. */
function SavedNotice({ text, open }: { text: string; open: number }): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  // a block body: an effect must return nothing or a clean-up function; the WebView's scrollIntoView returns a promise
  // („destroy is not a function“, Director's screenshot 2026-11-28)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [text]);
  return (
    <div ref={ref} role="status" className="flex items-start gap-2 rounded-md border border-emerald-600/50 bg-emerald-50 p-3 text-sm dark:bg-emerald-950/30">
      <CheckCircle2Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-emerald-700" />
      <p>
        <strong>{text}</strong> {open > 0 ? <>Ostalo za uplatu po ovom računu: <strong className="tabular-nums">{formatKM(open)}</strong>.</> : 'Račun je plaćen u cijelosti.'} Vidi se u spisku uplata ovog računa; pogrešna uplata se poništava sa „Storno uplate“.
      </p>
    </div>
  );
}
