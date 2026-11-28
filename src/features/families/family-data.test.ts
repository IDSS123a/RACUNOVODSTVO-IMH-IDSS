import { describe, expect, it } from 'vitest';
import type { InvoiceDetail, PrepaymentRow } from '@/features/invoices/repository';
import { familyDataFileName, familyDataSections } from './family-data';
import type { FamilyDetail } from './types';

const F = '00000000-0000-4000-8000-000000000001';
const C = '00000000-0000-4000-8000-000000000002';

// invented data only (BR-22)
const detail: FamilyDetail = {
  family: { id: F, displayName: 'Demo', address: 'Buka 13, 71000 Sarajevo', street: 'Buka 13', postalCode: '71000', place: 'Sarajevo', country: 'Bosna i Hercegovina' },
  guardians: [{ id: 'g', familyId: F, fullName: 'Amra Demo', role: 'MOTHER', email: 'amra@demo.ba', phone: '+387 61 123 456', iban: 'BA39 1990 4900 5848 7943', isPayer: true }],
  children: [{ id: C, familyId: F, firstName: 'Ana', lastName: 'Demo', dateOfBirth: '2022-03-04', residency: 'DOMESTIC', citizenBih: true, residenceKs: true, importReview: false }],
  enrolments: [{ id: 'e', childId: C, program: 'PRESCHOOLERS', schoolYear: '2026/2027', startsOn: '2026-09-01', endsOn: null, status: 'ACTIVE' }],
};

const invoice: InvoiceDetail = {
  invoice: {
    id: 'i', number: 'IMH-1/26', entity: 'IMH', kind: 'MONTHLY', familyId: F, familyName: 'Demo', childId: C, childName: 'Ana Demo', source: 'APP',
    buyerName: 'Amra Demo', buyerAddress: 'Buka 13, 71000 Sarajevo', issueDate: '2026-11-01', dueDate: '2026-11-10', periodFrom: '2026-11-01', periodTo: '2026-11-30',
    total: 50000, paid: 20000, status: 'ISSUED', credited: 0, creditsInvoiceId: null, reason: '',
  },
  lines: [{ itemCode: 'TUITION', description: 'Školarina', childId: C, enrolmentId: 'e', program: 'PRESCHOOLERS', listAmount: 50000, boardDecisionId: null, amount: 50000, quantity: 1, unit: null }],
  payments: [{ id: 'p', invoiceId: 'i', paidOn: '2026-11-05', amount: 20000, payerName: 'Baka Demo', payerRelation: 'baka', reference: 'R1', note: '' }],
  creditNotes: [],
  creditedLines: [],
};

const prepayment: PrepaymentRow = {
  id: 'pp', entity: 'IMH', childId: C, paidOn: '2026-10-01', amount: 10000, payerName: 'Amra Demo', payerRelation: 'majka', reference: '', note: '', reversedOn: null, reversalReason: null, remaining: 10000, uses: [],
};

describe('„Izvoz podataka porodice“ (specs/gdpr G4)', () => {
  const sections = familyDataSections(detail, [invoice], [prepayment]);
  const flat = JSON.stringify(sections);

  it('has every section, each with a header row', () => {
    expect(sections.map((s) => s.title)).toEqual(['Porodica', 'Roditelji i staratelji', 'Djeca', 'Upisi', 'Računi', 'Stavke računa', 'Uplate', 'Uplate bez računa']);
    expect(sections.every((s) => s.rows.length >= 1)).toBe(true);
  });

  it('contains every personal datum the application keeps about the family', () => {
    for (const value of ['Buka 13', '71000', 'Sarajevo', 'Amra Demo', 'amra@demo.ba', '+387 61 123 456', 'BA39 1990 4900 5848 7943', 'Ana', '04.03.2022.', 'IMH-1/26', 'Školarina', 'Baka Demo', 'baka', 'R1']) {
      expect(flat, value).toContain(value);
    }
  });

  it('one row per guardian, child, enrolment, invoice, line, payment and prepayment', () => {
    expect(sections.map((s) => s.rows.length - 1)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it('the file name carries no name', () => {
    expect(familyDataFileName('2026-11-29', 'pdf')).toBe('Podaci_porodice_2026-11-29.pdf');
  });
});
