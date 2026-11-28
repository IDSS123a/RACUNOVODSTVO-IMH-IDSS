import { useMemo, useState } from 'react';
import { useFieldArray, useForm, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { PlusIcon, Trash2Icon } from 'lucide-react';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from '@/features/settings/components/OperatorForm';
import { ADDRESS_FORMAT, addressLine, COUNTRIES, HOME_COUNTRY, isAddressComplete, normalizeAddressParts, OTHER_COUNTRY } from '@/lib/validation/address';
import { correctedValue, FORMAT, normalizeEmail, normalizeFullName, normalizeIban, normalizeName, normalizePhone } from '@/lib/validation/formats';
import { familyFormSchema, GuardianFormSchema } from '@/lib/validation/schemas';
import { newGuardian } from '../factories';
import { ROLE_LABEL, type Family, type Guardian, type GuardianRole } from '../types';

const formSchema = (allowIncompleteAddress: boolean) =>
  z.object({
  family: familyFormSchema(allowIncompleteAddress),
  guardians: z
    .array(GuardianFormSchema)
    .min(1, 'dodajte barem jednog roditelja')
    .superRefine((guardians, ctx) => {
      // One mother and one father at most; any further person is a "Staratelj" (Director, 2026-10-21).
      for (const role of ['MOTHER', 'FATHER'] as const) {
        const indexes = guardians.flatMap((g, i) => (g.role === role ? [i] : []));
        for (const index of indexes.slice(1)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, 'role'],
            message: role === 'MOTHER' ? 'već postoji majka — odaberite „Staratelj“' : 'već postoji otac — odaberite „Staratelj“',
          });
        }
      }
    }),
});
type FormValues = z.input<ReturnType<typeof formSchema>>;
type FormOutput = z.output<ReturnType<typeof formSchema>>;

/**
 * Family + guardians form. Exactly one guardian is the payer (radio choice);
 * the payer receives invoices, and the IBAN receives ministry subsidy refunds (D5).
 */
export function FamilyForm({
  family,
  guardians,
  onSubmit,
  submitLabel,
  allowIncompleteAddress = false,
}: {
  family: Family;
  guardians: Guardian[];
  onSubmit: (family: Family, guardians: Guardian[]) => Promise<void>;
  submitLabel: string;
  /** An existing family may keep an address that is not yet complete (specs/registration-validation §D, D3). */
  allowIncompleteAddress?: boolean;
}): React.JSX.Element {
  const resolver = useMemo(() => zodResolver(formSchema(allowIncompleteAddress)), [allowIncompleteAddress]);
  const startCountry = family.country || HOME_COUNTRY;
  const form = useForm<FormValues, unknown, FormOutput>({ resolver, defaultValues: { family: { ...family, country: startCountry }, guardians } });
  const [otherCountry, setOtherCountry] = useState(() => !COUNTRIES.some((c) => c.name === startCountry));
  const list = useFieldArray({ control: form.control, name: 'guardians' });
  const { errors, isSubmitting } = form.formState;
  const values = form.watch('guardians');

  function choosePayer(index: number): void {
    values.forEach((_, i) => form.setValue(`guardians.${i}.isPayer`, i === index, { shouldDirty: true }));
  }

  return (
    <form className="grid gap-5" onSubmit={form.handleSubmit((v) => onSubmit(v.family, v.guardians))} noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="family-name" label="Porodica (npr. prezime)" hint={FORMAT.name} corrected={correctedValue(form.watch('family.displayName'), normalizeName)} error={errors.family?.displayName?.message}>
          <Input id="family-name" {...form.register('family.displayName')} aria-invalid={Boolean(errors.family?.displayName)} />
        </Field>
      </div>

      <AddressFields form={form} otherCountry={otherCountry} setOtherCountry={setOtherCountry} allowIncomplete={allowIncompleteAddress} />

      <fieldset className="grid gap-4">
        <legend className="mb-1 text-sm font-medium">Roditelji / staratelji</legend>
        <p className="text-xs text-muted-foreground">
          „Kupac na računu“ je osoba na koju glasi račun. Uplatu može izvršiti bilo koji član porodice — uplata se uvijek knjiži na račun.
          IBAN je potreban samo za povrat subvencije Ministarstva (vrtić IMH, državljani BiH).
        </p>
        {list.fields.map((field, index) => {
          const e = errors.guardians?.[index];
          return (
            <div key={field.id} className="grid gap-3 rounded-lg border p-4 md:grid-cols-6">
              <Field id={`g-${index}-name`} label="Ime i prezime" hint={FORMAT.fullName} corrected={correctedValue(values[index]?.fullName, normalizeFullName)} error={e?.fullName?.message} className="md:col-span-2">
                <Input id={`g-${index}-name`} {...form.register(`guardians.${index}.fullName`)} aria-invalid={Boolean(e?.fullName)} />
              </Field>
              <Field id={`g-${index}-role`} label="Uloga" error={e?.role?.message}>
                <Select
                  value={values[index]?.role ?? 'MOTHER'}
                  onValueChange={(role) => form.setValue(`guardians.${index}.role`, role as GuardianRole, { shouldDirty: true })}
                >
                  <SelectTrigger id={`g-${index}-role`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(ROLE_LABEL) as GuardianRole[]).map((role) => (
                      <SelectItem key={role} value={role}>
                        {ROLE_LABEL[role]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field id={`g-${index}-email`} label="Email" hint={FORMAT.email} corrected={correctedValue(values[index]?.email, normalizeEmail)} error={e?.email?.message} className="md:col-span-2">
                <Input id={`g-${index}-email`} type="email" {...form.register(`guardians.${index}.email`)} aria-invalid={Boolean(e?.email)} />
              </Field>
              <Field id={`g-${index}-phone`} label="Telefon" hint={FORMAT.phone} corrected={correctedValue(values[index]?.phone, normalizePhone)} error={e?.phone?.message} className="md:col-span-2">
                <Input id={`g-${index}-phone`} type="tel" {...form.register(`guardians.${index}.phone`)} aria-invalid={Boolean(e?.phone)} />
              </Field>
              <Field id={`g-${index}-iban`} label="IBAN za povrat subvencije (nije obavezno)" hint={FORMAT.iban} corrected={correctedValue(values[index]?.iban, normalizeIban)} error={e?.iban?.message} className="md:col-span-2">
                <Input id={`g-${index}-iban`} placeholder="BA39 …" {...form.register(`guardians.${index}.iban`)} aria-invalid={Boolean(e?.iban)} />
              </Field>
              <label className="flex items-center gap-2 self-end pb-2 text-sm md:col-span-2">
                <input type="radio" name="payer" checked={values[index]?.isPayer ?? false} onChange={() => choosePayer(index)} className="size-4" />
                Kupac na računu
              </label>
              <div className="flex items-end justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Ukloni roditelja ${index + 1}`}
                  disabled={list.fields.length === 1}
                  onClick={() => list.remove(index)}
                >
                  <Trash2Icon aria-hidden />
                </Button>
              </div>
            </div>
          );
        })}
        {errors.guardians?.root?.message && <p role="alert" className="text-xs text-destructive">{errors.guardians.root.message}</p>}
        <div>
          <Button type="button" variant="outline" onClick={() => list.append(newGuardian(family.id, false))}>
            <PlusIcon aria-hidden /> Dodaj roditelja
          </Button>
        </div>
      </fieldset>

      <div>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Spremanje…' : submitLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * The address in parts (specs/registration-validation §D): street and number, postal code, place and country in one
 * row across the whole width, and the one line that will be printed on invoices.
 */
function AddressFields({
  form,
  otherCountry,
  setOtherCountry,
  allowIncomplete,
}: {
  form: UseFormReturn<FormValues, unknown, FormOutput>;
  otherCountry: boolean;
  setOtherCountry: (other: boolean) => void;
  allowIncomplete: boolean;
}): React.JSX.Element {
  const errors = form.formState.errors.family;
  const typed = {
    street: form.watch('family.street') ?? '',
    postalCode: form.watch('family.postalCode') ?? '',
    place: form.watch('family.place') ?? '',
    country: form.watch('family.country') ?? '',
  };
  const normalized = normalizeAddressParts(typed);
  const incomplete = !isAddressComplete(typed);
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-1 text-sm font-medium">Adresa (za račune)</legend>
      <div className="grid gap-4 md:grid-cols-12">
        <Field id="family-street" label="Ulica i broj" hint={ADDRESS_FORMAT.street} error={errors?.street?.message} className="md:col-span-5">
          <Input id="family-street" {...form.register('family.street')} aria-invalid={Boolean(errors?.street)} />
        </Field>
        <Field id="family-postal" label="Poštanski broj" hint={typed.country === HOME_COUNTRY ? 'npr. 71000' : undefined} error={errors?.postalCode?.message} className="md:col-span-2">
          <Input id="family-postal" inputMode={otherCountry ? 'text' : 'numeric'} {...form.register('family.postalCode')} aria-invalid={Boolean(errors?.postalCode)} />
        </Field>
        <Field id="family-place" label="Mjesto" hint={ADDRESS_FORMAT.place} error={errors?.place?.message} className="md:col-span-2">
          <Input id="family-place" {...form.register('family.place')} aria-invalid={Boolean(errors?.place)} />
        </Field>
        <Field id="family-country" label="Država" error={errors?.country?.message} className="md:col-span-3">
          <Select
            value={otherCountry ? OTHER_COUNTRY : typed.country}
            onValueChange={(value) => {
              const other = value === OTHER_COUNTRY;
              setOtherCountry(other);
              form.setValue('family.country', other ? '' : value, { shouldDirty: true });
            }}
          >
            <SelectTrigger id="family-country">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COUNTRIES.map((c) => (
                <SelectItem key={c.name} value={c.name}>
                  {c.name}
                </SelectItem>
              ))}
              <SelectItem value={OTHER_COUNTRY}>{OTHER_COUNTRY}</SelectItem>
            </SelectContent>
          </Select>
          {otherCountry && <Input aria-label="Naziv države" placeholder={ADDRESS_FORMAT.country} className="mt-2" {...form.register('family.country')} />}
        </Field>
      </div>
      <p className="text-sm">
        <span className="text-muted-foreground">Na računu: </span>
        {normalized ? (
          <span className="font-medium">{addressLine(normalized)}</span>
        ) : incomplete && allowIncomplete ? (
          <span className="font-medium text-destructive">{addressLine(typed) || 'bez adrese'} — adresa nepotpuna, dopunite poštanski broj i mjesto</span>
        ) : (
          <span className="text-muted-foreground">upišite ulicu i broj, poštanski broj i mjesto</span>
        )}
      </p>
    </fieldset>
  );
}
