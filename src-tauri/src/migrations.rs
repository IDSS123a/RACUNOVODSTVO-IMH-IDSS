//! Numbered schema migrations (Commander A-6). Applied in order and tracked in
//! `PRAGMA user_version`. A migration is never edited after release — add a new one.

use rusqlite::Connection;

use crate::error::{AppError, AppResult};

/// (version, SQL) — embedded at compile time from `src-tauri/migrations/`.
const MIGRATIONS: &[(i64, &str)] = &[
    (1, include_str!("../migrations/001_initial_schema.sql")),
    (2, include_str!("../migrations/002_families.sql")),
    (3, include_str!("../migrations/003_invoices.sql")),
    (4, include_str!("../migrations/004_invoice_per_child.sql")),
    (5, include_str!("../migrations/005_board_rules_breakfast.sql")),
    (6, include_str!("../migrations/006_institution_invoice_note.sql")),
    (7, include_str!("../migrations/007_enrolment_fee_guard.sql")),
    (8, include_str!("../migrations/008_legacy_import.sql")),
    (9, include_str!("../migrations/009_legacy_import_findings.sql")),
    (10, include_str!("../migrations/010_credit_notes.sql")),
    (11, include_str!("../migrations/011_credit_note_line_position.sql")),
    (12, include_str!("../migrations/012_imh_pdv_note.sql")),
    (13, include_str!("../migrations/013_invoice_line_quantity.sql")),
    (14, include_str!("../migrations/014_invoice_line_unit_free.sql")),
    (15, include_str!("../migrations/015_toddler_group.sql")),
    (16, include_str!("../migrations/016_child_prepayments.sql")),
    (17, include_str!("../migrations/017_enrolment_age_confirmation.sql")),
    (18, include_str!("../migrations/018_family_address_parts.sql")),
    (19, include_str!("../migrations/019_invoice_correction.sql")),
];

/// Latest schema version this build understands.
pub fn latest_version() -> i64 {
    MIGRATIONS.last().map(|(version, _)| *version).unwrap_or(0)
}

pub fn current_version(conn: &Connection) -> AppResult<i64> {
    Ok(conn.query_row("PRAGMA user_version", [], |row| row.get(0))?)
}

/// Apply all pending migrations, each in its own transaction.
/// Foreign keys are OFF while migrating (SQLite's procedure for rebuilding a table, used by 008);
/// every migration must leave `PRAGMA foreign_key_check` empty, otherwise it is rolled back.
pub fn apply(conn: &mut Connection) -> AppResult<()> {
    let current = current_version(conn)?;
    if current > latest_version() {
        return Err(AppError::Conflict(format!(
            "baza je novije verzije ({current}) od aplikacije ({}) — instalirajte noviju verziju aplikacije",
            latest_version()
        )));
    }
    conn.execute_batch("PRAGMA foreign_keys = OFF;")?;
    let result = apply_pending(conn, current);
    conn.execute_batch("PRAGMA foreign_keys = ON;")?;
    result
}

fn apply_pending(conn: &mut Connection, current: i64) -> AppResult<()> {
    for (version, sql) in MIGRATIONS.iter().filter(|(version, _)| *version > current) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        let violations: i64 = tx.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |row| row.get(0))?;
        if violations > 0 {
            return Err(AppError::Conflict(format!("migracija {version} bi narušila veze u bazi ({violations})")));
        }
        tx.pragma_update(None, "user_version", version)?;
        tx.commit()?;
    }
    Ok(())
}

/// Refuse to restore a backup that is not a database of this application.
pub fn validate_restorable(conn: &Connection) -> AppResult<()> {
    let version = current_version(conn)?;
    if version < 1 || version > latest_version() {
        return Err(AppError::Validation(format!("rezervna kopija ima nepoznatu verziju šeme ({version})")));
    }
    let has_core: i64 = conn.query_row(
        "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('legal_entities','price_list_items','audit_log')",
        [],
        |row| row.get(0),
    )?;
    if has_core != 3 {
        return Err(AppError::Validation("rezervna kopija nije baza ove aplikacije".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rebuild_008_keeps_data_links_and_guards() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 7) {
            conn.execute_batch(sql).unwrap();
            conn.pragma_update(None, "user_version", version).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO families(id, display_name, created_at) VALUES ('f', 'Test', 'x');
             INSERT INTO children(id, family_id, first_name, last_name, date_of_birth, residency, created_at)
               VALUES ('c', 'f', 'A', 'T', '2021-01-01', 'DOMESTIC', 'x');
             INSERT INTO enrolments(id, child_id, program, school_year, starts_on, status, created_at)
               VALUES ('e', 'c', 'TODDLERS', '2026/2027', '2026-09-01', 'ACTIVE', 'x');
             INSERT INTO invoices(id, number, entity, kind, family_id, child_id, buyer_name, issue_date, due_date,
                                  period_from, period_to, total_fenings, status, created_at)
               VALUES ('i', 'IMH-001/26', 'IMH', 'MONTHLY', 'f', 'c', 'B', '2026-10-01', '2026-10-05',
                       '2026-10-01', '2026-10-31', 71000, 'ISSUED', 'x');
             INSERT INTO invoice_lines(id, invoice_id, position, item_code, description, child_id, enrolment_id, program,
                                       list_amount, amount)
               VALUES ('l', 'i', 1, 'TUITION', 'S', 'c', 'e', 'TODDLERS', 71000, 71000);
             INSERT INTO payments(id, invoice_id, paid_on, amount, payer_name, created_at) VALUES ('p', 'i', '2026-10-02', 100, 'B', 'x');",
        )
        .unwrap();
        apply(&mut conn).unwrap();
        assert_eq!(current_version(&conn).unwrap(), latest_version());
        let kept: (String, i64, String) = conn
            .query_row(
                "SELECT c.date_of_birth, i.total_fenings, i.source FROM invoices i JOIN children c ON c.id = i.child_id",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(kept, ("2021-01-01".to_string(), 71000, "APP".to_string()));
        let fk: bool = conn.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).unwrap();
        assert!(fk, "foreign keys must be back on");
        // links and guards still hold after the rebuild
        assert!(conn.execute("DELETE FROM children WHERE id = 'c'", []).is_err());
        assert!(conn
            .execute(
                "INSERT INTO invoices(id, number, entity, kind, family_id, child_id, buyer_name, issue_date, due_date,
                                      period_from, period_to, total_fenings, status, created_at)
                 VALUES ('i2', 'IMH-002/26', 'IMH', 'MONTHLY', 'f', 'c', 'B', '2026-10-01', '2026-10-05',
                         '2026-10-01', '2026-10-31', 1, 'ISSUED', 'x')",
                [],
            )
            .is_err());
        assert!(conn
            .execute(
                "INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, issue_date, due_date,
                                      period_from, period_to, total_fenings, status, created_at)
                 VALUES ('i3', 'IMH-003/26', 'IMH', 'OTHER', 'f', 'B', '2026-10-01', '2026-10-05', '2026-10-01', '2026-10-31', -5, 'ISSUED', 'x')",
                [],
            )
            .is_err(), "negative totals only for imported invoices");
        conn.execute(
            "INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, issue_date, due_date,
                                  period_from, period_to, total_fenings, status, created_at, source)
             VALUES ('k', 'IDSS KO-33/26', 'IDSS', 'CREDIT_NOTE', 'f', 'B', '2026-10-01', '2026-10-01', '2026-10-01', '2026-10-31', -12500, 'ISSUED', 'x', 'LEGACY')",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO children(id, family_id, first_name, last_name, residency, created_at, import_review) VALUES ('c2', 'f', 'B', 'T', 'DOMESTIC', 'x', 1)", [])
            .unwrap();
    }

    /// E-19: migration 010 rebuilds `invoices` under existing data of every kind (app and legacy invoices,
    /// credit notes, payments, plan items, import findings) and must keep all of it and all links.
    #[test]
    fn rebuild_010_keeps_every_invoice_payment_and_link() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 9) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.pragma_update(None, "user_version", version).unwrap();
            tx.commit().unwrap();
        }
        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             INSERT INTO families(id, display_name, created_at) VALUES ('f', 'Test', 'x');
             INSERT INTO children(id, family_id, first_name, last_name, date_of_birth, residency, created_at)
               VALUES ('c', 'f', 'A', 'T', '2016-01-01', 'DOMESTIC', 'x');
             INSERT INTO enrolments(id, child_id, program, school_year, starts_on, status, created_at)
               VALUES ('e', 'c', 'PRIMARY_1_4', '2026/2027', '2026-09-01', 'ACTIVE', 'x');
             INSERT INTO invoices(id, number, entity, kind, family_id, child_id, buyer_name, issue_date, due_date,
                                  period_from, period_to, total_fenings, status, created_at)
               VALUES ('a', 'IDSS-569/26', 'IDSS', 'MONTHLY', 'f', 'c', 'B', '2026-10-01', '2026-10-05',
                       '2026-10-01', '2026-10-31', 80833, 'ISSUED', 'x');
             INSERT INTO invoice_lines(id, invoice_id, position, item_code, description, child_id, enrolment_id, program, list_amount, amount)
               VALUES ('a-1', 'a', 1, 'TUITION', 'S', 'c', 'e', 'PRIMARY_1_4', 80833, 80833);
             INSERT INTO payments(id, invoice_id, paid_on, amount, payer_name, created_at) VALUES ('p', 'a', '2026-10-02', 50000, 'B', 'x');
             INSERT INTO payment_plans(id, enrolment_id, item_code, instalments, total, created_at) VALUES ('pl', 'e', 'TUITION', 1, 80833, 'x');
             INSERT INTO payment_plan_items(plan_id, sequence, due_date, amount, invoice_id) VALUES ('pl', 1, '2026-10-05', 80833, 'a');
             INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, issue_date, due_date, period_from, period_to,
                                  total_fenings, status, created_at, source)
               VALUES ('l', 'IDSS 363/26', 'IDSS', 'OTHER', 'f', 'B', '2026-07-01', '2026-07-01', '2026-07-01', '2026-07-31', 91919, 'ISSUED', 'x', 'LEGACY'),
                      ('k33', 'IDSS KO-33/26', 'IDSS', 'CREDIT_NOTE', 'f', 'B', '2026-08-01', '2026-08-01', '2026-08-01', '2026-08-31', -25000, 'ISSUED', 'x', 'LEGACY'),
                      ('k35', 'IDSS KO-35/26', 'IDSS', 'CREDIT_NOTE', 'f', 'B', '2026-09-01', '2026-09-01', '2026-09-01', '2026-09-30', -91916, 'ISSUED', 'x', 'LEGACY');
             INSERT INTO legacy_import_findings(id, finding_key, category, severity, entity, number, invoice_id, excel_rows, reason,
                                                first_seen_at, last_seen_at, last_seen_file)
               VALUES ('g', 'CREDIT_NOTE_UNLINKED|IDSS|KO-35/26', 'CREDIT_NOTE_UNLINKED', 'REVIEW', 'IDSS', 'KO-35/26', 'k35', 'DB 9', 'r', 'x', 'x', 'f');",
        )
        .unwrap();
        let before: (i64, i64, i64) = conn
            .query_row("SELECT count(*), sum(total_fenings), (SELECT sum(amount) FROM payments) FROM invoices", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .unwrap();

        apply(&mut conn).unwrap();
        assert_eq!(current_version(&conn).unwrap(), latest_version());
        let after: (i64, i64, i64) = conn
            .query_row("SELECT count(*), sum(total_fenings), (SELECT sum(amount) FROM payments) FROM invoices", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .unwrap();
        assert_eq!(after, before, "no invoice, amount or payment lost");
        let violations: i64 = conn.query_row("SELECT count(*) FROM pragma_foreign_key_check", [], |r| r.get(0)).unwrap();
        assert_eq!(violations, 0);
        let fk: bool = conn.query_row("PRAGMA foreign_keys", [], |r| r.get(0)).unwrap();
        assert!(fk, "foreign keys must be back on");
        let seq: i64 = conn
            .query_row("SELECT last_number FROM credit_note_sequences WHERE entity = 'IDSS' AND year = 2026", [], |r| r.get(0))
            .unwrap();
        assert_eq!(seq, 35, "the credit-note series continues after the imported KO-35/26 (S1)");
        // links still hold
        assert!(conn.execute("DELETE FROM invoices WHERE id = 'a'", []).is_err(), "payments, lines and plan items still point to it");
        assert!(conn.execute("DELETE FROM invoices WHERE id = 'k35'", []).is_err(), "the finding still points to it");
        // the new guards
        let credit_note = |id: &str, credits: Option<&str>, total: i64, reason: &str| {
            conn.execute(
                "INSERT INTO invoices(id, number, entity, kind, family_id, child_id, buyer_name, issue_date, due_date, period_from, period_to,
                                      total_fenings, status, created_at, credits_invoice_id, reason)
                 VALUES (?1, ?1, 'IDSS', 'CREDIT_NOTE', 'f', 'c', 'B', '2026-11-01', '2026-11-01', '2026-10-01', '2026-10-31', ?2, 'ISSUED', 'x', ?3, ?4)",
                rusqlite::params![id, total, credits, reason],
            )
        };
        assert!(credit_note("n1", None, -100, "razlog").is_err(), "an app credit note must point to its invoice");
        assert!(credit_note("n2", Some("a"), -100, " ").is_err(), "an app credit note needs a reason");
        assert!(credit_note("n3", Some("a"), 100, "razlog").is_err(), "a credit note is negative");
        credit_note("IDSS-KO-036/26", Some("a"), -30833, "pogrešan iznos").unwrap();
        assert!(conn
            .execute(
                "INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, issue_date, due_date, period_from, period_to,
                                      total_fenings, status, created_at, credits_invoice_id)
                 VALUES ('x', 'IDSS-570/26', 'IDSS', 'OTHER', 'f', 'B', '2026-11-01', '2026-11-01', '2026-11-01', '2026-11-30', 100, 'ISSUED', 'x', 'a')",
                [],
            )
            .is_err(), "only a credit note may point to another invoice");
        conn.execute("INSERT INTO payment_reversals(id, payment_id, reversed_on, reason, created_at) VALUES ('r', 'p', '2026-11-02', 'pogrešan račun', 'x')", [])
            .unwrap();
        assert!(conn
            .execute("INSERT INTO payment_reversals(id, payment_id, reversed_on, reason, created_at) VALUES ('r2', 'p', '2026-11-02', 'opet', 'x')", [])
            .is_err(), "a payment is reversed at most once");
        assert!(conn
            .execute("INSERT INTO credit_movements(id, from_invoice_id, amount, moved_on, note, created_at) VALUES ('m', 'a', 0, '2026-11-02', 'n', 'x')", [])
            .is_err(), "a movement moves money");
    }

    /// L-S3-11: a database that applied 010 before the credit-note line position was split into 011
    /// (the trial database on the developer PC) gets the column from 011, and the invoice detail works.
    #[test]
    fn a_database_at_010_gets_the_credit_note_line_position_from_011() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 10) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.pragma_update(None, "user_version", version).unwrap();
            tx.commit().unwrap();
        }
        let has_column = |conn: &Connection| -> bool {
            conn.query_row("SELECT count(*) FROM pragma_table_info('invoice_lines') WHERE name = 'credits_position'", [], |r| {
                r.get::<_, i64>(0)
            })
            .unwrap()
                == 1
        };
        assert!(!has_column(&conn), "the state of the trial database before the fix");
        conn.execute_batch(
            "INSERT INTO families(id, display_name, created_at) VALUES ('f', 'T', 'x');
             INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, issue_date, due_date, period_from, period_to,
                                  total_fenings, status, created_at)
               VALUES ('i', 'IMH-001/26', 'IMH', 'OTHER', 'f', 'B', '2026-10-01', '2026-10-05', '2026-10-01', '2026-10-31', 100, 'ISSUED', 'x');",
        )
        .unwrap();
        assert!(crate::invoices::get_invoice(&conn, "i").is_err(), "the invoice detail failed exactly like on the trial database");
        apply(&mut conn).unwrap();
        assert!(has_column(&conn));
        assert_eq!(current_version(&conn).unwrap(), latest_version());
        assert!(crate::invoices::get_invoice(&conn, "i").unwrap().is_some(), "the invoice detail works after 011");
    }

    /// F1 / SPEC C6: 012 gives IMH the document's PDV sentence only while its note is empty; IDSS and any note an
    /// operator entered are never touched.
    #[test]
    fn migration_012_sets_the_imh_pdv_note_only_when_empty() {
        let prepare = |imh_note: &str| -> Connection {
            let mut conn = Connection::open_in_memory().unwrap();
            for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 11) {
                let tx = conn.transaction().unwrap();
                tx.execute_batch(sql).unwrap();
                tx.pragma_update(None, "user_version", version).unwrap();
                tx.commit().unwrap();
            }
            for code in ["IMH", "IDSS"] {
                conn.execute(
                    "INSERT INTO legal_entities(code, full_name, short_name, address, tax_id, registration_number, bank_name,
                                                bank_account, iban, swift, updated_at, invoice_note)
                     VALUES (?1, 'F', 'S', 'A', 'T', 'R', 'B', 'BA', 'I', 'S', 'x', ?2)",
                    rusqlite::params![code, if code == "IMH" { imh_note } else { "" }],
                )
                .unwrap();
            }
            apply(&mut conn).unwrap();
            conn
        };
        let note = |conn: &Connection, code: &str| -> String {
            conn.query_row("SELECT invoice_note FROM legal_entities WHERE code = ?1", [code], |r| r.get(0)).unwrap()
        };
        let empty = prepare("  ");
        assert_eq!(note(&empty, "IMH"), "PPU nije obveznik PDV-a, u skladu sa članom 24. stav 1. tačka 4. Zakona o PDV.");
        assert_eq!(note(&empty, "IDSS"), "", "IDSS waits for the accountant");
        let entered = prepare("Tekst koji je unijela operaterka.");
        assert_eq!(note(&entered, "IMH"), "Tekst koji je unijela operaterka.", "an entered note is never overwritten");
    }

    /// F2 / E-19: a database at 012 with issued lines gets quantity 1 and no unit on every existing line, and the
    /// invoice reads back unchanged; the new columns reject a bad quantity or unit.
    #[test]
    fn migration_013_keeps_existing_lines_at_quantity_one() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 12) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.pragma_update(None, "user_version", version).unwrap();
            tx.commit().unwrap();
        }
        conn.execute_batch(
            "INSERT INTO families(id, display_name, created_at) VALUES ('f', 'T', 'x');
             INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, issue_date, due_date, period_from, period_to,
                                  total_fenings, status, created_at)
               VALUES ('i', 'IMH-001/26', 'IMH', 'OTHER', 'f', 'B', '2026-10-01', '2026-10-05', '2026-10-01', '2026-10-31', 71000, 'ISSUED', 'x');
             INSERT INTO invoice_lines(id, invoice_id, position, item_code, description, list_amount, amount)
               VALUES ('i-1', 'i', 1, 'TUITION', 'Školarina', 71000, 71000);",
        )
        .unwrap();
        apply(&mut conn).unwrap();
        assert_eq!(current_version(&conn).unwrap(), latest_version());
        let (quantity, unit): (i64, Option<String>) =
            conn.query_row("SELECT quantity, unit FROM invoice_lines WHERE id = 'i-1'", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!((quantity, unit), (1, None));
        let detail = crate::invoices::get_invoice(&conn, "i").unwrap().unwrap();
        assert_eq!(detail.lines[0].quantity, 1);
        assert_eq!(detail.lines[0].amount, 71000);
        assert!(conn.execute("UPDATE invoice_lines SET quantity = 0 WHERE id = 'i-1'", []).is_err());
        assert!(conn.execute("UPDATE invoice_lines SET quantity = 1000 WHERE id = 'i-1'", []).is_err());
        // since 014 any short unit is accepted (Director, 2026-11-22); empty, padded, digits or too long are not
        assert!(conn.execute("UPDATE invoice_lines SET unit = 'sedm.' WHERE id = 'i-1'", []).is_ok());
        for bad in ["", " srv", "12", "sedmicaaaaa"] {
            assert!(conn.execute("UPDATE invoice_lines SET unit = ?1 WHERE id = 'i-1'", [bad]).is_err(), "{bad:?}");
        }
    }

    /// 014: rebuilding the line table keeps every column of every existing line, including credit-note positions,
    /// quantities and units, and the foreign keys still hold.
    #[test]
    fn migration_014_keeps_every_line_unchanged() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 13) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.pragma_update(None, "user_version", version).unwrap();
            tx.commit().unwrap();
        }
        conn.execute_batch(
            "INSERT INTO families(id, display_name, created_at) VALUES ('f', 'T', 'x');
             INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, issue_date, due_date, period_from, period_to,
                                  total_fenings, status, created_at)
               VALUES ('i', 'IMH-001/26', 'IMH', 'OTHER', 'f', 'B', '2026-10-01', '2026-10-05', '2026-10-01', '2026-10-31', 45150, 'ISSUED', 'x');
             INSERT INTO invoice_lines(id, invoice_id, position, item_code, description, list_amount, amount, quantity, unit, credits_position)
               VALUES ('i-1', 'i', 1, 'OTHER', 'Ljetna škola', 45150, 45150, 3, 'srv', NULL),
                      ('i-2', 'i', 2, 'OTHER', 'Materijal', 0, 0, 1, 'kom', 1);",
        )
        .unwrap();
        // id, quantity, unit, credits_position, amount
        type LineRow = (String, i64, Option<String>, Option<i64>, i64);
        let before: Vec<LineRow> = conn
            .prepare("SELECT id, quantity, unit, credits_position, amount FROM invoice_lines ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        apply(&mut conn).unwrap();
        assert_eq!(current_version(&conn).unwrap(), latest_version());
        let after: Vec<LineRow> = conn
            .prepare("SELECT id, quantity, unit, credits_position, amount FROM invoice_lines ORDER BY id")
            .unwrap()
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert_eq!(before, after);
        assert!(conn.execute("INSERT INTO invoice_lines(id, invoice_id, position, item_code, description, list_amount, amount) VALUES ('x', 'missing', 1, 'OTHER', 'x', 1, 1)", []).is_err());
    }

    /// 015 (SPEC A9): an enrolment stored as PRESCHOOLERS of a child younger than 2 on its first day becomes
    /// TODDLERS; every other enrolment keeps its program.
    #[test]
    fn migration_015_moves_children_under_two_to_toddlers() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 14) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.pragma_update(None, "user_version", version).unwrap();
            tx.commit().unwrap();
        }
        conn.execute_batch(
            "INSERT INTO families(id, display_name, created_at) VALUES ('f', 'T', 'x');
             INSERT INTO children(id, family_id, first_name, last_name, date_of_birth, residency, created_at) VALUES
               ('baby', 'f', 'A', 'T', '2025-01-10', 'DOMESTIC', 'x'),
               ('two', 'f', 'B', 'T', '2024-09-01', 'DOMESTIC', 'x'),
               ('old', 'f', 'C', 'T', '2022-05-05', 'DOMESTIC', 'x'),
               ('nodob', 'f', 'D', 'T', NULL, 'DOMESTIC', 'x');
             INSERT INTO enrolments(id, child_id, program, school_year, starts_on, status, created_at) VALUES
               ('e-baby', 'baby', 'PRESCHOOLERS', '2026/2027', '2026-09-01', 'ACTIVE', 'x'),
               ('e-two', 'two', 'PRESCHOOLERS', '2026/2027', '2026-09-01', 'ACTIVE', 'x'),
               ('e-old', 'old', 'PRESCHOOLERS', '2026/2027', '2026-09-01', 'ACTIVE', 'x'),
               ('e-nodob', 'nodob', 'PRESCHOOLERS', '2026/2027', '2026-09-01', 'ACTIVE', 'x');",
        )
        .unwrap();
        apply(&mut conn).unwrap();
        let program = |id: &str| -> String { conn.query_row("SELECT program FROM enrolments WHERE id = ?1", [id], |r| r.get(0)).unwrap() };
        assert_eq!(program("e-baby"), "TODDLERS");
        assert_eq!(program("e-two"), "PRESCHOOLERS", "exactly 2 on the first day stays Preschoolers");
        assert_eq!(program("e-old"), "PRESCHOOLERS");
        assert_eq!(program("e-nodob"), "PRESCHOOLERS");
    }

    /// 016 (specs/family-advance): existing payments keep everything (relation „nije zabilježeno“ = ''), and an
    /// excess already on an invoice (IMH-897/26: 1.000 KM due, 2 × 1.000 KM paid) is the child's prepayment.
    #[test]
    fn migration_016_keeps_payments_and_turns_an_existing_excess_into_the_childs_prepayment() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 15) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.pragma_update(None, "user_version", version).unwrap();
            tx.commit().unwrap();
        }
        conn.execute_batch(
            "INSERT INTO families(id, display_name, created_at) VALUES ('f', 'T', 'x');
             INSERT INTO children(id, family_id, first_name, last_name, date_of_birth, residency, created_at)
               VALUES ('c', 'f', 'A', 'T', '2022-01-01', 'DOMESTIC', 'x');
             INSERT INTO invoices(id, number, entity, kind, family_id, child_id, buyer_name, issue_date, due_date, period_from, period_to,
                                  total_fenings, status, created_at)
               VALUES ('i', 'IMH-897/26', 'IMH', 'OTHER', 'f', 'c', 'B', '2026-11-27', '2026-12-05', '2026-11-01', '2026-11-30', 100000, 'ISSUED', 'x');
             INSERT INTO payments(id, invoice_id, paid_on, amount, payer_name, created_at)
               VALUES ('p1', 'i', '2026-11-27', 100000, 'B', 'x'), ('p2', 'i', '2026-11-27', 100000, 'B', 'x');",
        )
        .unwrap();
        apply(&mut conn).unwrap();
        let relations: Vec<String> =
            conn.prepare("SELECT payer_relation FROM payments ORDER BY id").unwrap().query_map([], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect();
        assert_eq!(relations, vec!["", ""]);
        let card = crate::prepayments::child_balances(&conn, "f").unwrap();
        assert_eq!(card.len(), 1);
        assert_eq!((card[0].charged, card[0].received, card[0].prepaid, card[0].saldo), (100000, 200000, 100000, -100000));
    }

    /// 018 (specs/registration-validation §D): every example of address-cases.json is split exactly as the Rust rule
    /// does; `address` and the issued invoice's `buyer_address` stay unchanged.
    #[test]
    fn migration_018_splits_existing_addresses_by_the_shared_examples() {
        let mut conn = Connection::open_in_memory().unwrap();
        for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= 17) {
            let tx = conn.transaction().unwrap();
            tx.execute_batch(sql).unwrap();
            tx.pragma_update(None, "user_version", version).unwrap();
            tx.commit().unwrap();
        }
        let cases = crate::formats::address_cases();
        let cases = cases["split"].as_array().unwrap();
        for (i, case) in cases.iter().enumerate() {
            conn.execute(
                "INSERT INTO families(id, display_name, address, created_at) VALUES (?1, 'T', ?2, 'x')",
                rusqlite::params![format!("f{i}"), case["input"].as_str().unwrap()],
            )
            .unwrap();
        }
        conn.execute_batch(
            "INSERT INTO invoices(id, number, entity, kind, family_id, buyer_name, buyer_address, issue_date, due_date, period_from, period_to,
                                  total_fenings, status, created_at)
               VALUES ('i', 'IMH-1/26', 'IMH', 'OTHER', 'f0', 'B', 'Stara adresa 1, 71000 Sarajevo', '2026-11-27', '2026-12-05',
                       '2026-11-01', '2026-11-30', 100, 'ISSUED', 'x');",
        )
        .unwrap();
        apply(&mut conn).unwrap();
        for (i, case) in cases.iter().enumerate() {
            let (address, street, postal, place, country): (String, String, String, String, String) = conn
                .query_row(
                    "SELECT address, street, postal_code, place, country FROM families WHERE id = ?1",
                    [format!("f{i}")],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .unwrap();
            assert_eq!(address, case["input"].as_str().unwrap(), "address unchanged");
            assert_eq!((street.as_str(), postal.as_str(), place.as_str()), (
                case["street"].as_str().unwrap(),
                case["postalCode"].as_str().unwrap(),
                case["place"].as_str().unwrap()
            ), "{case}");
            assert_eq!(country, "Bosna i Hercegovina");
            let rust = crate::formats::split_address(case["input"].as_str().unwrap());
            assert_eq!((rust.street, rust.postal_code, rust.place), (street, postal, place), "SQL and Rust agree");
        }
        let buyer: String = conn.query_row("SELECT buyer_address FROM invoices WHERE id = 'i'", [], |r| r.get(0)).unwrap();
        assert_eq!(buyer, "Stara adresa 1, 71000 Sarajevo");
    }

    #[test]
    fn applies_once_and_is_idempotent() {
        let mut conn = Connection::open_in_memory().unwrap();
        apply(&mut conn).unwrap();
        assert_eq!(current_version(&conn).unwrap(), latest_version());
        apply(&mut conn).unwrap();
        validate_restorable(&conn).unwrap();
    }

    #[test]
    fn constraints_reject_bad_amounts_and_programs() {
        let mut conn = Connection::open_in_memory().unwrap();
        apply(&mut conn).unwrap();
        let negative = conn.execute(
            "INSERT INTO price_list_items(school_year, program, item, residency, tier, basis, amount_fenings, source)
             VALUES ('2026/2027','TODDLERS','TUITION','DOMESTIC','FIRST','MONTHLY',-1,'x')",
            [],
        );
        assert!(negative.is_err());
        let unknown_program = conn.execute(
            "INSERT INTO price_list_items(school_year, program, item, residency, tier, basis, amount_fenings, source)
             VALUES ('2026/2027','NURSERY','TUITION','DOMESTIC','FIRST','MONTHLY',1,'x')",
            [],
        );
        assert!(unknown_program.is_err());
    }

    #[test]
    fn rejects_foreign_database() {
        let conn = Connection::open_in_memory().unwrap();
        assert!(validate_restorable(&conn).is_err());
    }
}
