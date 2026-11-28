import { useEffect, useState } from 'react';
import { FileDownIcon } from 'lucide-react';
import { toast } from 'sonner';
import { FormDialog } from '@/components/form-dialog';
import { Button } from '@/components/ui/button';
import { PROGRAM_ENTITY, type LegalEntityCode } from '@/features/price-lists/types';
import { formatDate } from '@/lib/format';
import { anonymiseFamily, familyAnonymisableFrom } from '../repository';
import type { FamilyDetail } from '../types';

/**
 * „Izvoz podataka porodice…“ (specs/gdpr G4; Director, 2026-11-28): all the family's data as XLSX for the records or as
 * a PDF on the letterhead of the chosen institution for the parent.
 */
export function FamilyDataExport({ detail, onChanged }: { detail: FamilyDetail; onChanged: () => void }): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const entities = [...new Set(detail.enrolments.map((e) => PROGRAM_ENTITY[e.program]))];
  const [entity, setEntity] = useState<LegalEntityCode>(entities[0] ?? 'IMH');
  const [busy, setBusy] = useState(false);
  // „Anonimiziraj porodicu“: only 20 years after the newest invoice (G2); the children stay (G3)
  const [from, setFrom] = useState<string | null | undefined>(undefined);
  const [understood, setUnderstood] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    void (async () => {
      const result = await familyAnonymisableFrom(detail.family.id);
      if (alive) setFrom(result.success ? result.data : null);
    })();
    return () => {
      alive = false;
    };
  }, [open, detail.family.id]);

  async function anonymise(): Promise<void> {
    setBusy(true);
    try {
      const result = await anonymiseFamily(detail.family.id, today);
      if (!result.success) return void toast.error(result.error);
      toast.success('Porodica je anonimizirana. Iznosi, brojevi računa i podaci djece su ostali.');
      setOpen(false);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function run(format: 'xlsx' | 'pdf'): Promise<void> {
    setBusy(true);
    try {
      const { exportFamilyData } = await import('@/features/invoices/pdf-actions');
      const saved = await exportFamilyData(detail.family.id, format, entity);
      if (!saved.success) toast.error(saved.error);
      else if (saved.data) {
        toast.success(`Sačuvano: ${saved.data}`);
        setOpen(false);
      } else toast.info('Spremanje otkazano — dokument nije sačuvan.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileDownIcon aria-hidden /> Izvoz podataka porodice…
      </Button>
      <FormDialog open={open} onOpenChange={setOpen} title="Izvoz podataka porodice" description="Sve što aplikacija zna o ovoj porodici: roditelji, djeca, upisi, računi, uplate i uplate bez računa.">
        <div className="grid gap-4 text-sm">
          <fieldset className="grid gap-2">
            <legend className="mb-1 font-medium">Memorandum za PDF</legend>
            <div className="flex gap-4">
              {(['IMH', 'IDSS'] as const).map((code) => (
                <label key={code} className="flex items-center gap-2">
                  <input type="radio" name="family-data-entity" className="size-4" checked={entity === code} onChange={() => setEntity(code)} />
                  {code}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void run('pdf')}>
              PDF za roditelja
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void run('xlsx')}>
              XLSX za evidenciju
            </Button>
          </div>
          <p className="text-muted-foreground">Izvoz se upisuje u „Dnevnik izmjena“.</p>

          <section aria-labelledby="anonymise-title" className="grid gap-2 border-t pt-4">
            <h3 id="anonymise-title" className="font-medium">Anonimizacija (nakon roka čuvanja)</h3>
            {from === undefined && <p className="text-muted-foreground">Provjeravam rok čuvanja…</p>}
            {from === null && <p className="text-muted-foreground">Porodica nema računa — ako je treba ukloniti, koristite „Obriši“.</p>}
            {from && today < from && (
              <p className="text-muted-foreground">
                Računi se čuvaju 20 godina. Anonimizacija ove porodice moguća je od {formatDate(from)}.
              </p>
            )}
            {from && today >= from && (
              <>
                <p>
                  Imena, kontakti i IBAN roditelja, ulica i imena kupca i uplatioca na računima postaju „Anonimizirano“. Iznosi, brojevi računa, datumi i podaci djece ostaju. Ovo se ne može vratiti.
                </p>
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="size-4" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
                  Razumijem da se anonimizacija ne može vratiti
                </label>
                <div>
                  <Button variant="destructive" disabled={busy || !understood} onClick={() => void anonymise()}>
                    Anonimiziraj porodicu
                  </Button>
                </div>
              </>
            )}
          </section>
        </div>
      </FormDialog>
    </>
  );
}
