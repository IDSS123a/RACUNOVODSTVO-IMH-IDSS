import { describe, expect, it } from 'vitest';
import { PRICE_LIST_SEED } from '@/features/price-lists/seed';
import {
  allowedTransitions,
  buildFamilyPricing,
  canTransition,
  enrolmentProblems,
  guardianProblems,
  isValidIban,
  schoolYearBounds,
} from './domain';
import type { Child, Enrolment, Guardian } from './types';

const FAMILY = '00000000-0000-4000-8000-000000000001';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function child(n: number, dateOfBirth: string, residency: Child['residency'] = 'DOMESTIC'): Child {
  return { id: id(n), familyId: FAMILY, firstName: `Dijete${n}`, lastName: 'Test', dateOfBirth, residency, citizenBih: true, residenceKs: true, importReview: false };
}

function enrolment(n: number, childNo: number, program: Enrolment['program'], status: Enrolment['status'] = 'ACTIVE'): Enrolment {
  return { id: id(100 + n), childId: id(childNo), program, schoolYear: '2026/2027', startsOn: '2026-09-01', endsOn: null, status };
}

function guardian(n: number, isPayer: boolean, iban = ''): Guardian {
  return { id: id(200 + n), familyId: FAMILY, fullName: `Roditelj ${n}`, role: 'MOTHER', email: '', phone: '', iban, isPayer };
}

describe('IBAN (mod-97)', () => {
  it('accepts the institutions\' real IBANs and empty values', () => {
    expect(isValidIban('BA39 1990 4900 5848 7943')).toBe(true);
    expect(isValidIban('BA391994990021809884')).toBe(true);
    expect(isValidIban('')).toBe(true);
  });

  it('rejects wrong check digits, foreign formats and wrong length', () => {
    expect(isValidIban('BA38 1990 4900 5848 7943')).toBe(false);
    expect(isValidIban('DE89370400440532013000')).toBe(false);
    expect(isValidIban('BA39 1990')).toBe(false);
  });
});

describe('guardians', () => {
  it('requires exactly one payer and valid IBANs', () => {
    expect(guardianProblems([])).toHaveLength(1);
    expect(guardianProblems([guardian(1, false)])[0]).toContain('Označite roditelja koji plaća');
    expect(guardianProblems([guardian(1, true), guardian(2, true)])[0]).toContain('Samo jedan');
    expect(guardianProblems([guardian(1, true, 'BA00 0000 0000 0000 0000')])[0]).toContain('IBAN');
    expect(guardianProblems([guardian(1, true, 'BA39 1990 4900 5848 7943'), { ...guardian(2, false), role: 'FATHER' }])).toEqual([]);
  });
});

describe('enrolments', () => {
  it('derives school-year bounds', () => {
    expect(schoolYearBounds('2026/2027')).toEqual({ from: '2026-09-01', to: '2027-08-31' });
  });

  it('rejects a second active enrolment of the same child in the same entity and year', () => {
    const first = enrolment(1, 1, 'TODDLERS');
    const second = enrolment(2, 1, 'PRESCHOOLERS');
    expect(enrolmentProblems(second, [first])[0]).toContain('već ima aktivan upis u IMH');
  });

  it('allows the same child in IMH and IDSS, and a new enrolment after withdrawal', () => {
    expect(enrolmentProblems(enrolment(2, 1, 'PRIMARY_1_4'), [enrolment(1, 1, 'IDSS_PRESCHOOLERS')])).toEqual([]);
    expect(enrolmentProblems(enrolment(2, 1, 'PRESCHOOLERS'), [enrolment(1, 1, 'TODDLERS', 'WITHDRAWN')])).toEqual([]);
  });

  it('rejects start dates outside the school year and end before start', () => {
    const outside = { ...enrolment(1, 1, 'TODDLERS'), startsOn: '2026-08-31' };
    expect(enrolmentProblems(outside, [])[0]).toContain('unutar školske godine');
    const backwards = { ...enrolment(1, 1, 'TODDLERS'), startsOn: '2026-10-01', endsOn: '2026-09-15' };
    expect(enrolmentProblems(backwards, [])).toContain('Datum završetka ne može biti prije datuma početka.');
  });

  it('allows only documented status transitions', () => {
    expect(canTransition('AWAITING_ENROLMENT_PAYMENT', 'ACTIVE')).toBe(true);
    expect(canTransition('ACTIVE', 'WITHDRAWN')).toBe(false);
    expect(canTransition('WITHDRAWN', 'ACTIVE')).toBe(false);
    expect(allowedTransitions('COMPLETED')).toEqual([]);
  });
});

describe('family pricing summary (acceptance criterion)', () => {
  const children = [child(1, '2015-04-01'), child(2, '2021-02-01'), child(3, '2023-06-01')];

  it('3 children, 2 in IMH and 1 in IDSS: IMH older full, IMH younger discounted, IDSS full', () => {
    const lines = buildFamilyPricing(
      children,
      [enrolment(1, 1, 'PRIMARY_1_4'), enrolment(2, 2, 'IDSS_PRESCHOOLERS'), enrolment(3, 3, 'TODDLERS')],
      PRICE_LIST_SEED,
      '2026/2027',
    );
    const byChild = new Map(lines.map((line) => [line.childId, line]));
    expect(byChild.get(id(1))).toMatchObject({ entity: 'IDSS', tier: 'FIRST', tuition: 970000, basis: 'ANNUAL' });
    expect(byChild.get(id(2))).toMatchObject({ entity: 'IMH', tier: 'FIRST', tuition: 75000, basis: 'MONTHLY' });
    expect(byChild.get(id(3))).toMatchObject({ entity: 'IMH', tier: 'SUBSEQUENT', tuition: 57000 });
  });

  it('ignores withdrawn enrolments, so the remaining child pays full', () => {
    const lines = buildFamilyPricing(
      children,
      [enrolment(2, 2, 'PRESCHOOLERS', 'WITHDRAWN'), enrolment(3, 3, 'TODDLERS')],
      PRICE_LIST_SEED,
      '2026/2027',
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ tier: 'FIRST', tuition: 71000 });
  });

  it('uses the foreign price column for foreign children', () => {
    const lines = buildFamilyPricing([child(5, '2022-01-01', 'FOREIGN')], [enrolment(5, 5, 'TODDLERS')], PRICE_LIST_SEED, '2026/2027');
    expect(lines[0]?.tuition).toBe(81000);
  });

  it('reports a missing price instead of guessing (M-4)', () => {
    const lines = buildFamilyPricing([child(6, '2022-01-01')], [{ ...enrolment(6, 6, 'TODDLERS'), schoolYear: '2027/2028', startsOn: '2027-09-01' }], PRICE_LIST_SEED, '2027/2028');
    expect(lines[0]).toMatchObject({ tuition: null });
    expect(lines[0]?.problem).toContain('Nema cijene');
  });
});

describe('Director feedback 2026-10-21', () => {
  it('accepts IBANs typed with underscores, dashes or dots and formats them in groups of four', async () => {
    const { compactIban, formatIban } = await import('./domain');
    expect(isValidIban('BA39_1994990021809884')).toBe(true);
    expect(isValidIban('BA39-1994-9900-2180-9884')).toBe(true);
    expect(compactIban('ba39 1994.9900_2180-9884')).toBe('BA391994990021809884');
    expect(formatIban('BA39_1994990021809884')).toBe('BA39 1994 9900 2180 9884');
    expect(formatIban('')).toBe('');
  });

  it('rejects two mothers or two fathers; a guardian is allowed in addition', () => {
    const mother1 = guardian(1, true);
    const mother2 = { ...guardian(2, false) };
    expect(guardianProblems([mother1, mother2])[0]).toContain('samo jednu majku');
    const father1 = { ...guardian(3, false), role: 'FATHER' as const };
    const father2 = { ...guardian(4, false), role: 'FATHER' as const };
    expect(guardianProblems([mother1, father1, father2]).join(' ')).toContain('samo jednog oca');
    const other = { ...guardian(5, false), role: 'GUARDIAN' as const };
    const other2 = { ...guardian(6, false), role: 'GUARDIAN' as const };
    expect(guardianProblems([mother1, father1, other, other2])).toEqual([]);
  });
});

// Director, 2026-11-28: the usual ages (IDSS Preschoolers 5–6, I–IV 6–9, V–IX 10–14) are advice the operator confirms
const at = (program: 'TODDLERS' | 'PRESCHOOLERS' | 'IDSS_PRESCHOOLERS' | 'PRIMARY_1_4' | 'PRIMARY_5_9', startsOn = '2026-09-01') => ({ program, schoolYear: '2026/2027', startsOn });

describe('the usual age of a program is advice (Director, 2026-11-28: „sugeriše ali ne odbija“)', () => {
  it('warns about a 28-year-old in kindergarten and a 3-year-old in school; no warning for the usual age', async () => {
    const { ageOn, enrolmentAgeWarning } = await import('./domain');
    expect(ageOn('1998-01-01', '2026-09-01')).toBe(28);
    expect(ageOn('2020-09-02', '2026-09-01')).toBe(5);
    expect(enrolmentAgeWarning(at('PRESCHOOLERS'), '1998-01-01')).toContain('28 god.');
    expect(enrolmentAgeWarning(at('PRESCHOOLERS'), '2017-03-01')).not.toBeNull();
    expect(enrolmentAgeWarning(at('PRESCHOOLERS'), '2023-03-01')).toBeNull();
    expect(enrolmentAgeWarning(at('PRIMARY_1_4'), '2023-03-01')).toContain('uobičajeno je 6–9 god.');
    // unknown date of birth (imported child): not judged here, it is asked in „Dopuna podataka o djeci“
    expect(enrolmentAgeWarning(at('PRESCHOOLERS'), null)).toBeNull();
  });

  it('school programs count by year of birth: every child born in 2020 is „6“ in 2026/2027', async () => {
    const { enrolmentAgeWarning, programAge } = await import('./domain');
    expect(programAge('PRIMARY_1_4', '2020-10-15', '2026-09-01', '2026/2027')).toBe(6);
    expect(enrolmentAgeWarning(at('PRIMARY_1_4'), '2020-10-15')).toBeNull(); // born in October, first grade
    expect(enrolmentAgeWarning(at('PRIMARY_1_4'), '2017-01-10')).toBeNull(); // 9: fourth grade
    expect(enrolmentAgeWarning(at('PRIMARY_1_4'), '2016-12-31')).toContain('10 god. u 2026. godini');
    expect(enrolmentAgeWarning(at('PRIMARY_5_9'), '2016-11-01')).toBeNull(); // 10: fifth grade
    expect(enrolmentAgeWarning(at('PRIMARY_5_9'), '2012-02-01')).toBeNull(); // 14: ninth grade
    expect(enrolmentAgeWarning(at('PRIMARY_5_9'), '2011-12-01')).not.toBeNull(); // 15
    expect(enrolmentAgeWarning(at('IDSS_PRESCHOOLERS'), '2021-12-01')).toBeNull(); // 5
    expect(enrolmentAgeWarning(at('IDSS_PRESCHOOLERS'), '2022-01-01')).toContain('uobičajeno je 5–6 god.'); // 4
    // a mid-year start in January still counts by the year the school year starts
    expect(enrolmentAgeWarning(at('PRIMARY_1_4', '2027-01-10'), '2020-10-15')).toBeNull();
  });

  it('a warning needs the confirmation of the operator once; a confirmed or usual enrolment does not', async () => {
    const { needsAgeConfirmation } = await import('./domain');
    expect(needsAgeConfirmation({ ...at('PRIMARY_1_4'), ageConfirmedOn: null }, '2023-03-01')).toBe(true);
    expect(needsAgeConfirmation({ ...at('PRIMARY_1_4'), ageConfirmedOn: '2026-11-28' }, '2023-03-01')).toBe(false);
    expect(needsAgeConfirmation({ ...at('PRIMARY_1_4'), ageConfirmedOn: null }, '2020-03-01')).toBe(false);
  });

  it('the age is never a problem that blocks a save; a start before the birth is', async () => {
    const { enrolmentProblems } = await import('./domain');
    const e = { id: 'e', childId: 'c', ...at('PRIMARY_5_9'), endsOn: null, status: 'AWAITING_ENROLMENT_PAYMENT' as const };
    expect(enrolmentProblems(e, [], '2023-03-01')).toEqual([]);
    expect(enrolmentProblems(e, [], '2026-10-01')[0]).toContain('prije rođenja');
  });

  it('the child form refuses a date of birth that would make the child older than 16', async () => {
    const { ChildInputSchema } = await import('@/lib/validation/schemas');
    const base = { id: '00000000-0000-4000-8000-000000000010', familyId: '00000000-0000-4000-8000-000000000001', firstName: 'Ana', lastName: 'Test', residency: 'DOMESTIC', citizenBih: true, residenceKs: true, importReview: false };
    expect(ChildInputSchema.safeParse({ ...base, dateOfBirth: '1998-01-01' }).success).toBe(false);
    expect(ChildInputSchema.safeParse({ ...base, dateOfBirth: '2022-05-10' }).success).toBe(true);
  });
});

describe('Toddlers / Preschoolers (Director, 2026-11-27, SPEC A9)', () => {
  it('Toddlers until the day before the 4th birthday; Preschoolers from the 2nd birthday (warnings otherwise)', async () => {
    const { enrolmentAgeWarning } = await import('./domain');
    expect(enrolmentAgeWarning(at('TODDLERS'), '2022-09-02')).toBeNull(); // 3 years and 11+ months
    expect(enrolmentAgeWarning(at('TODDLERS'), '2022-09-01')).toContain('na dan početka'); // the 4th birthday
    expect(enrolmentAgeWarning(at('PRESCHOOLERS'), '2024-09-02')).not.toBeNull(); // 1 year 11+ months
    expect(enrolmentAgeWarning(at('PRESCHOOLERS'), '2024-09-01')).toBeNull(); // the 2nd birthday
    expect(enrolmentAgeWarning(at('TODDLERS'), '2026-01-10')).toBeNull(); // a baby
  });

  it('the system proposes Toddlers until the 3rd birthday, Preschoolers after it; 4th birthday also on 29 February', async () => {
    const { birthday, suggestedGroup } = await import('./domain');
    expect(suggestedGroup('2024-01-01', '2026-09-01')).toBe('TODDLERS');
    expect(suggestedGroup('2023-09-01', '2026-09-01')).toBe('PRESCHOOLERS');
    expect(suggestedGroup(null, '2026-09-01')).toBe('PRESCHOOLERS');
    expect(birthday('2022-05-10', 4)).toBe('2026-05-10');
    expect(birthday('2020-02-29', 4)).toBe('2024-02-29');
    expect(birthday('2023-02-29'.replace('2023', '2024'), 3)).toBe('2027-02-28');
  });
});

describe('start of attendance (Director, 2026-11-27: a start in 2025 for 2026/2027, before the birth, showed „-2 god.“)', () => {
  it('a start before the birth says so; the age is never negative', async () => {
    const { ageText, startBeforeBirth } = await import('./domain');
    expect(startBeforeBirth('2026-11-13', '2025-01-02')).toBe(
      'Početak pohađanja (02.01.2025.) je prije rođenja djeteta (13.11.2026.). Provjerite datum početka ili datum rođenja.',
    );
    expect(ageText('2026-11-13', '2025-01-02')).toBeNull();
    expect(ageText('2024-06-15', '2026-09-01')).toBe('2 god. i 2 mj.');
    expect(ageText('2024-09-02', '2026-09-01')).toBe('1 god. i 11 mj.');
  });

  it('a start outside the school year is refused', async () => {
    const { enrolmentProblems } = await import('./domain');
    const e = { id: 'e', childId: 'c', program: 'TODDLERS' as const, schoolYear: '2026/2027', startsOn: '2025-01-02', endsOn: null, status: 'AWAITING_ENROLMENT_PAYMENT' as const };
    expect(enrolmentProblems(e, [], null)[0]).toContain('unutar školske godine 2026/2027');
  });
});

describe('„Promijeni grupu“ is always offered in the kindergarten; the day proposed fits the age (Director, 2026-11-28)', () => {
  it('proposes the first day the other group fits, else the start; nothing outside the kindergarten', async () => {
    const { groupChangeFrom, enrolmentAgeWarning } = await import('./domain');
    const e = (program: 'TODDLERS' | 'PRESCHOOLERS') => ({ program, schoolYear: '2026/2027', startsOn: '2026-09-01' });
    expect(groupChangeFrom(e('PRESCHOOLERS'), '2020-01-01')).toBe('2026-09-01'); // 6 years: offered, with a warning
    expect(groupChangeFrom(e('PRESCHOOLERS'), '2023-05-01')).toBe('2026-09-01'); // 3 years: still Toddlers
    expect(groupChangeFrom(e('TODDLERS'), '2024-06-15')).toBe('2026-09-01'); // already 2
    expect(groupChangeFrom(e('TODDLERS'), '2025-03-01')).toBe('2027-03-01'); // from the 2nd birthday
    expect(groupChangeFrom(e('TODDLERS'), '2026-03-01')).toBe('2026-09-01'); // 2nd birthday after the school year
    expect(groupChangeFrom(e('TODDLERS'), null)).toBe('2026-09-01');
    expect(groupChangeFrom({ program: 'PRIMARY_1_4', schoolYear: '2026/2027', startsOn: '2026-09-01' }, '2019-01-01')).toBeNull();
    expect(enrolmentAgeWarning({ ...e('TODDLERS'), startsOn: '2026-11-28' }, '2020-01-01', 'change')).toContain('na dan promjene');
  });
});
