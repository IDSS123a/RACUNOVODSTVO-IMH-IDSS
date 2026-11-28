import { describe, expect, it } from 'vitest';
import { buildCorrection, correctionStart, replacementNote, withRepricedLines } from './correction';
import type { InvoiceDetail } from './repository';

const CHILD = '00000000-0000-4000-8000-000000000002';
const FAMILY = '00000000-0000-4000-8000-000000000001';
const NEW = '00000000-0000-4000-8000-000000000009';

// invented names only (BR-22)
function detail(kind: InvoiceDetail['invoice']['kind'] = 'MONTHLY'): InvoiceDetail {
  const tuition = { itemCode: 'TUITION', description: 'Školarina', childId: CHILD, enrolmentId: 'e1', program: 'PRESCHOOLERS' as const, listAmount: 50000, boardDecisionId: null, amount: 50000, quantity: 1, unit: null };
  const trip = { itemCode: 'OTHER', description: 'Izlet', childId: CHILD, enrolmentId: 'e1', program: 'PRESCHOOLERS' as const, listAmount: 2000, boardDecisionId: null, amount: 2000, quantity: 1, unit: 'kom' };
  return {
    invoice: {
      id: 'i1', number: 'IMH-123/26', entity: 'IMH', kind, familyId: FAMILY, familyName: 'Demo', childId: CHILD, childName: 'Ana Demo', source: 'APP',
      buyerName: 'Amra Demo', buyerAddress: 'Buka 13, 71000 Sarajevo', issueDate: '2026-11-01', dueDate: '2026-11-10', periodFrom: '2026-11-01', periodTo: '2026-11-30',
      total: 52000, paid: 52000, status: 'ISSUED', credited: 0, creditsInvoiceId: null, reason: 'Odluka 1/26',
    },
    lines: [tuition, trip],
    payments: [],
    creditNotes: [],
    creditedLines: [],
  };
}

describe('„Ispravi fakturu“ (specs/correct-invoice)', () => {
  it('starts from a copy dated today; the due date keeps its distance', () => {
    const start = correctionStart(detail(), '2026-11-28');
    expect(start).toMatchObject({ buyerName: 'Amra Demo', issueDate: '2026-11-28', dueDate: '2026-12-07', transferPayments: true, repriced: false });
    expect(start.lines.map((l) => [l.priceList, l.keep, l.unitPrice])).toEqual([[true, true, '500,00'], [false, true, '20,00']]);
  });

  it('nothing changed and no reason: refused with the reasons', () => {
    const result = buildCorrection(detail(), correctionStart(detail(), '2026-11-28'), NEW);
    expect(result.draft).toBeNull();
    expect(result.errors[0]).toContain('razlog ispravke');
    const same = buildCorrection(detail(), { ...correctionStart(detail(), '2026-11-28'), reason: 'provjera', issueDate: '2026-11-01', dueDate: '2026-11-10' }, NEW);
    expect(same.errors).toEqual(['Ništa nije izmijenjeno — ispravljena faktura bila bi ista kao stara.']);
  });

  it('a new buyer, a removed price-list line and an edited line outside the price list', () => {
    const start = correctionStart(detail(), '2026-11-28');
    const input = {
      ...start,
      reason: 'pogrešan kupac',
      buyerName: 'Edin Demo',
      lines: [{ ...start.lines[0]!, keep: false }, { ...start.lines[1]!, quantity: '2', unitPrice: '25' }],
    };
    const result = buildCorrection(detail(), input, NEW);
    expect(result.errors).toEqual([]);
    expect(result.draft).toMatchObject({ id: NEW, buyerName: 'Edin Demo', total: 5000, periodFrom: '2026-11-01', kind: 'MONTHLY' });
    expect(result.draft?.lines).toEqual([expect.objectContaining({ itemCode: 'OTHER', description: 'Izlet', quantity: 2, amount: 5000, enrolmentId: 'e1', program: 'PRESCHOOLERS' })]);
    expect(result.changes).toEqual([
      'Uklonjena stavka „Školarina“ (500,00 KM).',
      'Stavka „Izlet“ (20,00 KM) → „Izlet“ (50,00 KM).',
      'Kupac: „Amra Demo“ → „Edin Demo“.',
      'Rok plaćanja: 10.11.2026. → 07.12.2026.',
      'Ukupno: 520,00 KM → 50,00 KM.',
    ]);
  });

  it('a kept price-list line is sent exactly as issued; a date before the old invoice is refused', () => {
    const start = correctionStart(detail(), '2026-11-28');
    const result = buildCorrection(detail(), { ...start, reason: 'adresa', buyerAddress: 'Ulica Demo 2, 71000 Sarajevo' }, NEW);
    expect(result.draft?.lines[0]).toEqual(detail().lines[0]);
    expect(buildCorrection(detail(), { ...start, reason: 'x', buyerName: 'B', issueDate: '2026-10-01' }, NEW).errors.join(' ')).toContain('ne može biti prije 01.11.2026.');
  });

  it('„Preračunaj po cjenovniku“ replaces the price-list lines and is said in the review', () => {
    const repricedLine = { ...detail().lines[0]!, itemCode: 'TUITION' as const, amount: 45000, listAmount: 50000, boardDecisionId: 'd1' };
    const input = { ...withRepricedLines(correctionStart(detail(), '2026-11-28'), [repricedLine]), reason: 'popust odbora' };
    const result = buildCorrection(detail(), input, NEW);
    expect(input.repriced).toBe(true);
    expect(result.draft?.lines.map((l) => l.amount)).toEqual([45000, 2000]);
    expect(result.changes).toContain('Stavke po cjenovniku preračunate: 500,00 KM → 450,00 KM.');
  });

  it('a line outside the price list on a monthly invoice needs the basis and a unit (C-13, 2026-11-28)', () => {
    const noBasis = { ...detail(), invoice: { ...detail().invoice, reason: '' }, lines: [detail().lines[0]!] };
    const start = correctionStart(noBasis, '2026-11-28');
    const added = { ...start, reason: 'dodatak', lines: [...start.lines, { position: null, priceList: false, keep: true, description: 'Izlet', quantity: '1', unitPrice: '1', unit: '' }] };
    expect(buildCorrection(noBasis, added, NEW).errors).toEqual([
      'Upišite osnov za uslugu van cjenovnika (odluka, ugovor, obavijest …).',
      'Red 2: upišite jedinicu mjere (npr. kom, srv, sedm.).',
    ]);
    const fixed = buildCorrection(noBasis, { ...added, basis: 'Obavijest 3/26', lines: [...start.lines, { ...added.lines[1]!, unit: 'kom' }] }, NEW);
    expect(fixed.draft).toMatchObject({ reason: 'Obavijest 3/26', total: 50100 });
  });

  it('a manual invoice needs its basis', () => {
    const start = correctionStart(detail('OTHER'), '2026-11-28');
    expect(buildCorrection(detail('OTHER'), { ...start, reason: 'x', basis: ' ', buyerName: 'B' }, NEW).errors).toContain('Upišite osnov za uslugu van cjenovnika (odluka, ugovor, obavijest …).');
  });

  it('the note of a corrected invoice (P2)', () => {
    expect(replacementNote({ correctsNumber: 'IMH-123/26', correctsCreditNumber: 'IMH-KO-004/26' })).toBe('Ova faktura zamjenjuje fakturu IMH-123/26 (knjižno odobrenje IMH-KO-004/26).');
    expect(replacementNote({ correctsNumber: null })).toBeNull();
  });
});
