import { formatKM } from '@/features/billing/money';
import type { InvoiceDetail, PrepaymentRow } from '@/features/invoices/repository';
import { PROGRAM_LABEL } from '@/features/price-lists/types';
import { formatDate } from '@/lib/format';
import type { Cell } from '@/lib/export/xlsx';
import { ROLE_LABEL, STATUS_LABEL, type FamilyDetail } from './types';

/**
 * „Izvoz podataka porodice…“ (specs/gdpr G4; Director, 2026-11-28): everything the application knows about one family,
 * as sections with a header row. The same sections become the sheets of the XLSX and the tables of the PDF for the
 * parent (one definition, M-7).
 */
export interface DataSection {
  readonly title: string;
  readonly rows: ReadonlyArray<ReadonlyArray<Cell>>;
}

const date = (iso: string | null): string => (iso ? formatDate(iso) : '');
const km = (fenings: number): string => formatKM(fenings);
const yes = (value: boolean): string => (value ? 'da' : 'ne');

export function familyDataSections(detail: FamilyDetail, invoices: ReadonlyArray<InvoiceDetail>, prepayments: ReadonlyArray<PrepaymentRow>): DataSection[] {
  const { family } = detail;
  const childName = (id: string): string => {
    const child = detail.children.find((c) => c.id === id);
    return child ? `${child.firstName} ${child.lastName}` : '';
  };
  const sorted = [...invoices].sort((a, b) => a.invoice.issueDate.localeCompare(b.invoice.issueDate) || a.invoice.number.localeCompare(b.invoice.number));
  return [
    {
      title: 'Porodica',
      rows: [
        ['Porodica', 'Adresa (na računu)', 'Ulica i broj', 'Poštanski broj', 'Mjesto', 'Država'],
        [family.displayName, family.address, family.street, family.postalCode, family.place, family.country],
      ],
    },
    {
      title: 'Roditelji i staratelji',
      rows: [
        ['Ime i prezime', 'Uloga', 'Kupac na računu', 'E-mail', 'Telefon', 'IBAN'],
        ...detail.guardians.map((g) => [g.fullName, ROLE_LABEL[g.role], yes(g.isPayer), g.email, g.phone, g.iban]),
      ],
    },
    {
      title: 'Djeca',
      rows: [
        ['Ime', 'Prezime', 'Datum rođenja', 'Domaći / strani', 'Državljanin BiH', 'Prebivalište u KS'],
        ...detail.children.map((c) => [c.firstName, c.lastName, date(c.dateOfBirth), c.residency === 'DOMESTIC' ? 'domaći' : 'strani', yes(c.citizenBih), yes(c.residenceKs)]),
      ],
    },
    {
      title: 'Upisi',
      rows: [
        ['Dijete', 'Program', 'Školska godina', 'Početak', 'Kraj', 'Status', 'Starost potvrđena'],
        ...detail.enrolments.map((e) => [childName(e.childId), PROGRAM_LABEL[e.program], e.schoolYear, date(e.startsOn), date(e.endsOn), STATUS_LABEL[e.status], date(e.ageConfirmedOn ?? null)]),
      ],
    },
    {
      title: 'Računi',
      rows: [
        ['Broj', 'Vrsta', 'Datum', 'Rok', 'Dijete', 'Kupac', 'Adresa kupca', 'Iznos', 'Uplaćeno', 'Status'],
        ...sorted.map(({ invoice: i }) => [
          i.number,
          i.kind === 'CREDIT_NOTE' ? 'knjižno odobrenje' : 'faktura',
          date(i.issueDate),
          date(i.dueDate),
          i.childName,
          i.buyerName,
          i.buyerAddress,
          km(i.total),
          i.kind === 'CREDIT_NOTE' ? '' : km(i.paid),
          i.status === 'CANCELLED' ? 'stornirana' : 'izdata',
        ]),
      ],
    },
    {
      title: 'Stavke računa',
      rows: [
        ['Broj računa', 'Stavka', 'Količina', 'Iznos'],
        ...sorted.flatMap(({ invoice, lines }) => lines.map((l) => [invoice.number, l.description, l.quantity, km(l.amount)])),
      ],
    },
    {
      title: 'Uplate',
      rows: [
        ['Broj računa', 'Datum', 'Iznos', 'Uplatio/la', 'Odnos prema djetetu', 'Referenca', 'Napomena', 'Stornirana'],
        ...sorted.flatMap(({ invoice, payments }) =>
          payments.map((p) => [invoice.number, date(p.paidOn), km(p.amount), p.payerName, p.payerRelation ?? '', p.reference, p.note, p.reversedOn ? `${date(p.reversedOn)}: ${p.reversalReason ?? ''}` : '']),
        ),
      ],
    },
    {
      title: 'Uplate bez računa',
      rows: [
        ['Ustanova', 'Dijete', 'Datum', 'Iznos', 'Uplatio/la', 'Odnos prema djetetu', 'Referenca', 'Napomena', 'Neiskorišteno', 'Stornirana'],
        ...prepayments.map((p) => [p.entity, childName(p.childId), date(p.paidOn), km(p.amount), p.payerName, p.payerRelation, p.reference, p.note, km(p.remaining), p.reversedOn ? `${date(p.reversedOn)}: ${p.reversalReason ?? ''}` : '']),
      ],
    },
  ];
}

/** „Podaci_porodice_<datum>.xlsx“: no name in the file name (the family is inside). */
export function familyDataFileName(today: string, extension: 'xlsx' | 'pdf'): string {
  return `Podaci_porodice_${today}.${extension}`;
}
