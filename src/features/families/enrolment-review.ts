import { buildEnrolmentFeeInvoice } from '@/features/invoices/enrolment-fees';
import { defaultIdssPlan } from '@/features/invoices/plans';
import { ITEM_LABEL, PROGRAM_ENTITY, type BillingBasis, type LegalEntityCode, type PriceListItem, type SchoolYear, type SiblingTier } from '@/features/price-lists/types';
import { ageText, buildFamilyPricing, enrolmentAgeWarning } from './domain';
import type { Enrolment, FamilyDetail } from './types';

/**
 * „Pregled prije spremanja novog upisa“ (SPEC registration-validation §C, A3; approved 2026-11-28). Only the
 * existing functions are put together, with the new enrolment added to the family (M-7): the pricing engine
 * (`buildFamilyPricing`), the enrolment-fee invoice (`buildEnrolmentFeeInvoice`, the same code that later issues it)
 * and the proposed IDSS plan (`defaultIdssPlan`). A part that cannot be computed is said in red; the rest still shows.
 */
export interface EnrolmentReview {
  readonly childName: string;
  readonly dateOfBirth: string | null;
  /** „4 god. i 3 mj.“ on the first day; null without a date of birth. */
  readonly ageAtStart: string | null;
  readonly entity: LegalEntityCode;
  readonly buyer: { readonly name: string; readonly address: string } | null;
  /** Problems that stop an invoice (no buyer, no address). */
  readonly buyerProblems: ReadonlyArray<string>;
  readonly tuition:
    | { readonly ok: true; readonly amount: number; readonly basis: BillingBasis | null; readonly tier: SiblingTier }
    | { readonly ok: false; readonly problem: string };
  readonly oneTime:
    | { readonly ok: true; readonly lines: ReadonlyArray<{ readonly label: string; readonly amount: number }>; readonly total: number; readonly notes: ReadonlyArray<string> }
    | { readonly ok: false; readonly problem: string };
  /** IDSS only: the plan proposed for the tuition. */
  readonly plan:
    | null
    | { readonly ok: true; readonly instalments: number; readonly first: number; readonly total: number; readonly lastDue: string }
    | { readonly ok: false; readonly problem: string };
  readonly ageWarning: string | null;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function enrolmentReview(
  detail: FamilyDetail,
  enrolment: Enrolment,
  priceItems: ReadonlyArray<PriceListItem>,
  lastInstalmentBy: string | null,
  issueDate: string,
): EnrolmentReview {
  const child = detail.children.find((c) => c.id === enrolment.childId);
  if (!child) throw new Error('dijete nije pronađeno');
  // the family as it will be after saving: the new enrolment included (sibling rank, deposit tier)
  const after: FamilyDetail = { ...detail, enrolments: [...detail.enrolments.filter((e) => e.id !== enrolment.id), enrolment] };
  const entity = PROGRAM_ENTITY[enrolment.program];
  const payer = detail.guardians.find((g) => g.isPayer) ?? null;
  const buyerProblems = [
    ...(payer ? [] : ['Porodica nema kupca na računu — odredite ga u „Uredi porodicu“, inače se račun ne može izdati.']),
    ...(detail.family.address.trim() ? [] : ['Porodica nema adresu — upišite je u „Uredi porodicu“, inače se račun ne može izdati.']),
  ];

  let tuition: EnrolmentReview['tuition'];
  try {
    const line = buildFamilyPricing(after.children, after.enrolments, priceItems, enrolment.schoolYear as SchoolYear).find(
      (l) => l.childId === child.id && l.program === enrolment.program,
    );
    tuition =
      line && line.tuition !== null
        ? { ok: true, amount: line.tuition, basis: line.basis, tier: line.tier }
        : { ok: false, problem: line?.problem ?? 'Školarina nije pronađena u cjenovniku.' };
  } catch (error) {
    // never a white screen (Director, 2026-11-28): any pricing error is said in red, the rest still shows
    tuition = { ok: false, problem: message(error) };
  }

  let oneTime: EnrolmentReview['oneTime'];
  try {
    const proposal = buildEnrolmentFeeInvoice(after, priceItems, [], enrolment.id, { idssDeposit: false }, issueDate);
    oneTime = {
      ok: true,
      lines: proposal.draft.lines.map((l) => ({ label: ITEM_LABEL[l.itemCode as keyof typeof ITEM_LABEL] ?? l.description, amount: l.amount })),
      total: proposal.draft.total,
      notes: [...proposal.notes, ...(entity === 'IDSS' ? ['Depozit IDSS se naplaćuje samo uz plaćanje školarine na rate, po odluci škole (u planu plaćanja).'] : [])],
    };
  } catch (error) {
    oneTime = { ok: false, problem: message(error) };
  }

  let plan: EnrolmentReview['plan'] = null;
  if (entity === 'IDSS') {
    try {
      const proposed = defaultIdssPlan(after, priceItems, enrolment.id, 'TUITION', lastInstalmentBy);
      plan = {
        ok: true,
        instalments: proposed.instalments,
        first: proposed.items[0]?.amount ?? 0,
        total: proposed.total,
        lastDue: proposed.items[proposed.items.length - 1]?.dueDate ?? enrolment.startsOn,
      };
    } catch (error) {
      plan = { ok: false, problem: message(error) };
    }
  }

  return {
    childName: `${child.firstName} ${child.lastName}`,
    dateOfBirth: child.dateOfBirth,
    ageAtStart: child.dateOfBirth ? ageText(child.dateOfBirth, enrolment.startsOn) : null,
    entity,
    buyer: payer ? { name: payer.fullName, address: detail.family.address } : null,
    buyerProblems,
    tuition,
    oneTime,
    plan,
    ageWarning: enrolmentAgeWarning(enrolment, child.dateOfBirth),
  };
}
