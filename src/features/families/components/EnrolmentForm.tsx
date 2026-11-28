import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { PROGRAM_ENTITY, PROGRAM_LABEL, programChoices, type ProgramCode, type SchoolYear } from '@/features/price-lists/types';
import { Field } from '@/features/settings/components/OperatorForm';
import { EnrolmentSchema } from '@/lib/validation/schemas';
import { formatDate } from '@/lib/format';
import { activeClash, ageText, enrolmentAgeWarning, schoolYearBounds, startBeforeBirth, suggestedGroup } from '../domain';
import type { Enrolment } from '../types';

/**
 * New enrolment. The program decides the legal entity (BR-1) — shown, never chosen.
 * A new enrolment starts as "Čeka upisne uplate" (BR-9). The button opens the review before saving (SPEC §C);
 * nothing is saved here. An age outside the usual one is a warning the operator
 * confirms, never a refusal (Director, 2026-11-28).
 */
export function EnrolmentForm({
  enrolment,
  schoolYears,
  onSubmit,
  dateOfBirth = null,
  others = [],
}: {
  enrolment: Enrolment;
  /** The child's date of birth: the IMH group is proposed by age on the first day (SPEC A9). */
  dateOfBirth?: string | null;
  /** The child's other enrolments: a second active one in the same institution and year is refused here. */
  others?: ReadonlyArray<Enrolment>;
  schoolYears: ReadonlyArray<SchoolYear>;
  onSubmit: (enrolment: Enrolment) => Promise<void>;
}): React.JSX.Element {
  const form = useForm<Enrolment>({ resolver: zodResolver(EnrolmentSchema), defaultValues: enrolment });
  const { errors, isSubmitting } = form.formState;
  const program = form.watch('program');
  const year = form.watch('schoolYear');
  const startsOn = form.watch('startsOn') || enrolment.startsOn;
  const bounds = schoolYearBounds(year as SchoolYear);
  // checked while typing, not only when saving (Director, 2026-11-27: a start in 2025 was accepted for 2026/2027)
  const problems = [
    ...(startsOn < bounds.from || startsOn > bounds.to ? [`Početak pohađanja mora biti u školskoj godini ${year} (od ${formatDate(bounds.from)} do ${formatDate(bounds.to)}).`] : []),
    ...[startBeforeBirth(dateOfBirth, startsOn), activeClash({ ...enrolment, program, schoolYear: year }, others)].filter((p): p is string => p !== null),
  ];
  const warning = enrolmentAgeWarning({ program, schoolYear: year, startsOn }, dateOfBirth);
  // back from the review: an age already confirmed stays confirmed
  const [confirmed, setConfirmed] = useState(Boolean(enrolment.ageConfirmedOn));
  const [lastWarning, setLastWarning] = useState(warning);
  useEffect(() => {
    if (warning !== lastWarning) {
      setLastWarning(warning);
      setConfirmed(false);
    }
  }, [warning, lastWarning]);
  const today = new Date().toISOString().slice(0, 10);
  const age = dateOfBirth ? ageText(dateOfBirth, startsOn) : null;

  return (
    <form
      className="grid gap-4 sm:grid-cols-2"
      onSubmit={form.handleSubmit((values) => onSubmit({ ...values, ageConfirmedOn: warning && confirmed ? today : null }))}
      noValidate
    >
      <Field id="enr-program" label="Program">
        <Select value={program} onValueChange={(value) => form.setValue('program', value as ProgramCode, { shouldDirty: true })}>
          <SelectTrigger id="enr-program">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {programChoices().map((code) => (
              <SelectItem key={code} value={code}>
                {PROGRAM_LABEL[code]} ({PROGRAM_ENTITY[code]})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="enr-year" label="Školska godina">
        <Select
          value={year}
          onValueChange={(value) => {
            form.setValue('schoolYear', value, { shouldDirty: true });
            form.setValue('startsOn', schoolYearBounds(value as SchoolYear).from, { shouldDirty: true });
          }}
        >
          <SelectTrigger id="enr-year">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {schoolYears.map((schoolYear) => (
              <SelectItem key={schoolYear} value={schoolYear}>
                {schoolYear}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      <Field id="enr-start" label="Početak pohađanja" error={errors.startsOn?.message}>
        <Input id="enr-start" type="date" min={bounds.from} max={bounds.to} {...form.register('startsOn')} aria-invalid={Boolean(errors.startsOn) || problems.length > 0} />
      </Field>
      <p className="self-end pb-2 text-sm text-muted-foreground">
        Ustanova: <strong>{PROGRAM_ENTITY[program]}</strong>
        {age && (
          <>
            {' · '}starost na dan početka {age}
            {(program === 'TODDLERS' || program === 'PRESCHOOLERS') && dateOfBirth && (
              <>
                ; prijedlog: <strong>{PROGRAM_LABEL[suggestedGroup(dateOfBirth, startsOn)]}</strong>
              </>
            )}
          </>
        )}
      </p>
      {problems.map((p) => (
        <p key={p} role="alert" className="text-sm text-destructive sm:col-span-2">
          {p}
        </p>
      ))}
      {warning && problems.length === 0 && (
        <div role="alert" className="grid gap-2 rounded-md border border-amber-500/60 bg-amber-50 p-3 text-sm sm:col-span-2 dark:bg-amber-950/30">
          <p>{warning}</p>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" className="size-4" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            Provjerio/la sam — dijete se ipak upisuje u ovaj program
          </label>
        </div>
      )}
      <div className="sm:col-span-2">
        <Button type="submit" disabled={isSubmitting || problems.length > 0 || (warning !== null && !confirmed)}>
          Dalje — pregled
        </Button>
      </div>
    </form>
  );
}
