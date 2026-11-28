//! „Ispravi fakturu“ (specs/correct-invoice, DEFINICIJA M8; Director, 2026-11-28: „Da, odobravam“, P1–P4).
//! One transaction: a credit note for everything still left on the original invoice, the corrected invoice with a new
//! number (all the checks of a new invoice), the IDSS plan instalments moved to it, and — when the operator leaves
//! „Prenesi uplate na ispravljenu fakturu“ ticked (P3) — the money paid on the original applied to it.
//! Either all of it is saved or nothing is.

use rusqlite::{params, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use crate::credit_notes::{issue_credit_note, required_text, valid_date, CreditNoteDraft, CreditNoteLine};
use crate::error::{AppError, AppResult};
use crate::invoices::{issue_invoice, InvoiceDraft, PlanItemRef};
use crate::repository::now;

#[derive(Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CorrectionDraft {
    pub original_id: String,
    /// What was wrong (required, like the reason of every credit note).
    pub reason: String,
    pub credit_note_id: String,
    /// The corrected invoice; its issue date is also the date of the credit note.
    pub invoice: InvoiceDraft,
    /// P3: apply the money paid on the original invoice to the corrected one (the rest stays the child's prepayment).
    pub transfer_payments: bool,
    /// P1 „Preračunaj po cjenovniku“: the price-list lines were computed again from the current price list, enrolment
    /// and plan by the same code as step B (TypeScript domain, like every issued invoice); they are then taken as
    /// computed instead of being compared with the original.
    #[serde(default)]
    pub repriced: bool,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct IssuedCorrection {
    pub credit_note_number: String,
    pub invoice_number: String,
    /// Paid money applied to the corrected invoice (fenings).
    pub transferred: i64,
}

struct Original {
    number: String,
    entity: String,
    kind: String,
    status: String,
    family_id: String,
    child_id: Option<String>,
    issue_date: String,
    period_from: String,
    period_to: String,
}

/// A price-list line as issued: its amount comes from the price list and the rules (BR-7), never typed (P1).
type PriceLine = (String, String, String, i64, Option<String>, i64, i64);

fn price_line(item_code: &str, enrolment_id: &str, program: &str, list_amount: i64, decision: Option<&str>, amount: i64, quantity: i64) -> PriceLine {
    (item_code.into(), enrolment_id.into(), program.into(), list_amount, decision.map(str::to_string), amount, quantity)
}

pub fn correct_invoice(tx: &Transaction, draft: &CorrectionDraft) -> AppResult<IssuedCorrection> {
    let reason = required_text(&draft.reason, "razlog ispravke")?;
    valid_date(&draft.invoice.issue_date)?;
    let o = tx
        .query_row(
            "SELECT number, entity, kind, status, family_id, child_id, issue_date, period_from, period_to FROM invoices WHERE id = ?1",
            params![draft.original_id],
            |r| {
                Ok(Original {
                    number: r.get(0)?,
                    entity: r.get(1)?,
                    kind: r.get(2)?,
                    status: r.get(3)?,
                    family_id: r.get(4)?,
                    child_id: r.get(5)?,
                    issue_date: r.get(6)?,
                    period_from: r.get(7)?,
                    period_to: r.get(8)?,
                })
            },
        )
        .optional()?
        .ok_or_else(|| AppError::NotFound("račun ne postoji".into()))?;
    if o.kind == "CREDIT_NOTE" {
        return Err(AppError::Validation("knjižno odobrenje se ne ispravlja — ispravlja se faktura".into()));
    }
    if o.status != "ISSUED" {
        return Err(AppError::Conflict(format!("faktura {} je već stornirana u cijelosti", o.number)));
    }
    let inv = &draft.invoice;
    // the same child, institution, kind and month: anything else is a different invoice (SPEC „Šta se može mijenjati“)
    if inv.entity != o.entity || inv.kind != o.kind || inv.family_id != o.family_id || Some(inv.child_id.as_str()) != o.child_id.as_deref() {
        return Err(AppError::Validation("ispravka ne mijenja dijete, ustanovu ni vrstu fakture — za to stornirajte fakturu i izdajte novu".into()));
    }
    if inv.period_from != o.period_from || inv.period_to != o.period_to {
        return Err(AppError::Validation("ispravka ne mijenja mjesec usluge — za to stornirajte fakturu i izdajte novu".into()));
    }
    if inv.issue_date.as_str() < o.issue_date.as_str() {
        return Err(AppError::Validation(format!("ispravljena faktura ne može biti prije datuma fakture {}", o.number)));
    }

    // P1: a price-list line is kept exactly as issued (or removed); only lines outside the price list are edited
    let mut issued: Vec<PriceLine> = tx
        .prepare(
            "SELECT item_code, COALESCE(enrolment_id, ''), COALESCE(program, ''), list_amount, board_decision_id, amount, quantity
             FROM invoice_lines WHERE invoice_id = ?1 AND item_code <> 'OTHER' ORDER BY position",
        )?
        .query_map(params![draft.original_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    for line in inv.lines.iter().filter(|l| l.item_code != "OTHER" && !draft.repriced) {
        let key = price_line(&line.item_code, &line.enrolment_id, &line.program, line.list_amount, line.board_decision_id.as_deref(), line.amount, line.quantity);
        match issued.iter().position(|l| *l == key) {
            Some(i) => {
                issued.remove(i);
            }
            None => {
                return Err(AppError::Validation(format!(
                    "stavka „{}“ je iz cjenovnika: može se zadržati ili ukloniti, ali se njen iznos ne mijenja ručno",
                    line.description
                )))
            }
        }
    }

    // the credit note: everything still left on every line (a partly credited invoice is credited to the end)
    let lines: Vec<(i64, i64)> = tx
        .prepare(
            "SELECT l.position, l.amount + COALESCE((SELECT sum(c.amount) FROM invoice_lines c JOIN invoices cn ON cn.id = c.invoice_id
                                                     WHERE cn.credits_invoice_id = l.invoice_id AND c.credits_position = l.position), 0)
             FROM invoice_lines l WHERE l.invoice_id = ?1 ORDER BY l.position",
        )?
        .query_map(params![draft.original_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<Vec<_>, _>>()?;
    let credit_lines: Vec<CreditNoteLine> =
        lines.into_iter().filter(|(_, left)| *left > 0).map(|(position, left)| CreditNoteLine { position, amount: -left }).collect();
    if credit_lines.is_empty() {
        return Err(AppError::Conflict(format!("na fakturi {} nema ništa za stornirati", o.number)));
    }
    let credit = issue_credit_note(
        tx,
        &CreditNoteDraft {
            id: draft.credit_note_id.clone(),
            invoice_id: draft.original_id.clone(),
            issue_date: inv.issue_date.clone(),
            reason: format!("Ispravka fakture: {reason}"),
            lines: credit_lines,
        },
    )?;
    if !credit.cancelled {
        return Err(AppError::Conflict(format!("faktura {} nije mogla biti stornirana u cijelosti", o.number)));
    }

    // IDSS plan instalments billed by the original move to the corrected invoice (never billed twice)
    let plan_items: Vec<PlanItemRef> = tx
        .prepare("SELECT plan_id, sequence FROM payment_plan_items WHERE invoice_id = ?1 ORDER BY plan_id, sequence")?
        .query_map(params![draft.original_id], |r| Ok(PlanItemRef { plan_id: r.get(0)?, sequence: r.get(1)? }))?
        .collect::<Result<Vec<_>, _>>()?;
    tx.execute("UPDATE payment_plan_items SET invoice_id = NULL WHERE invoice_id = ?1", params![draft.original_id])?;
    let corrected = InvoiceDraft { plan_items, ..inv.clone() };
    let number = issue_invoice(tx, &corrected)?;
    tx.execute("UPDATE invoices SET corrects_invoice_id = ?1 WHERE id = ?2", params![draft.original_id, inv.id])?;

    // P3: the money paid on the original (now its excess, the child's prepayment) is applied to the corrected invoice
    let mut transferred = 0;
    if draft.transfer_payments {
        let excess = crate::prepayments::sources(tx, &o.family_id, &o.entity, o.child_id.as_deref())?
            .into_iter()
            .find(|s| s.kind == "EXCESS" && s.id == draft.original_id)
            .map_or(0, |s| s.remaining);
        transferred = excess.min(inv.total);
        if transferred > 0 {
            let id: String = tx.query_row("SELECT lower(hex(randomblob(16)))", [], |r| r.get(0))?;
            tx.execute(
                "INSERT INTO prepayment_uses(id, prepayment_id, source_invoice_id, invoice_id, amount, used_on, note, created_at)
                 VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![id, draft.original_id, inv.id, transferred, inv.issue_date, format!("Prenos uplate s fakture {} (ispravka)", o.number), now()],
            )?;
        }
    }
    Ok(IssuedCorrection { credit_note_number: credit.number, invoice_number: number, transferred })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::invoices::{get_invoice, record_payment, InvoiceLine, Payment};
    use crate::migrations;
    use rusqlite::Connection;

    const F: &str = "00000000-0000-4000-8000-000000000001";

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations::apply(&mut conn).unwrap();
        conn.execute_batch(&format!(
            "INSERT INTO families(id, display_name, address, created_at) VALUES ('{F}', 'Test', 'Buka 13, 71000 Sarajevo', 'x');
             INSERT INTO children(id, family_id, first_name, last_name, date_of_birth, residency, created_at)
               VALUES ('c', '{F}', 'Ana', 'Test', '2018-01-01', 'DOMESTIC', 'x');"
        ))
        .unwrap();
        conn
    }

    fn other(description: &str, amount: i64) -> InvoiceLine {
        InvoiceLine {
            item_code: "OTHER".into(),
            description: description.into(),
            child_id: "c".into(),
            enrolment_id: String::new(),
            program: String::new(),
            list_amount: amount,
            board_decision_id: None,
            amount,
            quantity: 1,
            unit: Some("kom".into()),
        }
    }

    fn manual(id: &str, buyer: &str, issue_date: &str, lines: Vec<InvoiceLine>) -> InvoiceDraft {
        InvoiceDraft {
            id: id.into(),
            entity: "IDSS".into(),
            kind: "OTHER".into(),
            family_id: F.into(),
            child_id: "c".into(),
            buyer_name: buyer.into(),
            buyer_address: "Buka 13, 71000 Sarajevo".into(),
            issue_date: issue_date.into(),
            due_date: "2026-12-15".into(),
            period_from: "2026-11-01".into(),
            period_to: "2026-11-30".into(),
            total: lines.iter().map(|l| l.amount).sum(),
            lines,
            reason: "Odluka 1/26".into(),
            plan_items: vec![],
        }
    }

    fn correction(invoice: InvoiceDraft, transfer: bool) -> CorrectionDraft {
        CorrectionDraft { original_id: "i1".into(), reason: "pogrešan kupac".into(), credit_note_id: "k1".into(), invoice, transfer_payments: transfer, repriced: false }
    }

    fn pay(tx: &Transaction, amount: i64) {
        record_payment(
            tx,
            &Payment {
                id: "p1".into(),
                invoice_id: "i1".into(),
                paid_on: "2026-11-20".into(),
                amount,
                payer_name: "Majka Test".into(),
                payer_relation: "majka".into(),
                reference: String::new(),
                note: String::new(),
                reversed_on: None,
                reversal_reason: None,
            },
        )
        .unwrap();
    }

    #[test]
    fn one_step_credits_the_original_and_issues_the_corrected_invoice_with_the_payment() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        issue_invoice(&tx, &manual("i1", "Pogrešan Kupac", "2026-11-10", vec![other("Izlet", 5000), other("Sekcija", 3000)])).unwrap();
        pay(&tx, 8000);
        let fixed = manual("i2", "Majka Test", "2026-11-28", vec![other("Izlet", 5000)]);
        let done = correct_invoice(&tx, &correction(fixed, true)).unwrap();
        assert!(done.credit_note_number.starts_with("IDSS-KO-"), "{}", done.credit_note_number);
        assert_eq!(done.transferred, 5000, "only what the corrected invoice asks; the rest stays the child's prepayment");

        let old = get_invoice(&tx, "i1").unwrap().unwrap().invoice;
        assert_eq!(old.status, "CANCELLED");
        assert_eq!(old.corrected_by_number.as_deref(), Some(done.invoice_number.as_str()));
        let new = get_invoice(&tx, "i2").unwrap().unwrap().invoice;
        assert_eq!((new.status.as_str(), new.buyer_name.as_str(), new.total), ("ISSUED", "Majka Test", 5000));
        assert_eq!(new.corrects_number.as_deref(), Some(old.number.as_str()));
        assert_eq!(new.corrects_credit_number.as_deref(), Some(done.credit_note_number.as_str()));
        assert_eq!(new.paid, 5000);
        let left = crate::prepayments::sources(&tx, F, "IDSS", Some("c")).unwrap();
        assert_eq!(left.iter().map(|s| s.remaining).sum::<i64>(), 3000);
    }

    #[test]
    fn without_the_tick_the_payment_stays_the_childs_prepayment() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        issue_invoice(&tx, &manual("i1", "Majka Test", "2026-11-10", vec![other("Izlet", 5000)])).unwrap();
        pay(&tx, 5000);
        let done = correct_invoice(&tx, &correction(manual("i2", "Majka Test", "2026-11-28", vec![other("Izlet", 4000)]), false)).unwrap();
        assert_eq!(done.transferred, 0);
        assert_eq!(get_invoice(&tx, "i2").unwrap().unwrap().invoice.paid, 0);
        assert_eq!(crate::prepayments::sources(&tx, F, "IDSS", Some("c")).unwrap()[0].remaining, 5000);
    }

    #[test]
    fn a_partly_credited_invoice_is_credited_to_the_end_and_can_be_corrected_again() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        issue_invoice(&tx, &manual("i1", "Majka Test", "2026-11-10", vec![other("Izlet", 5000), other("Sekcija", 3000)])).unwrap();
        issue_credit_note(
            &tx,
            &CreditNoteDraft { id: "k0".into(), invoice_id: "i1".into(), issue_date: "2026-11-12".into(), reason: "dio".into(), lines: vec![CreditNoteLine { position: 2, amount: -1000 }] },
        )
        .unwrap();
        correct_invoice(&tx, &correction(manual("i2", "Majka Test", "2026-11-28", vec![other("Izlet", 5000)]), true)).unwrap();
        let old = get_invoice(&tx, "i1").unwrap().unwrap().invoice;
        assert_eq!((old.status.as_str(), old.total + old.credited), ("CANCELLED", 0));
        // P4: the corrected invoice is corrected again with the same step
        let again = CorrectionDraft { original_id: "i2".into(), credit_note_id: "k2".into(), ..correction(manual("i3", "Otac Test", "2026-11-29", vec![other("Izlet", 5000)]), true) };
        correct_invoice(&tx, &again).unwrap();
        assert_eq!(get_invoice(&tx, "i3").unwrap().unwrap().invoice.corrects_number, get_invoice(&tx, "i2").unwrap().map(|d| d.invoice.number));
    }

    #[test]
    fn refusals_leave_nothing_issued() {
        let mut conn = db();
        {
            let tx = conn.transaction().unwrap();
            issue_invoice(&tx, &manual("i1", "Majka Test", "2026-11-10", vec![other("Izlet", 5000)])).unwrap();
            tx.commit().unwrap();
        }
        let count = |c: &Connection| -> i64 { c.query_row("SELECT count(*) FROM invoices", [], |r| r.get(0)).unwrap() };
        let cases = [
            CorrectionDraft { reason: " ".into(), ..correction(manual("i2", "Majka Test", "2026-11-28", vec![other("Izlet", 5000)]), true) },
            correction(manual("i2", "Majka Test", "2026-11-01", vec![other("Izlet", 5000)]), true),
            correction(InvoiceDraft { entity: "IMH".into(), ..manual("i2", "Majka Test", "2026-11-28", vec![other("Izlet", 5000)]) }, true),
            correction(InvoiceDraft { period_from: "2026-12-01".into(), period_to: "2026-12-31".into(), ..manual("i2", "Majka Test", "2026-11-28", vec![other("Izlet", 5000)]) }, true),
            // the corrected invoice fails a check of every new invoice (no lines): the credit note is rolled back too
            correction(InvoiceDraft { lines: vec![], total: 0, ..manual("i2", "Majka Test", "2026-11-28", vec![]) }, true),
        ];
        for case in cases {
            let tx = conn.transaction().unwrap();
            assert!(correct_invoice(&tx, &case).is_err());
            drop(tx); // the command's transaction is rolled back on an error
            assert_eq!(count(&conn), 1);
        }
        let tx = conn.transaction().unwrap();
        correct_invoice(&tx, &correction(manual("i2", "Majka Test", "2026-11-28", vec![other("Izlet", 5000)]), true)).unwrap();
        assert!(correct_invoice(&tx, &CorrectionDraft { credit_note_id: "k9".into(), ..correction(manual("i9", "X Test", "2026-11-28", vec![other("Izlet", 5000)]), true) }).is_err(), "a cancelled invoice is not corrected again");
    }

    #[test]
    fn a_price_list_line_amount_is_never_typed() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        tx.execute_batch(
            "INSERT INTO enrolments(id, child_id, program, school_year, starts_on, status, created_at)
               VALUES ('e', 'c', 'PRIMARY_1_4', '2026/2027', '2026-09-01', 'ACTIVE', 'x');",
        )
        .unwrap();
        let tuition = |amount: i64| InvoiceLine {
            item_code: "TUITION".into(),
            description: "Školarina".into(),
            child_id: "c".into(),
            enrolment_id: "e".into(),
            program: "PRIMARY_1_4".into(),
            list_amount: amount,
            board_decision_id: None,
            amount,
            quantity: 1,
            unit: None,
        };
        let monthly = |id: &str, date: &str, lines: Vec<InvoiceLine>| InvoiceDraft { kind: "INSTALMENT".into(), ..manual(id, "Majka Test", date, lines) };
        // a service outside the price list on the child's monthly invoice belongs to the enrolment
        let trip = InvoiceLine { enrolment_id: "e".into(), program: "PRIMARY_1_4".into(), ..other("Izlet", 2000) };
        tx.execute_batch(
            "INSERT INTO payment_plans(id, enrolment_id, item_code, instalments, total, created_at) VALUES ('p', 'e', 'TUITION', 10, 500000, 'x');
             INSERT INTO payment_plan_items(plan_id, sequence, due_date, amount) VALUES ('p', 3, '2026-11-05', 50000);",
        )
        .unwrap();
        let plan = vec![PlanItemRef { plan_id: "p".into(), sequence: 3 }];
        issue_invoice(&tx, &InvoiceDraft { plan_items: plan, ..monthly("i1", "2026-11-10", vec![tuition(50000)]) }).unwrap();
        assert!(correct_invoice(&tx, &correction(monthly("i2", "2026-11-28", vec![tuition(40000)]), true)).is_err());
        // repriced lines (computed again by the step B code) are taken as computed
        tx.execute_batch("SAVEPOINT reprice").unwrap();
        let repriced = CorrectionDraft { repriced: true, ..correction(monthly("i2", "2026-11-28", vec![tuition(45000)]), true) };
        correct_invoice(&tx, &repriced).unwrap();
        tx.execute_batch("ROLLBACK TO reprice; RELEASE reprice").unwrap();
        // kept unchanged, with a service outside the price list added: allowed
        correct_invoice(&tx, &correction(monthly("i2", "2026-11-28", vec![tuition(50000), trip]), true)).unwrap();
        assert_eq!(get_invoice(&tx, "i2").unwrap().unwrap().invoice.total, 52000);
        // the IDSS instalment moved to the corrected invoice: it cannot be billed again
        let billed: String = tx.query_row("SELECT invoice_id FROM payment_plan_items WHERE plan_id = 'p' AND sequence = 3", [], |r| r.get(0)).unwrap();
        assert_eq!(billed, "i2");
    }
}
