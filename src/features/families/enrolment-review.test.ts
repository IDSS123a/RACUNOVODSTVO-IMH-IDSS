import { describe, expect, it } from 'vitest';
import { PRICE_LIST_SEED } from '@/features/price-lists/seed';
import { enrolmentReview } from './enrolment-review';
import type { Enrolment, FamilyDetail } from './types';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const FAMILY = id(1);

function enrolment(n: number, childId: string, program: Enrolment['program'], schoolYear = '2026/2027', status: Enrolment['status'] = 'AWAITING_ENROLMENT_PAYMENT'): Enrolment {
  return { id: id(n), childId, program, schoolYear, startsOn: `${schoolYear.slice(0, 4)}-09-01`, endsOn: null, status };
}

function family(enrolments: Enrolment[], over: Partial<FamilyDetail> = {}): FamilyDetail {
  return {
    family: { id: FAMILY, displayName: 'Begović', address: 'Ulica Demo 1, 71000 Sarajevo', street: '', postalCode: '', place: '', country: '' },
    guardians: [{ id: id(2), familyId: FAMILY, fullName: 'Amra Begović', role: 'MOTHER', email: '', phone: '', iban: '', isPayer: true }],
    children: [
      { id: id(10), familyId: FAMILY, firstName: 'Amir', lastName: 'Begović', dateOfBirth: '2022-06-01', residency: 'DOMESTIC', citizenBih: true, residenceKs: true, importReview: false },
      { id: id(11), familyId: FAMILY, firstName: 'Lana', lastName: 'Begović', dateOfBirth: '2024-01-01', residency: 'DOMESTIC', citizenBih: true, residenceKs: true, importReview: false },
      { id: id(12), familyId: FAMILY, firstName: 'Tarik', lastName: 'Begović', dateOfBirth: '2019-03-01', residency: 'DOMESTIC', citizenBih: true, residenceKs: true, importReview: false },
    ],
    enrolments,
    ...over,
  };
}

const TODAY = '2026-08-01';

describe('„Pregled prije spremanja novog upisa“ (SPEC registration-validation §C)', () => {
  it('a first IMH child: the age on the first day, the buyer, the full tuition and the one-time items', () => {
    const fresh = enrolment(20, id(10), 'PRESCHOOLERS');
    const review = enrolmentReview(family([]), fresh, PRICE_LIST_SEED, null, TODAY);
    expect(review.childName).toBe('Amir Begović');
    expect(review.ageAtStart).toBe('4 god. i 3 mj.');
    expect(review.entity).toBe('IMH');
    expect(review.buyer).toEqual({ name: 'Amra Begović', address: 'Ulica Demo 1, 71000 Sarajevo' });
    expect(review.buyerProblems).toEqual([]);
    expect(review.tuition).toMatchObject({ ok: true, tier: 'FIRST', basis: 'MONTHLY' });
    expect(review.oneTime.ok && review.oneTime.lines.map((l) => l.label)).toEqual(['Upisnina', 'Participacija za potrošni materijal', 'Depozit']);
    expect(review.plan).toBeNull();
    expect(review.ageWarning).toBeNull();
  });

  it('a younger sibling in IMH pays the discounted tuition, the same as the invoice will', () => {
    const older = enrolment(20, id(10), 'PRESCHOOLERS', '2026/2027', 'ACTIVE');
    const first = enrolmentReview(family([]), enrolment(21, id(11), 'TODDLERS'), PRICE_LIST_SEED, null, TODAY);
    const second = enrolmentReview(family([older]), enrolment(21, id(11), 'TODDLERS'), PRICE_LIST_SEED, null, TODAY);
    expect(first.tuition).toMatchObject({ ok: true, tier: 'FIRST' });
    expect(second.tuition.ok && second.tuition.tier).not.toBe('FIRST');
    expect(second.tuition.ok && first.tuition.ok && second.tuition.amount < first.tuition.amount).toBe(true);
  });

  it('an IDSS pupil gets the proposed plan of 10 instalments', () => {
    const review = enrolmentReview(family([]), enrolment(22, id(12), 'PRIMARY_1_4'), PRICE_LIST_SEED, null, TODAY);
    expect(review.entity).toBe('IDSS');
    expect(review.plan).toMatchObject({ ok: true, instalments: 10 });
    expect(review.oneTime.ok && review.oneTime.notes.join(' ')).toContain('Depozit IDSS');
  });

  it('a child continuing in IMH from last year: no enrolment fee, with the reason', () => {
    const lastYear = enrolment(19, id(10), 'PRESCHOOLERS', '2025/2026', 'COMPLETED');
    const review = enrolmentReview(family([lastYear]), enrolment(20, id(10), 'PRESCHOOLERS'), PRICE_LIST_SEED, null, TODAY);
    expect(review.oneTime.ok && review.oneTime.lines.map((l) => l.label)).toEqual(['Participacija za potrošni materijal']);
    expect(review.oneTime.ok && review.oneTime.notes[0]).toContain('Upisnina se ne naplaćuje');
  });

  it('a family without a buyer or an address is said in red; the rest of the review still shows', () => {
    const detail = family([], { guardians: [], family: { id: FAMILY, displayName: 'Begović', address: '', street: '', postalCode: '', place: '', country: '' } });
    const review = enrolmentReview(detail, enrolment(20, id(10), 'PRESCHOOLERS'), PRICE_LIST_SEED, null, TODAY);
    expect(review.buyer).toBeNull();
    expect(review.buyerProblems).toHaveLength(2);
    expect(review.tuition.ok).toBe(true);
    expect(review.oneTime.ok).toBe(false); // the invoice needs a buyer
  });

  it('a school year without prices: that part in red, the others still computed', () => {
    const review = enrolmentReview(family([]), enrolment(20, id(10), 'PRESCHOOLERS', '2031/2032'), PRICE_LIST_SEED, null, '2031-08-01');
    expect(review.tuition.ok).toBe(false);
    expect(review.oneTime.ok).toBe(false);
    expect(review.ageAtStart).toBe('9 god. i 3 mj.');
  });

  it('an age outside the usual one is shown as a warning (DL-P038)', () => {
    const review = enrolmentReview(family([]), enrolment(20, id(11), 'PRIMARY_5_9'), PRICE_LIST_SEED, null, TODAY);
    expect(review.ageWarning).toContain('uobičajeno je 10–14 god.');
  });

  it('a second active enrolment in the same institution never crashes the review; the form refuses it (2026-11-28)', async () => {
    const { activeClash } = await import('./domain');
    const existing = enrolment(22, id(12), 'PRIMARY_1_4', '2026/2027', 'ACTIVE');
    const second = enrolment(23, id(12), 'PRIMARY_5_9');
    const review = enrolmentReview(family([existing]), second, PRICE_LIST_SEED, null, TODAY);
    expect(review.tuition.ok).toBe(false);
    expect(activeClash(second, [existing])).toContain('već ima aktivan upis u IDSS za 2026/2027 (Osnovna škola I–IV)');
    expect(activeClash(second, [{ ...existing, status: 'WITHDRAWN' }])).toBeNull();
  });
});
