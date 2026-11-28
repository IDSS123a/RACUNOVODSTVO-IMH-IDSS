import { useCallback, useMemo, useState } from 'react';
import { ListChecksIcon, PlusIcon, SearchIcon } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/feedback';
import { FormDialog } from '@/components/form-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { SchoolYear } from '@/features/price-lists/types';
import { useAsyncResult } from '@/lib/use-async-result';
import { useBackStep } from '@/features/shell/back-step';
import { loadAllFamilyDetails, saveFamilyWithGuardians } from '../actions';
import { familyDuplicates } from '../duplicates';
import { confirmNotDuplicate } from '../repository';
import { useDuplicateGuard } from './DuplicateDialog';
import { listFamilies } from '../repository';
import type { Family } from '../types';
import { BulkEnrolmentDialog } from './BulkEnrolmentDialog';
import { FamilyDetailView } from './FamilyDetailView';
import { newGuardian } from '../factories';
import { FamilyForm } from './FamilyForm';

/** Families list with search; opens the family detail view. */
export function FamiliesPage({ defaultYear, initialFamilyId = null }: { defaultYear: SchoolYear; initialFamilyId?: string | null }): React.JSX.Element {
  const loadFamilies = useCallback(() => listFamilies(), []);
  const families = useAsyncResult(loadFamilies);
  const [query, setQuery] = useState('');
  // a family opened from elsewhere (e.g. „Porodice s nepotpunom adresom“ in „Za provjeru“) opens directly
  const [selected, setSelected] = useState<string | null>(initialFamilyId);
  const [duplicateDialog, askDuplicate] = useDuplicateGuard();
  const [creating, setCreating] = useState<Family | null>(null);
  // a family just created opens with the form for its first child (Director, 2026-11-21: fewest steps)
  const [firstChildOf, setFirstChildOf] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const reloadFamilies = families.reload;
  const closeFamily = useCallback(() => {
    setSelected(null);
    setFirstChildOf(null);
    reloadFamilies();
  }, [reloadFamilies]);
  // the one „Nazad“ on top goes from an open family to this list (Director, 2026-11-28)
  // a family opened from „Za provjeru“ goes straight back there (the page's own back route)
  useBackStep(useMemo(() => (selected && selected !== initialFamilyId ? { label: 'na spisak porodica', go: closeFamily } : null), [selected, initialFamilyId, closeFamily]));

  const visible = useMemo(() => {
    if (families.state.status !== 'ready') return [];
    const needle = query.trim().toLocaleLowerCase('bs');
    return families.state.data.filter(
      (f) => needle === '' || f.displayName.toLocaleLowerCase('bs').includes(needle) || (f.payerName ?? '').toLocaleLowerCase('bs').includes(needle),
    );
  }, [families.state, query]);

  if (selected) {
    return (
      <FamilyDetailView
        key={selected}
        onOpenFamily={(id) => {
          setFirstChildOf(null);
          setSelected(id);
        }}
        familyId={selected}
        defaultYear={defaultYear}
        startWithNewChild={firstChildOf}
        onBack={closeFamily}
      />
    );
  }

  return (
    <div className="grid gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Porodice</h1>
          <p className="text-sm text-muted-foreground">Roditelji, djeca i upisi u IMH i IDSS.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setBulk(true)}>
            <ListChecksIcon aria-hidden /> Dopuna podataka o djeci
          </Button>
          <Button onClick={() => setCreating({ id: crypto.randomUUID(), displayName: '', address: '', street: '', postalCode: '', place: '', country: '' })}>
            <PlusIcon aria-hidden /> Nova porodica
          </Button>
        </div>
      </header>
      <BulkEnrolmentDialog open={bulk} onOpenChange={setBulk} schoolYear={defaultYear} onSaved={families.reload} />

      <div className="relative max-w-sm">
        <SearchIcon className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden />
        <Input aria-label="Pretraga porodica" placeholder="Traži po porodici ili kupcu…" className="pl-8" value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>

      {families.state.status === 'loading' && <LoadingBlock />}
      {families.state.status === 'error' && <ErrorBlock message={families.state.error} onRetry={families.reload} />}
      {families.state.status === 'ready' && visible.length === 0 && (
        <EmptyBlock message={families.state.data.length === 0 ? 'Još nema porodica. Dodajte prvu porodicu.' : 'Nijedna porodica ne odgovara pretrazi.'} />
      )}
      {visible.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Porodica</TableHead>
              <TableHead>Kupac na računu</TableHead>
              <TableHead className="text-right">Djece</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((family) => (
              <TableRow key={family.id} className="cursor-pointer" onClick={() => setSelected(family.id)}>
                <TableCell className="font-medium">
                  <button type="button" className="text-left hover:underline" onClick={() => setSelected(family.id)}>
                    {family.displayName}
                  </button>
                </TableCell>
                <TableCell>{family.payerName ?? '—'}</TableCell>
                <TableCell className="text-right tabular-nums">{family.childCount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      {duplicateDialog}
      <FormDialog open={creating !== null} onOpenChange={(open) => !open && setCreating(null)} title="Nova porodica" wide>
        {creating && (
          <FamilyForm
            family={creating}
            guardians={[newGuardian(creating.id, true)]}
            submitLabel="Sačuvaj porodicu"
            onSubmit={async (family, guardians) => {
              // possible duplicate (SPEC §B): warn, the operator decides; never merged automatically
              const all = await loadAllFamilyDetails();
              if (!all.success) return void toast.error(all.error);
              const similar = familyDuplicates({ family, guardians }, all.data);
              if (similar.length > 0) {
                const answer = await askDuplicate(similar, 'Nova porodica');
                if (answer.kind === 'back') return;
                if (answer.kind === 'open') {
                  setCreating(null);
                  setSelected(answer.familyId);
                  return;
                }
              }
              const result = await saveFamilyWithGuardians(family, guardians);
              if (!result.success) return void toast.error(result.error);
              if (similar.length > 0) await confirmNotDuplicate('family', family.id, similar.map((m) => m.familyId));
              toast.success('Porodica je sačuvana. Unesite dijete.');
              setCreating(null);
              setFirstChildOf(family.displayName);
              setSelected(family.id);
            }}
          />
        )}
      </FormDialog>
    </div>
  );
}
