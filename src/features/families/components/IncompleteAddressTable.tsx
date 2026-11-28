import { useEffect, useMemo, useState } from 'react';
import { ChevronDownIcon, ChevronUpIcon, MapPinIcon, SaveIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { addressLine, HOME_COUNTRY, normalizePlace, normalizePostalCode, normalizeStreet, postalCodeMessage } from '@/lib/validation/address';
import { completeFamilyAddress, listFamilies } from '../repository';
import type { FamilySummary } from '../types';

/** The quick fill of a row (Director, 2026-11-28: „Tabela s dugmetom“); the operator still saves each row. */
const QUICK = { postalCode: '71000', place: 'Sarajevo' } as const;

/**
 * „Porodice s nepotpunom adresom“ in „Za provjeru“ (specs/registration-validation §D). Most addresses imported from
 * the old workbook are only „Ulica i broj“. Each row is completed in place — postal code and place, or the button
 * „71000 Sarajevo“ — and saved by the operator, one family at a time (never all at once, never guessed). A saved row
 * leaves the table; the change is written to „Dnevnik izmjena“. A foreign address is completed on the family card.
 */
export function IncompleteAddressTable({ onOpenFamily, onChanged }: { onOpenFamily?: ((familyId: string) => void) | undefined; onChanged?: (() => void) | undefined }): React.JSX.Element | null {
  const [families, setFamilies] = useState<FamilySummary[] | null>(null);
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      const result = await listFamilies();
      if (!alive) return;
      if (result.success) setFamilies(result.data.filter((f) => f.addressIncomplete));
      else toast.error(result.error);
    })();
    return () => {
      alive = false;
    };
  }, []);

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('bs');
    return (families ?? []).filter(
      (f) => needle === '' || [f.displayName, f.payerName ?? '', f.street].some((text) => text.toLocaleLowerCase('bs').includes(needle)),
    );
  }, [families, query]);

  if (!families || families.length === 0) return null;
  return (
    <section aria-labelledby="incomplete-address-title" className="grid gap-3 rounded-xl border border-amber-300 bg-amber-50/60 p-4 dark:border-amber-800 dark:bg-amber-950/30">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="incomplete-address-title" className="flex items-center gap-2 text-xl font-semibold tracking-tight">
            <MapPinIcon aria-hidden className="size-5" /> Porodice s nepotpunom adresom ({families.length})
          </h2>
          <p className="text-sm text-muted-foreground">
            Upišite poštanski broj i mjesto, ili kliknite „71000 Sarajevo“, pa „Spremi“. Svaki red spremate vi; spremljeni red nestaje iz tabele. Stranu adresu dopunite na kartici porodice (klik na naziv).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {open && <Input aria-label="Traži porodicu" placeholder="Traži porodicu, kupca ili ulicu…" className="w-72" value={query} onChange={(e) => setQuery(e.target.value)} />}
          <Button variant="outline" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
            {open ? <ChevronUpIcon aria-hidden /> : <ChevronDownIcon aria-hidden />} {open ? 'Sakrij tabelu' : 'Prikaži tabelu'}
          </Button>
        </div>
      </div>
      {open && (
        <div className="max-h-[65vh] overflow-auto rounded-lg border bg-background">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead>Porodica</TableHead>
                <TableHead>Kupac na računu</TableHead>
                <TableHead className="w-[28%]">Ulica i broj</TableHead>
                <TableHead className="w-32">Poštanski broj</TableHead>
                <TableHead className="w-48">Mjesto</TableHead>
                <TableHead className="text-right">Dopuna</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((family) => (
                <AddressRow
                  key={family.id}
                  family={family}
                  onOpenFamily={onOpenFamily}
                  onSaved={() => {
                    setFamilies((current) => (current ?? []).filter((f) => f.id !== family.id));
                    onChanged?.();
                  }}
                />
              ))}
              {visible.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="text-sm text-muted-foreground">
                    Nijedna porodica ne odgovara pretrazi.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
}

function AddressRow({
  family,
  onOpenFamily,
  onSaved,
}: {
  family: FamilySummary;
  onOpenFamily?: ((familyId: string) => void) | undefined;
  onSaved: () => void;
}): React.JSX.Element {
  const [street, setStreet] = useState(family.street);
  const [postalCode, setPostalCode] = useState('');
  const [place, setPlace] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);

  const parts = { street: normalizeStreet(street), postalCode: normalizePostalCode(postalCode, HOME_COUNTRY), place: normalizePlace(place) };
  const errors = [
    !parts.street && 'ulica i kućni broj ili „bb“',
    !parts.postalCode && postalCodeMessage(HOME_COUNTRY),
    !parts.place && 'mjesto, samo slovima',
  ].filter(Boolean);

  async function save(): Promise<void> {
    setTried(true);
    if (!parts.street || !parts.postalCode || !parts.place) return;
    setBusy(true);
    try {
      const complete = { street: parts.street, postalCode: parts.postalCode, place: parts.place, country: HOME_COUNTRY };
      const result = await completeFamilyAddress(family.id, complete);
      if (!result.success) return void toast.error(result.error);
      toast.success(`Adresa porodice ${family.displayName} je dopunjena: ${addressLine(complete)}.`);
      onSaved();
    } finally {
      setBusy(false);
    }
  }

  const invalid = tried && errors.length > 0;
  return (
    <TableRow>
      <TableCell>
        <Button variant="link" className="h-auto p-0 font-medium" onClick={() => onOpenFamily?.(family.id)}>
          {family.displayName}
        </Button>
      </TableCell>
      <TableCell className="text-sm">{family.payerName ?? '—'}</TableCell>
      <TableCell>
        <Input aria-label={`Ulica i broj, porodica ${family.displayName}`} value={street} onChange={(e) => setStreet(e.target.value)} aria-invalid={tried && !parts.street} />
      </TableCell>
      <TableCell>
        <Input aria-label={`Poštanski broj, porodica ${family.displayName}`} inputMode="numeric" value={postalCode} onChange={(e) => setPostalCode(e.target.value)} aria-invalid={tried && !parts.postalCode} />
      </TableCell>
      <TableCell>
        <Input aria-label={`Mjesto, porodica ${family.displayName}`} value={place} onChange={(e) => setPlace(e.target.value)} aria-invalid={tried && !parts.place} />
      </TableCell>
      <TableCell className="text-right">
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setPostalCode(QUICK.postalCode);
              setPlace(QUICK.place);
            }}
          >
            71000 Sarajevo
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void save()}>
            <SaveIcon aria-hidden /> Spremi
          </Button>
        </div>
        {invalid && <p className="mt-1 text-xs text-destructive">Provjerite: {errors.join('; ')}.</p>}
      </TableCell>
    </TableRow>
  );
}
