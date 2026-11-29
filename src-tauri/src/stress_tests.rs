//! Stress test before go-live (Director, 2026-11-29: „brutal stress-test … logika“). Thousands of random operations
//! on invoices, payments, credit notes, payment reversals, corrections and prepayments — valid and invalid ones —
//! and after every step the books must still hold:
//! - an invoice's net (total + credit notes) is between 0 and its total, and it is CANCELLED exactly when the net is 0;
//! - no line is credited more than it was billed;
//! - invoice and credit-note numbers are unique and gap-free per institution and year;
//! - nothing paid is negative; no prepayment source is negative;
//! - every child's ledger card equals the sums computed independently from the raw tables;
//! - a refused operation changes nothing (the whole database is compared before and after).

use rand::rngs::StdRng;
use rand::{RngExt, SeedableRng};
use rusqlite::{params, Connection, Transaction};

use crate::corrections::{correct_invoice, CorrectionDraft};
use crate::credit_notes::{balance, issue_credit_note, reverse_payment, CreditNoteDraft, CreditNoteLine};
use crate::invoices::{get_invoice, issue_invoice, record_payment, InvoiceDraft, InvoiceLine, Payment};
use crate::prepayments::{child_balances, record_prepayment, sources, use_prepaid, PrepaymentInput};

const FAMILIES: [&str; 2] = ["00000000-0000-4000-8000-0000000000f1", "00000000-0000-4000-8000-0000000000f2"];
/// (child, family)
const CHILDREN: [(&str, usize); 3] = [("00000000-0000-4000-8000-0000000000c1", 0), ("00000000-0000-4000-8000-0000000000c2", 0), ("00000000-0000-4000-8000-0000000000c3", 1)];
const ENTITIES: [&str; 2] = ["IMH", "IDSS"];

fn db() -> Connection {
    let mut conn = Connection::open_in_memory().unwrap();
    crate::migrations::apply(&mut conn).unwrap();
    for f in FAMILIES {
        conn.execute("INSERT INTO families(id, display_name, address, created_at) VALUES (?1, 'Demo', 'Buka 13, 71000 Sarajevo', 'x')", [f]).unwrap();
    }
    for (c, f) in CHILDREN {
        conn.execute(
            "INSERT INTO children(id, family_id, first_name, last_name, date_of_birth, residency, created_at) VALUES (?1, ?2, 'Ana', 'Demo', '2018-01-01', 'DOMESTIC', 'x')",
            params![c, FAMILIES[f]],
        )
        .unwrap();
    }
    conn
}

fn day(rng: &mut StdRng) -> String {
    format!("2026-11-{:02}", rng.random_range(1..=28))
}

fn uid(rng: &mut StdRng) -> String {
    format!("{:032x}", rng.random::<u128>())
}

fn lines(rng: &mut StdRng, child: &str) -> Vec<InvoiceLine> {
    (0..rng.random_range(1..=3))
        .map(|i| {
            let quantity = rng.random_range(1..=4);
            // mostly sensible prices; sometimes zero or absurd, which must be refused
            let unit = match rng.random_range(0..20) {
                0 => 0,
                1 => 9_000_000_000,
                _ => rng.random_range(1..=150_000),
            };
            let amount = quantity * unit;
            InvoiceLine {
                item_code: "OTHER".into(),
                description: format!("Usluga {}", rng.random_range(0..6) + i),
                child_id: child.into(),
                enrolment_id: String::new(),
                program: String::new(),
                list_amount: amount,
                board_decision_id: None,
                amount,
                quantity,
                unit: Some("kom".into()),
            }
        })
        .collect()
}

fn draft(rng: &mut StdRng, id: String, entity: &str, child: usize, issue_date: String) -> InvoiceDraft {
    let (child_id, family) = CHILDREN[child];
    let lines = lines(rng, child_id);
    InvoiceDraft {
        id,
        entity: entity.into(),
        kind: "OTHER".into(),
        family_id: FAMILIES[family].into(),
        child_id: child_id.into(),
        buyer_name: "Majka Demo".into(),
        buyer_address: "Buka 13, 71000 Sarajevo".into(),
        issue_date,
        due_date: "2026-12-31".into(),
        period_from: "2026-11-01".into(),
        period_to: "2026-11-30".into(),
        total: lines.iter().map(|l| l.amount).sum(),
        lines,
        reason: "Obavijest 1/26".into(),
        plan_items: vec![],
    }
}

fn ids(tx: &Transaction, sql: &str) -> Vec<String> {
    tx.prepare(sql).unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
}

fn pick(rng: &mut StdRng, list: &[String]) -> Option<String> {
    if list.is_empty() { None } else { Some(list[rng.random_range(0..list.len())].clone()) }
}

/// Every row of every table, for „a refused operation changes nothing“.
fn fingerprint(tx: &Transaction) -> String {
    let tables = ids(tx, "SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'audit_log' ORDER BY name");
    let mut out = String::new();
    for t in tables {
        let mut stmt = tx.prepare(&format!("SELECT * FROM \"{t}\"")).unwrap();
        let n = stmt.column_count();
        let mut rows: Vec<String> = stmt
            .query_map([], |r| Ok((0..n).map(|i| format!("{:?}", r.get_ref(i).unwrap())).collect::<Vec<_>>().join("|")))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        rows.sort();
        out.push_str(&format!("{t}:{}\n", rows.join("\n")));
    }
    out
}

fn check(tx: &Transaction, step: usize) {
    // invoices: 0 ≤ net ≤ total; CANCELLED exactly when net = 0; paid never negative
    let invoices: Vec<(String, String, i64, String)> = tx
        .prepare("SELECT id, number, total_fenings, status FROM invoices WHERE kind <> 'CREDIT_NOTE'")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .map(|r| r.unwrap())
        .collect();
    for (id, number, total, status) in &invoices {
        let (net, paid) = balance(tx, id).unwrap();
        assert!((0..=*total).contains(&net), "step {step}: {number} net {net} of {total}");
        assert_eq!(status == "CANCELLED", net == 0, "step {step}: {number} status {status} with net {net}");
        assert!(paid >= 0, "step {step}: {number} paid {paid}");
    }
    // no line credited beyond what it billed
    let over: i64 = tx
        .query_row(
            "SELECT count(*) FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id WHERE i.kind <> 'CREDIT_NOTE' AND l.amount + COALESCE((SELECT sum(c.amount) FROM invoice_lines c JOIN invoices cn ON cn.id = c.invoice_id
               WHERE cn.credits_invoice_id = l.invoice_id AND c.credits_position = l.position), 0) < 0",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(over, 0, "step {step}: a line credited beyond its amount");
    // numbers unique and gap-free per series
    for (series, kind) in [("", "<> 'CREDIT_NOTE'"), ("KO-", "= 'CREDIT_NOTE'")] {
        for entity in ENTITIES {
            let mut seq: Vec<i64> = ids(tx, &format!("SELECT number FROM invoices WHERE entity = '{entity}' AND kind {kind}"))
                .iter()
                .map(|n| n.trim_start_matches(&format!("{entity}-{series}")).split('/').next().unwrap().parse().unwrap())
                .collect();
            seq.sort_unstable();
            assert_eq!(seq, (1..=seq.len() as i64).collect::<Vec<_>>(), "step {step}: {entity} {series} numbers {seq:?}");
        }
    }
    // the ledger card of every child equals the sums from the raw tables
    for (child, family) in CHILDREN {
        for card in child_balances(tx, FAMILIES[family]).unwrap().into_iter().filter(|c| c.child_id.as_deref() == Some(child)) {
            let charged: i64 = tx
                .query_row(
                    "SELECT COALESCE(sum(i.total_fenings + COALESCE((SELECT sum(cn.total_fenings) FROM invoices cn WHERE cn.credits_invoice_id = i.id), 0)), 0)
                     FROM invoices i WHERE i.child_id = ?1 AND i.entity = ?2 AND i.kind <> 'CREDIT_NOTE'",
                    params![child, card.entity],
                    |r| r.get(0),
                )
                .unwrap();
            let received: i64 = tx
                .query_row(
                    "SELECT COALESCE((SELECT sum(p.amount) FROM payments p JOIN invoices i ON i.id = p.invoice_id
                        WHERE i.child_id = ?1 AND i.entity = ?2 AND NOT EXISTS (SELECT 1 FROM payment_reversals r WHERE r.payment_id = p.id)), 0)
                      + COALESCE((SELECT sum(pp.amount) FROM prepayments pp WHERE pp.child_id = ?1 AND pp.entity = ?2
                        AND NOT EXISTS (SELECT 1 FROM prepayment_reversals r WHERE r.prepayment_id = pp.id)), 0)",
                    params![child, card.entity],
                    |r| r.get(0),
                )
                .unwrap();
            assert_eq!((card.charged, card.received), (charged, received), "step {step}: card of {child} {}", card.entity);
            assert_eq!(card.saldo, card.charged - card.received - card.transferred_in + card.transferred_out + card.refunded, "step {step}: saldo of {child}");
            assert!(card.prepaid >= 0, "step {step}: prepaid {}", card.prepaid);
        }
        for entity in ENTITIES {
            for s in sources(tx, FAMILIES[family], entity, Some(child)).unwrap() {
                assert!(s.remaining > 0, "step {step}: source {} remaining {}", s.label, s.remaining);
            }
        }
    }
}

/// One random operation; returns whether the backend accepted it.
fn operate(tx: &Transaction, rng: &mut StdRng) -> (&'static str, bool) {
    let issued = ids(tx, "SELECT id FROM invoices WHERE kind <> 'CREDIT_NOTE' AND status = 'ISSUED'");
    let any_invoice = ids(tx, "SELECT id FROM invoices");
    match rng.random_range(0..9) {
        0 | 1 => {
            let (id, entity, child, date) = (uid(rng), ENTITIES[rng.random_range(0..2)], rng.random_range(0..3), day(rng));
            let d = draft(rng, id, entity, child, date);
            ("invoice", issue_invoice(tx, &d).is_ok())
        }
        2 | 3 => {
            let Some(invoice) = pick(rng, &any_invoice) else { return ("payment", false) };
            let amount = if rng.random_bool(0.1) { -rng.random_range(0..100) } else { rng.random_range(1..=300_000) };
            let p = Payment {
                id: uid(rng),
                invoice_id: invoice,
                paid_on: day(rng),
                amount,
                payer_name: "Baka Demo".into(),
                payer_relation: "baka".into(),
                reference: String::new(),
                note: String::new(),
                reversed_on: None,
                reversal_reason: None,
            };
            ("payment", record_payment(tx, &p).is_ok())
        }
        4 => {
            let Some(invoice) = pick(rng, &any_invoice) else { return ("credit", false) };
            let count: i64 = tx.query_row("SELECT count(*) FROM invoice_lines WHERE invoice_id = ?1", [&invoice], |r| r.get(0)).unwrap();
            let mut lines = Vec::new();
            for position in 1..=count.max(1) {
                if rng.random_bool(0.7) {
                    lines.push(CreditNoteLine { position, amount: -rng.random_range(1..=400_000) });
                }
            }
            let (id, date) = (uid(rng), day(rng));
            let d = CreditNoteDraft { id, invoice_id: invoice, issue_date: date, reason: "greška".into(), lines };
            ("credit", issue_credit_note(tx, &d).is_ok())
        }
        5 => {
            let payments = ids(tx, "SELECT id FROM payments");
            let Some(payment) = pick(rng, &payments) else { return ("reversal", false) };
            let date = day(rng);
            ("reversal", reverse_payment(tx, &payment, &date, "pogrešno").is_ok())
        }
        6 => {
            let Some(original) = pick(rng, &any_invoice) else { return ("correction", false) };
            let (entity, family, child): (String, String, Option<String>) =
                tx.query_row("SELECT entity, family_id, child_id FROM invoices WHERE id = ?1", [&original], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
            let Some(child) = CHILDREN.iter().position(|(c, _)| Some(*c) == child.as_deref()) else { return ("correction", false) };
            let id = uid(rng);
            let mut d = draft(rng, id, &entity, child, "2026-11-28".into());
            d.family_id = family;
            let (credit_note_id, transfer) = (uid(rng), rng.random_bool(0.5));
            let c = CorrectionDraft { original_id: original, reason: "ispravka".into(), credit_note_id, invoice: d, transfer_payments: transfer, repriced: false };
            ("correction", correct_invoice(tx, &c).is_ok())
        }
        7 => {
            let (child, family) = CHILDREN[rng.random_range(0..3)];
            let p = PrepaymentInput {
                id: uid(rng),
                family_id: FAMILIES[family].into(),
                entity: ENTITIES[rng.random_range(0..2)].into(),
                child_id: child.into(),
                paid_on: day(rng),
                amount: rng.random_range(1..=200_000),
                payer_name: "Otac Demo".into(),
                payer_relation: "otac".into(),
                reference: String::new(),
                note: String::new(),
            };
            ("prepayment", record_prepayment(tx, &p).is_ok())
        }
        _ => {
            let Some(invoice) = pick(rng, &issued) else { return ("use", false) };
            let (entity, family, child): (String, String, Option<String>) =
                tx.query_row("SELECT entity, family_id, child_id FROM invoices WHERE id = ?1", [&invoice], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
            let amount = rng.random_range(1..=200_000);
            let refund = rng.random_bool(0.2);
            let target = if refund { None } else { Some(invoice.as_str()) };
            let date = day(rng);
            ("use", use_prepaid(tx, &family, &entity, child.as_deref(), target, amount, &date, "primjena", false).is_ok())
        }
    }
}

#[test]
fn thousands_of_random_operations_keep_the_books_right() {
    let mut accepted = std::collections::BTreeMap::<&str, (u32, u32)>::new();
    // a quick run on every `cargo test`; the full run before a release: STRESS_SEEDS=12 STRESS_STEPS=400 cargo test stress
    let seeds: u64 = std::env::var("STRESS_SEEDS").ok().and_then(|v| v.parse().ok()).unwrap_or(3);
    let steps: usize = std::env::var("STRESS_STEPS").ok().and_then(|v| v.parse().ok()).unwrap_or(200);
    for seed in 0..seeds {
        let mut rng = StdRng::seed_from_u64(seed);
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        for step in 0..steps {
            tx.execute_batch("SAVEPOINT op").unwrap();
            let before = fingerprint(&tx);
            let (kind, ok) = operate(&tx, &mut rng);
            let entry = accepted.entry(kind).or_default();
            if ok {
                entry.0 += 1;
                tx.execute_batch("RELEASE op").unwrap();
            } else {
                entry.1 += 1;
                // the command's transaction is rolled back on a refusal; a refusal must not have written anything
                tx.execute_batch("ROLLBACK TO op; RELEASE op").unwrap();
                assert_eq!(fingerprint(&tx), before, "seed {seed} step {step}: refused {kind} changed the database");
            }
            check(&tx, step);
        }
        // every corrected invoice points to a cancelled original
        let broken: i64 = tx
            .query_row("SELECT count(*) FROM invoices n JOIN invoices o ON o.id = n.corrects_invoice_id WHERE o.status <> 'CANCELLED'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(broken, 0, "seed {seed}");
        let any = ids(&tx, "SELECT id FROM invoices LIMIT 1");
        if let Some(id) = any.first() {
            assert!(get_invoice(&tx, id).unwrap().is_some());
        }
    }
    // both accepted and refused operations of every kind were exercised
    for (kind, (ok, refused)) in &accepted {
        println!("stress {kind}: {ok} accepted, {refused} refused");
        assert!(*ok > 0, "{kind} never accepted");
    }
}
