import { useCallback, useState } from 'react';
import { ArrowLeftIcon, CheckIcon } from 'lucide-react';
import { ErrorBlock, LoadingBlock } from '@/components/feedback';
import { Button } from '@/components/ui/button';
import { listBoardRules } from '@/features/board-rules/repository';
import { formatKM } from '@/features/billing/money';
import { BASIS_LABEL, PROGRAM_LABEL, TIER_LABEL, type PriceListItem, type SchoolYear } from '@/features/price-lists/types';
import { formatDate } from '@/lib/format';
import { useAsyncResult } from '@/lib/use-async-result';
import { enrolmentReview } from '../enrolment-review';
import type { Enrolment, FamilyDetail } from '../types';

/**
 * „Pregled prije spremanja“ of a new enrolment (SPEC registration-validation §C, A3): everything that will be saved
 * and billed, on one screen; nothing is saved until „Potvrđujem i spremam“. „Nazad na izmjenu“ returns to the form
 * with the same data.
 */
export function EnrolmentReviewPanel({
  detail,
  enrolment,
  priceItems,
  onBack,
  onConfirm,
}: {
  detail: FamilyDetail;
  enrolment: Enrolment;
  priceItems: ReadonlyArray<PriceListItem>;
  onBack: () => void;
  onConfirm: () => Promise<void>;
}): React.JSX.Element {
  const loadRules = useCallback(() => listBoardRules(enrolment.schoolYear as SchoolYear), [enrolment.schoolYear]);
  const rules = useAsyncResult(loadRules);
  const [busy, setBusy] = useState(false);
  if (rules.state.status === 'loading') return <LoadingBlock />;
  if (rules.state.status === 'error') return <ErrorBlock message={rules.state.error} onRetry={rules.reload} />;
  const lastInstalmentBy = rules.state.data.find((r) => r.entity === 'IDSS')?.lastInstalmentBy ?? null;
  const today = new Date().toISOString().slice(0, 10);
  const r = enrolmentReview(detail, enrolment, priceItems, lastInstalmentBy, today);
  const red = (text: string) => (
    <p key={text} className="text-destructive">
      {text}
    </p>
  );

  return (
    <div className="grid gap-4 text-sm">
      <p className="font-medium">Provjerite prije spremanja. Ništa još nije spremljeno.</p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border bg-muted/30 p-3">
        <dt className="text-muted-foreground">Dijete</dt>
        <dd className="font-medium">
          {r.childName}
          {r.dateOfBirth && <span className="font-normal">, rođen/a {formatDate(r.dateOfBirth)}</span>}
        </dd>
        <dt className="text-muted-foreground">Starost na početku</dt>
        <dd>{r.ageAtStart ? `${r.ageAtStart} na ${formatDate(enrolment.startsOn)}` : 'datum rođenja nije unesen'}</dd>
        <dt className="text-muted-foreground">Upis</dt>
        <dd>
          <strong>{PROGRAM_LABEL[enrolment.program]}</strong> ({r.entity}), školska {enrolment.schoolYear}, od {formatDate(enrolment.startsOn)}
        </dd>
        <dt className="text-muted-foreground">Kupac na računu</dt>
        <dd>{r.buyer ? `${r.buyer.name}, ${r.buyer.address || 'bez adrese'}` : '—'}</dd>
      </dl>
      {r.buyerProblems.map(red)}

      <section className="grid gap-1" aria-label="Šta će biti fakturisano">
        <p className="font-medium">Šta će biti fakturisano</p>
        {r.tuition.ok ? (
          <p>
            Školarina: <strong className="tabular-nums">{formatKM(r.tuition.amount)}</strong> {r.tuition.basis ? BASIS_LABEL[r.tuition.basis] : ''} ·{' '}
            {TIER_LABEL[r.tuition.tier].toLowerCase()} u {r.entity}
          </p>
        ) : (
          red(`Školarina: ${r.tuition.problem}`)
        )}
        {r.plan &&
          (r.plan.ok ? (
            <p>
              Predloženi plan: <strong>{r.plan.instalments} rata</strong>, prva <span className="tabular-nums">{formatKM(r.plan.first)}</span>, ukupno{' '}
              <span className="tabular-nums">{formatKM(r.plan.total)}</span>, zadnja do {formatDate(r.plan.lastDue)} Plan potvrđujete u sljedećem koraku.
            </p>
          ) : (
            red(`Plan plaćanja: ${r.plan.problem}`)
          ))}
        {r.oneTime.ok ? (
          <>
            <p>
              Upisni troškovi (jedan račun): <strong className="tabular-nums">{formatKM(r.oneTime.total)}</strong>
            </p>
            <ul className="list-disc pl-5">
              {r.oneTime.lines.map((l) => (
                <li key={l.label}>
                  {l.label}: <span className="tabular-nums">{formatKM(l.amount)}</span>
                </li>
              ))}
            </ul>
            {r.oneTime.notes.map((n) => (
              <p key={n} className="text-muted-foreground">
                {n}
              </p>
            ))}
          </>
        ) : (
          red(`Upisni troškovi: ${r.oneTime.problem}`)
        )}
      </section>

      {r.ageWarning && (
        <p className="rounded-md border border-amber-500/60 bg-amber-50 p-2 dark:bg-amber-950/30">
          {r.ageWarning} {enrolment.ageConfirmedOn ? 'Potvrdili ste upis.' : ''}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onBack} disabled={busy}>
          <ArrowLeftIcon aria-hidden /> Nazad na izmjenu
        </Button>
        <Button
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } finally {
              setBusy(false);
            }
          }}
        >
          <CheckIcon aria-hidden /> {busy ? 'Spremanje…' : 'Potvrđujem i spremam'}
        </Button>
      </div>
    </div>
  );
}
