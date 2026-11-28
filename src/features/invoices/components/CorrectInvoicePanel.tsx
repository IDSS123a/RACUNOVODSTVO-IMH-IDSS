import { useMemo, useState } from 'react';
import { ArrowLeftIcon, PlusIcon, RefreshCwIcon, Trash2Icon, Undo2Icon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatKM } from '@/features/billing/money';
import { formatDate } from '@/lib/format';
import { repricedLines } from '../actions';
import { buildCorrection, canAddLines, correctionStart, needsBasis, withRepricedLines, type CorrectionInput, type CorrectionLineInput } from '../correction';
import { parsePrice, parseQuantity } from '../manual';
import { correctInvoice, type InvoiceDetail } from '../repository';
import { UnitInput } from './UnitInput';

const todayIso = (): string => new Date().toISOString().slice(0, 10);

/**
 * „Ispravi fakturu…“ (specs/correct-invoice; Director, 2026-11-28): a copy of the invoice to edit, then „Dalje —
 * pregled“ with the old and the corrected invoice side by side, then „Potvrđujem i izdajem“ — the credit note and
 * the corrected invoice in one step. Afterwards the corrected invoice opens for print.
 */
export function CorrectInvoicePanel({
  detail,
  onCancel,
  onCorrected,
}: {
  detail: InvoiceDetail;
  onCancel: () => void;
  onCorrected: (newInvoiceId: string) => void;
}): React.JSX.Element {
  const { invoice } = detail;
  const [input, setInput] = useState<CorrectionInput>(() => correctionStart(detail, todayIso()));
  const [newId] = useState(() => crypto.randomUUID());
  const [creditNoteId] = useState(() => crypto.randomUUID());
  const [review, setReview] = useState(false);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  // a refusal of the backend stays on the review, not only in a short toast (C-13, 2026-11-28: „neda mi da spasim“)
  const [failure, setFailure] = useState<string | null>(null);
  const result = useMemo(() => buildCorrection(detail, input, newId), [detail, input, newId]);
  const paid = Math.max(0, invoice.paid);
  const set = (patch: Partial<CorrectionInput>) => setInput((current) => ({ ...current, ...patch }));
  const setLine = (index: number, patch: Partial<CorrectionLineInput>) =>
    setInput((current) => ({ ...current, lines: current.lines.map((l, i) => (i === index ? { ...l, ...patch } : l)) }));

  async function reprice(): Promise<void> {
    setBusy(true);
    try {
      const lines = await repricedLines(detail, input.issueDate);
      if (!lines.success) return void toast.error(lines.error);
      setInput((current) => withRepricedLines(current, lines.data));
      toast.success('Stavke po cjenovniku su preračunate. Provjerite iznose prije pregleda.');
    } finally {
      setBusy(false);
    }
  }

  async function issue(): Promise<void> {
    if (!result.draft) return;
    setBusy(true);
    try {
      const done = await correctInvoice({
        originalId: invoice.id,
        reason: input.reason.trim(),
        creditNoteId,
        invoice: result.draft,
        transferPayments: paid > 0 && input.transferPayments,
        repriced: input.repriced,
      });
      if (!done.success) {
        setFailure(done.error);
        return void toast.error(done.error);
      }
      const moved = done.data.transferred > 0 ? ` Prenesena uplata: ${formatKM(done.data.transferred)}.` : '';
      toast.success(`Izdato knjižno odobrenje ${done.data.creditNoteNumber} i ispravljena faktura ${done.data.invoiceNumber}.${moved}`);
      onCorrected(newId);
    } finally {
      setBusy(false);
    }
  }

  if (review && result.draft) {
    const draft = result.draft;
    const newTotal = draft.total;
    return (
      <section aria-labelledby="correction-review" className="grid gap-4 rounded-xl border-2 border-primary/40 p-4">
        <h2 id="correction-review" className="text-xl font-semibold">
          Pregled ispravke fakture {invoice.number}
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <InvoiceColumn title={`Stara faktura ${invoice.number} — biće stornirana`} buyer={invoice.buyerName} address={invoice.buyerAddress} dates={`${formatDate(invoice.issueDate)} · rok ${formatDate(invoice.dueDate)}`} lines={detail.lines} total={invoice.total} muted />
          <InvoiceColumn title="Ispravljena faktura — novi broj" buyer={draft.buyerName} address={draft.buyerAddress} dates={`${formatDate(draft.issueDate)} · rok ${formatDate(draft.dueDate)}`} lines={draft.lines} total={newTotal} />
        </div>
        <div className="grid gap-1 rounded-lg bg-muted/50 p-3 text-sm">
          <p className="font-medium">Izmjene:</p>
          <ul className="list-disc pl-5">
            {result.changes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
        <div className="grid gap-1 text-sm">
          <p className="font-medium">Šta će se desiti:</p>
          <ul className="list-disc pl-5">
            <li>Biće izdato knjižno odobrenje (IMH-KO / IDSS-KO) za cijeli preostali iznos fakture {invoice.number}, s razlogom „Ispravka fakture: {input.reason.trim()}“.</li>
            <li>Biće izdata ispravljena faktura s novim brojem, na {formatKM(newTotal)}. Na njoj piše da zamjenjuje fakturu {invoice.number}.</li>
            {paid > 0 && input.transferPayments && (
              <li>
                Uplaćeno na staroj fakturi ({formatKM(paid)}) prenosi se na ispravljenu fakturu
                {paid > newTotal ? `; višak ${formatKM(paid - newTotal)} ostaje pretplata djeteta.` : '.'}
              </li>
            )}
            {paid > 0 && !input.transferPayments && <li>Uplaćeno na staroj fakturi ({formatKM(paid)}) ostaje pretplata djeteta; primijenite je kasnije klikom.</li>}
          </ul>
        </div>
        {failure && (
          <p role="alert" className="rounded-lg border border-destructive bg-destructive/10 p-3 text-sm text-destructive">
            Nije izdato: {failure}. Kliknite „Nazad na izmjenu“ i ispravite.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setFailure(null);
              setReview(false);
            }}
          >
            <ArrowLeftIcon aria-hidden /> Nazad na izmjenu
          </Button>
          <Button disabled={busy} onClick={() => void issue()}>
            {busy ? 'Izdajem…' : 'Potvrđujem i izdajem'}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <section aria-labelledby="correction-title" className="grid gap-4 rounded-xl border-2 border-primary/40 p-4">
      <div>
        <h2 id="correction-title" className="text-xl font-semibold">
          Ispravi fakturu {invoice.number}
        </h2>
        <p className="text-sm text-muted-foreground">
          Ovo je kopija fakture. Izmijenite šta treba. Stara faktura se stornira knjižnim odobrenjem, a izdaje se ispravljena faktura s novim brojem. Dijete, ustanova i mjesec se ne mijenjaju.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-12">
        <div className="grid gap-1.5 md:col-span-4">
          <Label htmlFor="corr-buyer">Kupac na računu</Label>
          <Input id="corr-buyer" value={input.buyerName} onChange={(e) => set({ buyerName: e.target.value })} />
        </div>
        <div className="grid gap-1.5 md:col-span-4">
          <Label htmlFor="corr-address">Adresa kupca</Label>
          <Input id="corr-address" value={input.buyerAddress} onChange={(e) => set({ buyerAddress: e.target.value })} />
        </div>
        <div className="grid gap-1.5 md:col-span-2">
          <Label htmlFor="corr-issue">Datum izdavanja</Label>
          <Input id="corr-issue" type="date" value={input.issueDate} onChange={(e) => set({ issueDate: e.target.value })} />
        </div>
        <div className="grid gap-1.5 md:col-span-2">
          <Label htmlFor="corr-due">Rok plaćanja</Label>
          <Input id="corr-due" type="date" value={input.dueDate} onChange={(e) => set({ dueDate: e.target.value })} />
        </div>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Stavka</TableHead>
            <TableHead className="w-28">Količina</TableHead>
            <TableHead className="w-28">JM</TableHead>
            <TableHead className="w-36">Cijena (KM)</TableHead>
            <TableHead className="text-right">Iznos</TableHead>
            <TableHead className="w-32" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {input.lines.map((row, index) => {
            const original = row.position === null ? null : detail.lines[row.position - 1];
            const quantity = parseQuantity(row.quantity);
            const price = parsePrice(row.unitPrice);
            const amount = row.repriced ? row.repriced.amount : row.priceList && original ? original.amount : quantity !== null && price !== null ? quantity * price : null;
            return (
              <TableRow key={row.position ?? `new-${index}`} className={row.keep ? '' : 'opacity-50 line-through'}>
                <TableCell>
                  {row.priceList ? (
                    <span>
                      {row.description} <span className="text-xs text-muted-foreground">(po cjenovniku — zadržati ili ukloniti)</span>
                    </span>
                  ) : (
                    <Input aria-label={`Naziv usluge, red ${index + 1}`} value={row.description} disabled={!row.keep} onChange={(e) => setLine(index, { description: e.target.value })} />
                  )}
                </TableCell>
                <TableCell>
                  {row.priceList ? row.quantity : <Input aria-label={`Količina, red ${index + 1}`} inputMode="numeric" value={row.quantity} disabled={!row.keep} onChange={(e) => setLine(index, { quantity: e.target.value })} />}
                </TableCell>
                <TableCell>{row.priceList ? row.unit || '—' : <UnitInput id={`corr-unit-${index}`} value={row.unit} onChange={(unit) => setLine(index, { unit })} />}</TableCell>
                <TableCell>
                  {row.priceList ? row.unitPrice : <Input aria-label={`Cijena, red ${index + 1}`} inputMode="decimal" value={row.unitPrice} disabled={!row.keep} onChange={(e) => setLine(index, { unitPrice: e.target.value })} />}
                </TableCell>
                <TableCell className="text-right tabular-nums">{amount === null ? '—' : formatKM(amount)}</TableCell>
                <TableCell className="text-right">
                  {row.keep ? (
                    <Button variant="ghost" size="sm" onClick={() => (row.position === null ? set({ lines: input.lines.filter((_, i) => i !== index) }) : setLine(index, { keep: false }))}>
                      <Trash2Icon aria-hidden /> Ukloni
                    </Button>
                  ) : (
                    <Button variant="ghost" size="sm" onClick={() => setLine(index, { keep: true })}>
                      <Undo2Icon aria-hidden /> Vrati
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {canAddLines(detail) && (
        <div>
          <Button
            variant="outline"
            onClick={() => set({ lines: [...input.lines, { position: null, priceList: false, keep: true, description: '', quantity: '1', unitPrice: '', unit: 'kom' }] })}
          >
            <PlusIcon aria-hidden /> Dodaj stavku van cjenovnika
          </Button>
        </div>
      )}
      {needsBasis(detail, input) && (
        <div className="grid gap-1.5">
          <Label htmlFor="corr-basis">Osnov usluge van cjenovnika (štampa se na fakturi)</Label>
          <Input
            id="corr-basis"
            placeholder="npr. Odluka direktora 12/26, Ugovor o ljetnoj školi, Obavijest roditeljima 3/26"
            value={input.basis}
            aria-invalid={tried && !input.basis.trim()}
            className={tried && !input.basis.trim() ? 'border-destructive' : ''}
            onChange={(e) => set({ basis: e.target.value })}
          />
          <p className={`text-xs ${tried && !input.basis.trim() ? 'text-destructive' : 'text-muted-foreground'}`}>
            Na osnovu čega se naplaćuje usluga van cjenovnika. To nije isto što i razlog ispravke ispod.
          </p>
        </div>
      )}
      {(invoice.kind === 'MONTHLY' || invoice.kind === 'INSTALMENT') && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3 text-sm">
          <Button variant="outline" disabled={busy} onClick={() => void reprice()}>
            <RefreshCwIcon aria-hidden /> Preračunaj po cjenovniku
          </Button>
          <span className="text-muted-foreground">
            Pogrešan iznos stavke po cjenovniku? Prvo ispravite cjenovnik, upis ili plan plaćanja, pa kliknite ovdje: stavke po cjenovniku računaju se ponovo, isto kao u koraku „Kreiraj fakture“.
          </span>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-12">
        <div className="grid gap-1.5 md:col-span-8">
          <Label htmlFor="corr-reason">Razlog ispravke (obavezno; piše se na knjižnom odobrenju)</Label>
          <Input id="corr-reason" placeholder="npr. pogrešna adresa kupca" maxLength={300} value={input.reason} onChange={(e) => set({ reason: e.target.value })} />
        </div>
        {paid > 0 && (
          <label className="flex items-center gap-2 self-end pb-2 text-sm md:col-span-4">
            <input type="checkbox" className="size-4" checked={input.transferPayments} onChange={(e) => set({ transferPayments: e.target.checked })} />
            Prenesi uplate na ispravljenu fakturu ({formatKM(paid)})
          </label>
        )}
      </div>

      {tried && result.errors.length > 0 && (
        <ul role="alert" className="list-disc pl-5 text-sm text-destructive">
          {result.errors.map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => {
            setTried(true);
            if (result.draft) setReview(true);
          }}
        >
          Dalje — pregled
        </Button>
        <Button variant="ghost" onClick={onCancel}>
          Odustani
        </Button>
      </div>
    </section>
  );
}

function InvoiceColumn({
  title,
  buyer,
  address,
  dates,
  lines,
  total,
  muted = false,
}: {
  title: string;
  buyer: string;
  address: string;
  dates: string;
  lines: ReadonlyArray<{ description: string; amount: number }>;
  total: number;
  muted?: boolean;
}): React.JSX.Element {
  return (
    <div className={`grid content-start gap-2 rounded-lg border p-3 ${muted ? 'bg-muted/40 text-muted-foreground' : 'border-primary'}`}>
      <p className="font-semibold">{title}</p>
      <p className="text-sm">
        {buyer} · {address || 'bez adrese'}
      </p>
      <p className="text-sm">{dates}</p>
      <ul className="grid gap-1 text-sm">
        {lines.map((l, i) => (
          <li key={`${l.description}-${i}`} className="flex justify-between gap-4">
            <span>{l.description}</span>
            <span className="tabular-nums">{formatKM(l.amount)}</span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t pt-2 font-semibold">
        <span>Ukupno</span>
        <span className="tabular-nums">{formatKM(total)}</span>
      </p>
    </div>
  );
}
