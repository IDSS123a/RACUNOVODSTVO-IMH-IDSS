import { SCHOOL_YEAR_START_MONTH } from '@/constants';
import type { Fenings } from '@/features/billing/money';
import { assignSiblingTiers, findPrice, PricingError } from '@/features/billing/pricing';
import { PROGRAM_ENTITY, type BillingBasis, type LegalEntityCode, type PriceListItem, type ProgramCode, type SchoolYear, type SiblingTier, PROGRAM_LABEL } from '@/features/price-lists/types';
import type { Child, Enrolment, EnrolmentStatus, Guardian } from './types';

/**
 * Family domain rules (Sprint 02). Pure functions — no Tauri, no React.
 */

/** Statuses that count as "currently enrolled" for sibling order and uniqueness. */
export const ACTIVE_STATUSES: ReadonlySet<EnrolmentStatus> = new Set([
  'AWAITING_ENROLMENT_PAYMENT',
  'ACTIVE',
  'WITHDRAWAL_NOTIFIED',
  'SUSPENDED',
]);

/** Allowed status transitions (CONSTITUTION BR-9, BR-13–BR-15). */
const TRANSITIONS: Readonly<Record<EnrolmentStatus, ReadonlyArray<EnrolmentStatus>>> = {
  AWAITING_ENROLMENT_PAYMENT: ['ACTIVE', 'WITHDRAWN'],
  ACTIVE: ['WITHDRAWAL_NOTIFIED', 'SUSPENDED', 'COMPLETED'],
  WITHDRAWAL_NOTIFIED: ['ACTIVE', 'WITHDRAWN'],
  SUSPENDED: ['ACTIVE', 'WITHDRAWN'],
  WITHDRAWN: [],
  COMPLETED: [],
};

/** Status transitions available from a given status. */
export function allowedTransitions(from: EnrolmentStatus): ReadonlyArray<EnrolmentStatus> {
  return TRANSITIONS[from];
}

export function canTransition(from: EnrolmentStatus, to: EnrolmentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Remove separators people type into IBANs (spaces, dashes, underscores, dots). */
export function compactIban(value: string): string {
  return value.replace(/[\s\-_.]/g, '').toUpperCase();
}

/** Canonical display form: groups of four, e.g. "BA39 1994 9900 2180 9884". Empty stays empty. */
export function formatIban(value: string): string {
  const compact = compactIban(value);
  return compact.replace(/(.{4})/g, '$1 ').trim();
}

/**
 * Validate a Bosnian IBAN (BA + 2 check digits + 16 digits) with the ISO 13616 mod-97 check.
 * Optional: empty is allowed. It is needed only for ministry-subsidy refunds (IMH, BiH citizens).
 * WHY still check digits: a typo would send the refund to someone else's account.
 */
export function isValidIban(value: string): boolean {
  const compact = compactIban(value);
  if (compact === '') return true;
  if (!/^BA\d{18}$/.test(compact)) return false;
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  let remainder = 0;
  for (const digit of numeric) remainder = (remainder * 10 + Number(digit)) % 97;
  return remainder === 1;
}

/** Problems with a family's guardians, as Bosnian messages for the UI. */
export function guardianProblems(guardians: ReadonlyArray<Guardian>): string[] {
  const problems: string[] = [];
  const payers = guardians.filter((guardian) => guardian.isPayer);
  if (guardians.length === 0) problems.push('Dodajte barem jednog roditelja ili staratelja.');
  else if (payers.length === 0) problems.push('Označite roditelja koji plaća (prima račune).');
  else if (payers.length > 1) problems.push('Samo jedan roditelj može biti platilac.');
  for (const role of ['MOTHER', 'FATHER'] as const) {
    if (guardians.filter((guardian) => guardian.role === role).length > 1) {
      problems.push(role === 'MOTHER' ? 'Porodica može imati samo jednu majku — za drugu osobu odaberite „Staratelj“.' : 'Porodica može imati samo jednog oca — za drugu osobu odaberite „Staratelj“.');
    }
  }
  for (const guardian of guardians) {
    if (!isValidIban(guardian.iban)) problems.push(`IBAN za „${guardian.fullName}“ nije ispravan.`);
  }
  return problems;
}

/** First and last day of a school year, e.g. 2026/2027 → 2026-09-01 … 2027-08-31. */
export function schoolYearBounds(year: SchoolYear): { from: string; to: string } {
  const [start] = year.split('/').map(Number);
  if (start === undefined || Number.isNaN(start)) throw new Error(`invalid school year ${year}`);
  const month = String(SCHOOL_YEAR_START_MONTH).padStart(2, '0');
  return { from: `${start}-${month}-01`, to: `${start + 1}-08-31` };
}

/**
 * Problems with an enrolment against the child's other enrolments.
 * One active enrolment per child, legal entity and school year (BR-1, BR-6).
 */
/**
 * The usual age of each program (Director, 2026-11-28). It is advice, not a rule: „aplikacija prati i sugeriše ali ne
 * odbija. Operator je taj koji će potvrditi da li se dijete može upisati u određenu kategoriju“. An enrolment outside
 * it is saved after the operator's confirmation (`ageConfirmedOn`). How the age is counted: `programAge`.
 */
export const PROGRAM_AGE: Readonly<Record<ProgramCode, readonly [number, number]>> = {
  // Toddlers until the 4th birthday, Preschoolers from the 2nd (the pedagogue decides when a child moves up)
  TODDLERS: [0, 3],
  PRESCHOOLERS: [2, 6],
  IDSS_PRESCHOOLERS: [5, 6],
  PRIMARY_1_4: [6, 9],
  PRIMARY_5_9: [10, 14],
};

const KINDERGARTEN: ReadonlySet<ProgramCode> = new Set(['TODDLERS', 'PRESCHOOLERS']);

/**
 * The child's age for a program. The IMH kindergarten counts completed years on the day (Toddlers „do 4.
 * rođendana“). The school programs count by year of birth: the age the child reaches in the calendar year the school
 * year starts. All children born in 2020 are „6“ in 2026/2027, so a child born in October goes to the first grade
 * without a warning.
 */
export function programAge(program: ProgramCode, dateOfBirth: string, on: string, schoolYear: string): number {
  if (KINDERGARTEN.has(program)) return ageOn(dateOfBirth, on);
  return Number(schoolYear.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
}

/** The group the system proposes for the IMH kindergarten: Toddlers until the 3rd birthday, Preschoolers after it. */
export function suggestedGroup(dateOfBirth: string | null, startsOn: string): 'TODDLERS' | 'PRESCHOOLERS' {
  return dateOfBirth && ageOn(dateOfBirth, startsOn) < 3 ? 'TODDLERS' : 'PRESCHOOLERS';
}

/** The day a child turns `years` (ISO); 29 February becomes 28 February in a common year. */
export function birthday(dateOfBirth: string, years: number): string {
  const year = Number(dateOfBirth.slice(0, 4)) + years;
  const monthDay = dateOfBirth.slice(5);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${monthDay === '02-29' && !leap ? '02-28' : monthDay}`;
}

/** Oldest age (completed years) of any child of the institutions on the day the record is saved. */
export const CHILD_MAX_AGE = 16;

/** Age as „2 god. i 3 mj.“ on a date; null before the birth (never a negative age). */
export function ageText(dateOfBirth: string, date: string): string | null {
  if (date < dateOfBirth) return null;
  const months = (Number(date.slice(0, 4)) - Number(dateOfBirth.slice(0, 4))) * 12 + Number(date.slice(5, 7)) - Number(dateOfBirth.slice(5, 7)) - (date.slice(8) < dateOfBirth.slice(8) ? 1 : 0);
  const years = Math.floor(months / 12);
  return `${years} god. i ${months % 12} mj.`;
}

/** Completed years between a date of birth and a date (both ISO). */
export function ageOn(dateOfBirth: string, date: string): number {
  const years = Number(date.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return date.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}

const dmy = (d: string): string => `${d.split('-').reverse().join('.')}.`;

/** A start before the child's birth is impossible: refused (Director, 2026-11-27: „ima -2 god.“). */
export function startBeforeBirth(dateOfBirth: string | null, startsOn: string): string | null {
  if (!dateOfBirth || startsOn >= dateOfBirth) return null;
  return `Početak pohađanja (${dmy(startsOn)}) je prije rođenja djeteta (${dmy(dateOfBirth)}). Provjerite datum početka ili datum rođenja.`;
}

/**
 * Advice when the child's age is outside the usual age of the program (Director, 2026-11-28): a warning the operator
 * confirms, never a refusal. null = usual age, no date of birth, or a start before the birth (refused on its own).
 */
export function enrolmentAgeWarning(
  enrolment: Pick<Enrolment, 'program' | 'schoolYear' | 'startsOn'>,
  dateOfBirth: string | null,
  on: 'start' | 'change' = 'start',
): string | null {
  if (!dateOfBirth || enrolment.startsOn < dateOfBirth) return null;
  const age = programAge(enrolment.program, dateOfBirth, enrolment.startsOn, enrolment.schoolYear);
  const [min, max] = PROGRAM_AGE[enrolment.program];
  if (age >= min && age <= max) return null;
  const counted = KINDERGARTEN.has(enrolment.program)
    ? `na dan ${on === 'start' ? 'početka' : 'promjene'}`
    : `u ${enrolment.schoolYear.slice(0, 4)}. godini`;
  return `Dijete rođeno ${dmy(dateOfBirth)} ima ${age} god. ${counted} — za ${PROGRAM_LABEL[enrolment.program]} uobičajeno je ${min}–${max} god.`;
}

/** True when the enrolment is outside the usual age and the operator has not confirmed it yet. */
export function needsAgeConfirmation(enrolment: Pick<Enrolment, 'program' | 'schoolYear' | 'startsOn' | 'ageConfirmedOn'>, dateOfBirth: string | null): boolean {
  return !enrolment.ageConfirmedOn && enrolmentAgeWarning(enrolment, dateOfBirth) !== null;
}

/**
 * The day proposed for „Promijeni grupu“ (Toddlers ↔ Preschoolers): the first day of the school year on which the
 * child's age fits the other group, else the start of the enrolment. The age is advice (Director, 2026-11-28), so the
 * change is always offered; the dialog warns and asks for a confirmation. null = not an IMH kindergarten enrolment.
 */
export function groupChangeFrom(enrolment: Pick<Enrolment, 'program' | 'schoolYear' | 'startsOn'>, dateOfBirth: string | null): string | null {
  if (!KINDERGARTEN.has(enrolment.program)) return null;
  const to: ProgramCode = enrolment.program === 'TODDLERS' ? 'PRESCHOOLERS' : 'TODDLERS';
  if (!dateOfBirth) return enrolment.startsOn;
  const [min, max] = PROGRAM_AGE[to];
  const first = [enrolment.startsOn, birthday(dateOfBirth, min)].sort()[1] ?? enrolment.startsOn;
  const end = schoolYearBounds(enrolment.schoolYear as SchoolYear).to;
  return first <= end && ageOn(dateOfBirth, first) <= max ? first : enrolment.startsOn;
}

export function enrolmentProblems(enrolment: Enrolment, others: ReadonlyArray<Enrolment>, dateOfBirth: string | null = null): string[] {
  const problems: string[] = [];
  // the usual age is a warning with a confirmation (enrolmentAgeWarning), never a problem; a start before the birth is
  const beforeBirth = startBeforeBirth(dateOfBirth, enrolment.startsOn);
  if (beforeBirth) problems.push(beforeBirth);
  const { from, to } = schoolYearBounds(enrolment.schoolYear as SchoolYear);
  if (enrolment.startsOn < from || enrolment.startsOn > to) {
    problems.push(`Datum početka mora biti unutar školske godine ${enrolment.schoolYear}.`);
  }
  if (enrolment.endsOn !== null && enrolment.endsOn < enrolment.startsOn) {
    problems.push('Datum završetka ne može biti prije datuma početka.');
  }
  const clash = activeClash(enrolment, others);
  if (clash) problems.push(clash);
  return problems;
}

/**
 * A child has at most one active enrolment per institution and school year (BR-1). Checked while the form is filled
 * in, before the review (Director, 2026-11-28: a second IDSS enrolment crashed the review), and again on saving.
 */
export function activeClash(enrolment: Pick<Enrolment, 'id' | 'childId' | 'program' | 'schoolYear' | 'status'>, others: ReadonlyArray<Enrolment>): string | null {
  if (!ACTIVE_STATUSES.has(enrolment.status)) return null;
  const entity = PROGRAM_ENTITY[enrolment.program];
  const clash = others.find(
    (other) =>
      other.id !== enrolment.id &&
      other.childId === enrolment.childId &&
      other.schoolYear === enrolment.schoolYear &&
      PROGRAM_ENTITY[other.program] === entity &&
      ACTIVE_STATUSES.has(other.status),
  );
  return clash ? `Dijete već ima aktivan upis u ${entity} za ${enrolment.schoolYear} (${PROGRAM_LABEL[clash.program]}). Za promjenu programa ispišite postojeći upis ili koristite „Promijeni grupu“.` : null;
}

/** One line of the family pricing summary. */
export interface FamilyPricingLine {
  readonly childId: string;
  readonly childName: string;
  readonly dateOfBirth: string | null;
  readonly entity: LegalEntityCode;
  readonly program: ProgramCode;
  readonly tier: SiblingTier;
  readonly basis: BillingBasis | null;
  readonly tuition: Fenings | null;
  /** Bosnian reason when the price cannot be determined (never a guessed amount — M-4). */
  readonly problem: string | null;
}

/**
 * Who pays the full price and who the discounted one, per legal entity, for one school year.
 * Uses the Sprint 01 pricing engine: oldest child pays full, younger children get the tier discount.
 */
export function buildFamilyPricing(
  children: ReadonlyArray<Child>,
  enrolments: ReadonlyArray<Enrolment>,
  priceItems: ReadonlyArray<PriceListItem>,
  schoolYear: SchoolYear,
): FamilyPricingLine[] {
  const childById = new Map(children.map((child) => [child.id, child]));
  const active = enrolments.filter((e) => e.schoolYear === schoolYear && ACTIVE_STATUSES.has(e.status) && childById.has(e.childId));
  const undated = active.map((e) => childById.get(e.childId)).find((c) => c && !c.dateOfBirth);
  const tiers = undated
    ? new Map<string, SiblingTier>()
    : assignSiblingTiers(active.map((e) => ({ childId: e.childId, dateOfBirth: childById.get(e.childId)?.dateOfBirth ?? '', program: e.program })));
  return active
    .map((enrolment): FamilyPricingLine => {
      const child = childById.get(enrolment.childId);
      if (!child) throw new Error('unreachable: filtered above');
      const tier = tiers.get(enrolment.childId) ?? 'FIRST';
      const base = {
        childId: child.id,
        childName: `${child.firstName} ${child.lastName}`,
        dateOfBirth: child.dateOfBirth,
        entity: PROGRAM_ENTITY[enrolment.program],
        program: enrolment.program,
        tier,
      };
      if (undated) {
        return { ...base, basis: null, tuition: null, problem: `Redoslijed djece nije poznat: ${undated.firstName} ${undated.lastName} nema datum rođenja.` };
      }
      try {
        const row = findPrice(priceItems, { schoolYear, program: enrolment.program, item: 'TUITION', residency: child.residency, tier });
        return { ...base, basis: row.basis, tuition: row.amount, problem: null };
      } catch (error: unknown) {
        if (!(error instanceof PricingError)) throw error;
        return { ...base, basis: null, tuition: null, problem: `Nema cijene u cjenovniku ${schoolYear}.` };
      }
    })
    .sort((a, b) => a.entity.localeCompare(b.entity) || (a.dateOfBirth ?? '').localeCompare(b.dateOfBirth ?? ''));
}

/**
 * Date of birth needed for sibling order and pricing (BR-6). Imported children (BR-32) may not have it yet:
 * billing such a child is refused with a clear message instead of guessing the order.
 */
export function knownBirthDate(child: Child): string {
  if (!child.dateOfBirth) throw new PricingError(`${child.firstName} ${child.lastName}: nema datum rođenja — dopunite podatke djeteta`);
  return child.dateOfBirth;
}
