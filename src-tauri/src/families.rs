//! SQL for families, guardians, children and enrolments (Commander A-3).
//! Business rules (payer, uniqueness, transitions) are validated in TypeScript
//! (`src/features/families/domain.ts`); the database adds CHECK / UNIQUE guards.

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::repository::now;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Family {
    pub id: String,
    pub display_name: String,
    /// The one line printed on invoices, composed from the parts on save (specs/registration-validation §D).
    pub address: String,
    /// The address in parts (migration 018). All empty = only `address` was sent (import): it is split on save.
    #[serde(default)]
    pub street: String,
    #[serde(default)]
    pub postal_code: String,
    #[serde(default)]
    pub place: String,
    #[serde(default)]
    pub country: String,
}

impl Family {
    /// The parts to save: those sent, or the one-line address split by the rule of migration 018.
    fn address_parts(&self) -> crate::formats::AddressParts {
        if self.street.trim().is_empty() && self.postal_code.trim().is_empty() && self.place.trim().is_empty() {
            return crate::formats::split_address(&self.address);
        }
        let country = if self.country.trim().is_empty() { crate::formats::HOME_COUNTRY.into() } else { self.country.clone() };
        crate::formats::AddressParts { street: self.street.clone(), postal_code: self.postal_code.clone(), place: self.place.clone(), country }
    }
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Guardian {
    pub id: String,
    pub family_id: String,
    pub full_name: String,
    pub role: String,
    pub email: String,
    pub phone: String,
    pub iban: String,
    pub is_payer: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Child {
    pub id: String,
    pub family_id: String,
    pub first_name: String,
    pub last_name: String,
    /// None for children imported from the previous solution until the operator enters it (BR-32).
    pub date_of_birth: Option<String>,
    pub residency: String,
    pub citizen_bih: bool,
    pub residence_ks: bool,
    /// Imported data the operator still has to check (date of birth, residency); cleared on save.
    #[serde(default)]
    pub import_review: bool,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Enrolment {
    pub id: String,
    pub child_id: String,
    pub program: String,
    pub school_year: String,
    pub starts_on: String,
    pub ends_on: Option<String>,
    pub status: String,
    /// The day the operator confirmed an enrolment outside the usual age of its program (Director, 2026-11-28: „aplikacija
    /// prati i sugeriše ali ne odbija. Operator je taj koji će potvrditi“). None = not confirmed, or not needed.
    #[serde(default)]
    pub age_confirmed_on: Option<String>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FamilySummary {
    pub id: String,
    pub display_name: String,
    pub child_count: i64,
    pub payer_name: Option<String>,
    /// No postal code or place yet (an address migration 018 could not split): listed in „Za provjeru“.
    pub address_incomplete: bool,
    /// The street as saved (the whole old address when it could not be split), for completing it in „Za provjeru“.
    pub street: String,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct FamilyDetail {
    pub family: Family,
    pub guardians: Vec<Guardian>,
    pub children: Vec<Child>,
    pub enrolments: Vec<Enrolment>,
}

/// Map a UNIQUE / CHECK violation to a specific, friendly conflict (E-5: precise errors before generic).
fn constraint_to_conflict(error: rusqlite::Error, message: &str) -> AppError {
    match &error {
        rusqlite::Error::SqliteFailure(code, _) if code.code == rusqlite::ErrorCode::ConstraintViolation => {
            AppError::Conflict(message.into())
        }
        _ => AppError::Database(error),
    }
}

pub fn list_families(conn: &Connection) -> AppResult<Vec<FamilySummary>> {
    let mut stmt = conn.prepare(
        "SELECT f.id, f.display_name,
                (SELECT count(*) FROM children c WHERE c.family_id = f.id),
                (SELECT g.full_name FROM guardians g WHERE g.family_id = f.id AND g.is_payer = 1),
                (trim(f.postal_code) = '' OR trim(f.place) = ''),
                f.street
         FROM families f ORDER BY f.display_name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(FamilySummary {
            id: r.get(0)?,
            display_name: r.get(1)?,
            child_count: r.get(2)?,
            payer_name: r.get(3)?,
            address_incomplete: r.get(4)?,
            street: r.get(5)?,
        })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

/// One enrolment of a school year without any name (dashboard counts, specs/dashboard-audit D1).
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EnrolmentOverview {
    pub family_id: String,
    pub child_id: String,
    pub program: String,
    pub status: String,
}

pub fn enrolment_overview(conn: &Connection, school_year: &str) -> AppResult<Vec<EnrolmentOverview>> {
    let mut stmt = conn.prepare(
        "SELECT c.family_id, e.child_id, e.program, e.status FROM enrolments e JOIN children c ON c.id = e.child_id
         WHERE e.school_year = ?1 ORDER BY e.id",
    )?;
    let rows = stmt.query_map(params![school_year], |r| {
        Ok(EnrolmentOverview { family_id: r.get(0)?, child_id: r.get(1)?, program: r.get(2)?, status: r.get(3)? })
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

pub fn get_family(conn: &Connection, family_id: &str) -> AppResult<Option<FamilyDetail>> {
    let family = conn
        .query_row(
            "SELECT id, display_name, address, street, postal_code, place, country FROM families WHERE id = ?1",
            params![family_id],
            |r| {
                Ok(Family {
                    id: r.get(0)?,
                    display_name: r.get(1)?,
                    address: r.get(2)?,
                    street: r.get(3)?,
                    postal_code: r.get(4)?,
                    place: r.get(5)?,
                    country: r.get(6)?,
                })
            },
        )
        .optional()?;
    let Some(family) = family else { return Ok(None) };

    let mut stmt = conn.prepare(
        "SELECT id, family_id, full_name, role, email, phone, iban, is_payer FROM guardians
         WHERE family_id = ?1 ORDER BY is_payer DESC, full_name",
    )?;
    let guardians = stmt
        .query_map(params![family_id], |r| {
            Ok(Guardian {
                id: r.get(0)?,
                family_id: r.get(1)?,
                full_name: r.get(2)?,
                role: r.get(3)?,
                email: r.get(4)?,
                phone: r.get(5)?,
                iban: r.get(6)?,
                is_payer: r.get::<_, i64>(7)? == 1,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut stmt = conn.prepare(
        "SELECT id, family_id, first_name, last_name, date_of_birth, residency, citizen_bih, residence_ks, import_review
         FROM children WHERE family_id = ?1 ORDER BY date_of_birth IS NULL, date_of_birth, first_name",
    )?;
    let children = stmt
        .query_map(params![family_id], |r| {
            Ok(Child {
                id: r.get(0)?,
                family_id: r.get(1)?,
                first_name: r.get(2)?,
                last_name: r.get(3)?,
                date_of_birth: r.get(4)?,
                residency: r.get(5)?,
                citizen_bih: r.get::<_, i64>(6)? == 1,
                residence_ks: r.get::<_, i64>(7)? == 1,
                import_review: r.get::<_, i64>(8)? == 1,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut stmt = conn.prepare(
        "SELECT e.id, e.child_id, e.program, e.school_year, e.starts_on, e.ends_on, e.status, e.age_confirmed_on
         FROM enrolments e JOIN children c ON c.id = e.child_id
         WHERE c.family_id = ?1 ORDER BY e.school_year DESC, e.starts_on",
    )?;
    let enrolments = stmt
        .query_map(params![family_id], |r| {
            Ok(Enrolment {
                id: r.get(0)?,
                child_id: r.get(1)?,
                program: r.get(2)?,
                school_year: r.get(3)?,
                starts_on: r.get(4)?,
                ends_on: r.get(5)?,
                status: r.get(6)?,
                age_confirmed_on: r.get(7)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    Ok(Some(FamilyDetail { family, guardians, children, enrolments }))
}

/// Save a family from the family form (specs/registration-validation §D, D3): a new family needs a complete address in
/// its canonical form; an existing one may keep an incomplete address (red note and „Za provjeru“ until completed),
/// but a complete address is always checked. Then as `save_family`.
pub fn save_family_from_form(tx: &Transaction, family: &Family, guardians: &[Guardian]) -> AppResult<()> {
    let parts = family.address_parts();
    let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM families WHERE id = ?1)", params![family.id], |r| r.get(0))?;
    if crate::formats::is_address_complete(&parts) {
        if !crate::formats::is_canonical_address(&parts) {
            return Err(AppError::Validation(
                "adresa nije u dozvoljenom formatu (ulica i broj, poštanski broj, mjesto i država; npr. Buka 13, 71000 Sarajevo)".into(),
            ));
        }
    } else if !exists {
        return Err(AppError::Validation("unesite cijelu adresu: ulica i broj, poštanski broj i mjesto".into()));
    }
    save_family(tx, family, guardians)
}

/// Years invoices, credit notes and payments are kept (Director, 2026-11-28, G2; BR-21).
pub const RETENTION_YEARS: i32 = 20;

pub const ANONYMISED: &str = "Anonimizirano";

/// The first day a family may be anonymised: 20 years after its newest invoice (None = it has no invoice).
pub fn anonymisable_from(conn: &Connection, family_id: &str) -> AppResult<Option<String>> {
    let newest: Option<String> = conn.query_row("SELECT max(issue_date) FROM invoices WHERE family_id = ?1", params![family_id], |r| r.get(0))?;
    Ok(newest.map(|date| {
        let year: i32 = date[..4].parse().unwrap_or(0);
        let (month, day) = (&date[5..7], &date[8..10]);
        // 29 February has no anniversary in most years: the next day
        let day = if month == "02" && day == "29" { "28" } else { day };
        format!("{:04}-{month}-{day}", year + RETENTION_YEARS)
    }))
}

/// „Anonimiziraj porodicu“ (specs/gdpr; Director, 2026-11-28: G2 20 years, G3 child data permanent): after the
/// retention period the names, contacts and IBAN of the parents, the street and the buyer and payer names on
/// invoices and payments become „Anonimizirano“. Amounts, numbers, dates, postal code and place stay for the books;
/// the children are never touched. A family without invoices is deleted instead („Obriši“).
pub fn anonymise_family(tx: &Transaction, family_id: &str, today: &str) -> AppResult<()> {
    let Some(from) = anonymisable_from(tx, family_id)? else {
        return Err(AppError::Conflict("porodica nema računa — koristite „Obriši“".into()));
    };
    if today < from.as_str() {
        return Err(AppError::Conflict(format!(
            "rok čuvanja od {RETENTION_YEARS} godina još traje — porodica se može anonimizirati od {}.{}.{}.",
            &from[8..10],
            &from[5..7],
            &from[..4]
        )));
    }
    let changed = tx.execute(
        "UPDATE families SET display_name = ?2, street = ?2, address = ?2 || CASE WHEN postal_code <> '' OR place <> ''
           THEN ', ' || trim(postal_code || ' ' || place) ELSE '' END WHERE id = ?1",
        params![family_id, ANONYMISED],
    )?;
    if changed != 1 {
        return Err(AppError::NotFound("porodica ne postoji".into()));
    }
    tx.execute("UPDATE guardians SET full_name = ?2, email = '', phone = '', iban = '' WHERE family_id = ?1", params![family_id, ANONYMISED])?;
    tx.execute("UPDATE invoices SET buyer_name = ?2, buyer_address = ?2 WHERE family_id = ?1", params![family_id, ANONYMISED])?;
    tx.execute(
        "UPDATE payments SET payer_name = ?2 WHERE invoice_id IN (SELECT id FROM invoices WHERE family_id = ?1)",
        params![family_id, ANONYMISED],
    )?;
    tx.execute("UPDATE prepayments SET payer_name = ?2 WHERE family_id = ?1", params![family_id, ANONYMISED])?;
    Ok(())
}

/// „Za provjeru“ → „Porodice s nepotpunom adresom“ (Director, 2026-11-28: „Tabela s dugmetom“): the operator completes
/// one family's address in place; only a complete, canonical address is accepted. Guardians and name are not touched.
pub fn complete_family_address(tx: &Transaction, family_id: &str, parts: &crate::formats::AddressParts) -> AppResult<()> {
    if !crate::formats::is_address_complete(parts) || !crate::formats::is_canonical_address(parts) {
        return Err(AppError::Validation(
            "adresa nije potpuna ili nije u dozvoljenom formatu (npr. Buka 13, 71000 Sarajevo)".into(),
        ));
    }
    let changed = tx.execute(
        "UPDATE families SET street = ?2, postal_code = ?3, place = ?4, country = ?5, address = ?6 WHERE id = ?1",
        params![family_id, parts.street, parts.postal_code, parts.place, parts.country, crate::formats::address_line(parts)],
    )?;
    if changed == 0 {
        return Err(AppError::NotFound("porodica ne postoji".into()));
    }
    Ok(())
}

/// Save a family and replace its guardian list. Exactly one payer is checked here too (defence in depth).
/// The address is saved in parts and `address` is always the line composed from them (the import sends only the
/// line: it is split by the rule of migration 018).
pub fn save_family(tx: &Transaction, family: &Family, guardians: &[Guardian]) -> AppResult<()> {
    if guardians.iter().filter(|g| g.is_payer).count() != 1 {
        return Err(AppError::Validation("porodica mora imati tačno jednog platioca".into()));
    }
    if guardians.iter().any(|g| g.family_id != family.id) {
        return Err(AppError::Validation("roditelj pripada drugoj porodici".into()));
    }
    crate::formats::check_name(&family.display_name, "naziv porodice")?;
    // canonical formats, checked again on save (DL-P017); empty stays allowed
    for g in guardians {
        crate::formats::check_name(&g.full_name, "ime i prezime roditelja")?;
        crate::formats::check_phone(&g.phone, "telefon roditelja")?;
        crate::formats::check_email(&g.email, "e-mail roditelja")?;
        crate::formats::check_iban(&g.iban, "IBAN roditelja")?;
    }
    let parts = family.address_parts();
    tx.execute(
        "INSERT INTO families(id, display_name, address, street, postal_code, place, country, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, address = excluded.address,
           street = excluded.street, postal_code = excluded.postal_code, place = excluded.place, country = excluded.country",
        params![
            family.id,
            family.display_name,
            crate::formats::address_line(&parts),
            parts.street,
            parts.postal_code,
            parts.place,
            parts.country,
            now()
        ],
    )?;
    // WHY clear the payer flag first: the partial UNIQUE index allows one payer at a time,
    // so moving the payer role between guardians would otherwise collide mid-update.
    tx.execute("UPDATE guardians SET is_payer = 0 WHERE family_id = ?1", params![family.id])?;
    let keep: Vec<&str> = guardians.iter().map(|g| g.id.as_str()).collect();
    let existing: Vec<String> = tx
        .prepare("SELECT id FROM guardians WHERE family_id = ?1")?
        .query_map(params![family.id], |r| r.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    for id in existing.iter().filter(|id| !keep.contains(&id.as_str())) {
        tx.execute("DELETE FROM guardians WHERE id = ?1", params![id])?;
    }
    for g in guardians {
        tx.execute(
            "INSERT INTO guardians(id, family_id, full_name, role, email, phone, iban, is_payer, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET full_name = excluded.full_name, role = excluded.role, email = excluded.email,
               phone = excluded.phone, iban = excluded.iban, is_payer = excluded.is_payer",
            params![g.id, g.family_id, g.full_name, g.role, g.email, g.phone, g.iban, g.is_payer as i64, now()],
        )?;
    }
    Ok(())
}

/// Completed years between two ISO dates.
fn age_on(date_of_birth: &str, date: &str) -> Option<i32> {
    let year = |d: &str| d.get(0..4).and_then(|y| y.parse::<i32>().ok());
    let (born, on) = (year(date_of_birth)?, year(date)?);
    let years = on - born;
    Some(if date.get(5..)? < date_of_birth.get(5..)? { years - 1 } else { years })
}

/// Oldest age of a child of the institutions on the day it is saved.
const CHILD_MAX_AGE: i32 = 16;

pub fn save_child(tx: &Transaction, c: &Child) -> AppResult<()> {
    crate::formats::check_name(&c.first_name, "ime djeteta")?;
    crate::formats::check_name(&c.last_name, "prezime djeteta")?;
    // the same child twice in one family (same name and date of birth) is always a mistake (SPEC §B)
    if let Some(dob) = c.date_of_birth.as_deref() {
        let twins: i64 = tx.query_row(
            "SELECT count(*) FROM children WHERE family_id = ?1 AND id <> ?2 AND date_of_birth = ?3
               AND lower(trim(first_name)) = lower(trim(?4)) AND lower(trim(last_name)) = lower(trim(?5))",
            params![c.family_id, c.id, dob, c.first_name, c.last_name],
            |r| r.get(0),
        )?;
        if twins > 0 {
            return Err(AppError::Conflict("isto dijete (ime, prezime i datum rođenja) već postoji u ovoj porodici".into()));
        }
    }
    if let Some(dob) = c.date_of_birth.as_deref() {
        let today = chrono::Local::now().format("%Y-%m-%d").to_string();
        if dob > today.as_str() {
            return Err(AppError::Validation("datum rođenja ne može biti u budućnosti".into()));
        }
        if age_on(dob, &today).is_some_and(|age| age > CHILD_MAX_AGE) {
            return Err(AppError::Validation(format!("dijete bi imalo više od {CHILD_MAX_AGE} godina — provjerite datum rođenja")));
        }
    }
    // the usual age is advice, not a rule (Director, 2026-11-28): a changed date of birth is saved, and the open
    // enrolments of the child lose an earlier age confirmation, so the operator looks at them again
    let stored_dob: Option<Option<String>> =
        tx.query_row("SELECT date_of_birth FROM children WHERE id = ?1", params![c.id], |r| r.get(0)).optional()?;
    if stored_dob.is_some_and(|dob| dob != c.date_of_birth) {
        tx.execute(
            "UPDATE enrolments SET age_confirmed_on = NULL WHERE child_id = ?1 AND status NOT IN ('WITHDRAWN', 'COMPLETED')",
            params![c.id],
        )?;
    }
    let affected = tx.execute(
        "INSERT INTO children(id, family_id, first_name, last_name, date_of_birth, residency, citizen_bih, residence_ks, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET first_name = excluded.first_name, last_name = excluded.last_name,
           date_of_birth = excluded.date_of_birth, residency = excluded.residency,
           citizen_bih = excluded.citizen_bih, residence_ks = excluded.residence_ks,
           import_review = 0",
        params![
            c.id, c.family_id, c.first_name, c.last_name, c.date_of_birth, c.residency,
            c.citizen_bih as i64, c.residence_ks as i64, now()
        ],
    )?;
    if affected != 1 {
        return Err(AppError::NotFound("dijete nije sačuvano".into()));
    }
    Ok(())
}

/// Save an enrolment; true when this save adds the operator's age confirmation (for the audit log).
pub fn save_enrolment(tx: &Transaction, e: &Enrolment) -> AppResult<bool> {
    let dob: Option<String> = tx
        .query_row("SELECT date_of_birth FROM children WHERE id = ?1", params![e.child_id], |r| r.get(0))
        .optional()?
        .flatten();
    // the start lies in the school year of the enrolment (September to August), the end not before the start
    let start_year: i32 = e.school_year.get(0..4).and_then(|y| y.parse().ok()).ok_or_else(|| AppError::Validation("neispravna školska godina".into()))?;
    let (from, to) = (format!("{start_year}-09-01"), format!("{}-08-31", start_year + 1));
    if e.starts_on.as_str() < from.as_str() || e.starts_on.as_str() > to.as_str() {
        return Err(AppError::Validation(format!("početak pohađanja mora biti u školskoj godini {} (od {from} do {to})", e.school_year)));
    }
    if e.ends_on.as_deref().is_some_and(|end| end < e.starts_on.as_str()) {
        return Err(AppError::Validation("datum završetka ne može biti prije početka".into()));
    }
    if dob.as_deref().is_some_and(|d| e.starts_on.as_str() < d) {
        return Err(AppError::Validation("početak pohađanja je prije rođenja djeteta — provjerite datum početka ili datum rođenja".into()));
    }
    // the age is advice, not a rule (Director, 2026-11-28): an enrolment outside the usual age of its program is saved,
    // with the operator's confirmation (`age_confirmed_on`) written by the screen that asked for it
    let confirmed_before: Option<Option<String>> =
        tx.query_row("SELECT age_confirmed_on FROM enrolments WHERE id = ?1", params![e.id], |r| r.get(0)).optional()?;
    let newly_confirmed = e.age_confirmed_on.is_some() && confirmed_before.flatten().is_none();
    tx.execute(
        "INSERT INTO enrolments(id, child_id, program, school_year, starts_on, ends_on, status, created_at, age_confirmed_on)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET program = excluded.program, school_year = excluded.school_year,
           starts_on = excluded.starts_on, ends_on = excluded.ends_on, status = excluded.status,
           age_confirmed_on = excluded.age_confirmed_on",
        params![e.id, e.child_id, e.program, e.school_year, e.starts_on, e.ends_on, e.status, now(), e.age_confirmed_on],
    )
    .map_err(|err| constraint_to_conflict(err, "dijete već ima aktivan upis u istoj ustanovi za tu školsku godinu"))?;
    Ok(newly_confirmed)
}

/// „Potvrdi upis“: the operator confirms an enrolment outside the usual age of its program (Director, 2026-11-28).
pub fn confirm_enrolment_age(tx: &Transaction, enrolment_id: &str, on: &str) -> AppResult<()> {
    let affected = tx.execute("UPDATE enrolments SET age_confirmed_on = ?1 WHERE id = ?2", params![on, enrolment_id])?;
    if affected != 1 {
        return Err(AppError::NotFound("upis ne postoji".into()));
    }
    Ok(())
}

/// Move an active IMH kindergarten enrolment to the other group from a day (SPEC registration-validation A9).
/// Only Toddlers ↔ Preschoolers; the child's age on that day must fit the new group. It is the same enrolment: no new
/// enrolment fee, deposit or materials, the same price, and issued invoices do not change.
pub fn change_enrolment_group(tx: &Transaction, enrolment_id: &str, program: &str, from: &str, age_confirmed_on: Option<&str>) -> AppResult<String> {
    if !matches!(program, "TODDLERS" | "PRESCHOOLERS") {
        return Err(AppError::Validation("grupa je Toddlers ili Preschoolers".into()));
    }
    let found: Option<(String, String, String, Option<String>)> = tx
        .query_row(
            "SELECT e.program, e.status, e.starts_on, c.date_of_birth FROM enrolments e JOIN children c ON c.id = e.child_id WHERE e.id = ?1",
            params![enrolment_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    let Some((current, status, starts_on, _dob)) = found else { return Err(AppError::NotFound("upis ne postoji".into())) };
    if !matches!(current.as_str(), "TODDLERS" | "PRESCHOOLERS") {
        return Err(AppError::Validation("grupa se mijenja samo u IMH vrtiću (Toddlers / Preschoolers)".into()));
    }
    if current == program {
        return Err(AppError::Validation("dijete je već u toj grupi".into()));
    }
    if !matches!(status.as_str(), "AWAITING_ENROLMENT_PAYMENT" | "ACTIVE" | "WITHDRAWAL_NOTIFIED" | "SUSPENDED") {
        return Err(AppError::Validation("grupa se mijenja samo na aktivnom upisu".into()));
    }
    if from < starts_on.as_str() {
        return Err(AppError::Validation("promjena ne može biti prije početka upisa".into()));
    }
    // the age is advice (Director, 2026-11-28): the screen asks for the confirmation, which is stored with the change
    tx.execute(
        "UPDATE enrolments SET program = ?1, age_confirmed_on = ?2 WHERE id = ?3",
        params![program, age_confirmed_on, enrolment_id],
    )?;
    Ok(current)
}

fn count(tx: &Transaction, sql: &str, id: &str) -> AppResult<i64> {
    Ok(tx.query_row(sql, params![id], |r| r.get(0))?)
}

/// The number of an issued invoice that bills this child or enrolment, if any. Accounting records are never deleted:
/// a billed child is withdrawn instead (BR-13–BR-15).
fn first_invoice_of(tx: &Transaction, child_id: Option<&str>, enrolment_id: Option<&str>) -> AppResult<Option<String>> {
    Ok(tx
        .query_row(
            "SELECT i.number FROM invoices i
             WHERE (?1 IS NOT NULL AND i.child_id = ?1)
                OR i.id IN (SELECT l.invoice_id FROM invoice_lines l
                            WHERE (?1 IS NOT NULL AND l.child_id = ?1) OR (?2 IS NOT NULL AND l.enrolment_id = ?2))
             ORDER BY i.issue_date LIMIT 1",
            params![child_id, enrolment_id],
            |r| r.get(0),
        )
        .optional()?)
}

/// Delete an enrolment entered by mistake (Director, 2026-11-21: deleting an entered item must work), whatever its
/// status, as long as it was never invoiced. Its payment plans (no instalment invoiced) and breakfast go with it.
pub fn delete_enrolment(tx: &Transaction, enrolment_id: &str) -> AppResult<()> {
    if count(tx, "SELECT count(*) FROM enrolments WHERE id = ?1", enrolment_id)? == 0 {
        return Err(AppError::NotFound("upis ne postoji".into()));
    }
    if let Some(number) = first_invoice_of(tx, None, Some(enrolment_id))? {
        return Err(AppError::Conflict(format!("upis je već fakturisan (račun {number}) — ne briše se, koristite ispis djeteta")));
    }
    let invoiced_plan = count(
        tx,
        "SELECT count(*) FROM payment_plan_items i JOIN payment_plans p ON p.id = i.plan_id
         WHERE p.enrolment_id = ?1 AND i.invoice_id IS NOT NULL",
        enrolment_id,
    )?;
    if invoiced_plan > 0 {
        return Err(AppError::Conflict("plan plaćanja ovog upisa ima fakturisane rate — ne briše se, koristite ispis".into()));
    }
    tx.execute(
        "DELETE FROM payment_plan_items WHERE plan_id IN (SELECT id FROM payment_plans WHERE enrolment_id = ?1)",
        params![enrolment_id],
    )?;
    tx.execute("DELETE FROM payment_plans WHERE enrolment_id = ?1", params![enrolment_id])?;
    tx.execute("DELETE FROM enrolment_breakfast WHERE enrolment_id = ?1", params![enrolment_id])?;
    tx.execute("DELETE FROM enrolments WHERE id = ?1", params![enrolment_id])?;
    Ok(())
}

/// Delete a child entered by mistake, with its never-invoiced enrolments, in one transaction.
/// A child with an invoice or a board decision is never deleted.
pub fn delete_child(tx: &Transaction, child_id: &str) -> AppResult<()> {
    if let Some(number) = first_invoice_of(tx, Some(child_id), None)? {
        return Err(AppError::Conflict(format!("dijete ima račun ({number}) — ne briše se, koristite ispis")));
    }
    let decisions = count(tx, "SELECT count(*) FROM board_decisions WHERE child_id = ?1", child_id)?;
    if decisions > 0 {
        return Err(AppError::Conflict(format!("dijete ima {decisions} odluk(a) odbora — ne briše se")));
    }
    let enrolments: Vec<String> = tx
        .prepare("SELECT id FROM enrolments WHERE child_id = ?1")?
        .query_map(params![child_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for enrolment in &enrolments {
        delete_enrolment(tx, enrolment)?;
    }
    let affected = tx.execute("DELETE FROM children WHERE id = ?1", params![child_id])?;
    if affected != 1 {
        return Err(AppError::NotFound("dijete ne postoji".into()));
    }
    Ok(())
}

/// Delete a family entered by mistake, with its children and guardians, when none of it was ever invoiced.
pub fn delete_family(tx: &Transaction, family_id: &str) -> AppResult<()> {
    let invoiced: Option<String> = tx
        .query_row("SELECT number FROM invoices WHERE family_id = ?1 LIMIT 1", params![family_id], |r| r.get(0))
        .optional()?;
    if let Some(number) = invoiced {
        return Err(AppError::Conflict(format!("porodica ima račune ({number}) — ne briše se")));
    }
    let children: Vec<String> = tx
        .prepare("SELECT id FROM children WHERE family_id = ?1")?
        .query_map(params![family_id], |r| r.get(0))?
        .collect::<Result<_, _>>()?;
    for child in &children {
        delete_child(tx, child)?;
    }
    tx.execute("DELETE FROM guardians WHERE family_id = ?1", params![family_id])?;
    let affected = tx.execute("DELETE FROM families WHERE id = ?1", params![family_id])?;
    if affected != 1 {
        return Err(AppError::NotFound("porodica ne postoji".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::migrations;

    const F: &str = "00000000-0000-4000-8000-000000000001";

    fn db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        migrations::apply(&mut conn).unwrap();
        conn
    }

    fn guardian(id: &str, payer: bool) -> Guardian {
        Guardian {
            id: id.into(),
            family_id: F.into(),
            // a name of letters only (the backend refuses digits in a name, SPEC registration-validation A5)
            full_name: format!("Roditelj {}", id.chars().map(|c| if c.is_ascii_digit() { char::from(b'A' + (c as u8 - b'0')) } else { c }).collect::<String>()),
            role: "MOTHER".into(),
            email: "".into(),
            phone: "".into(),
            iban: "BA39 1990 4900 5848 7943".into(),
            is_payer: payer,
        }
    }

    fn child(id: &str) -> Child {
        Child {
            id: id.into(),
            family_id: F.into(),
            first_name: "Ana".into(),
            last_name: "Test".into(),
            date_of_birth: Some("2023-03-01".into()),
            import_review: false,
            residency: "DOMESTIC".into(),
            citizen_bih: true,
            residence_ks: false,
        }
    }

    fn enrolment(id: &str, program: &str, status: &str) -> Enrolment {
        Enrolment {
            id: id.into(),
            child_id: "c1".into(),
            program: program.into(),
            school_year: "2026/2027".into(),
            starts_on: "2026-09-01".into(),
            ends_on: None,
            status: status.into(),
            age_confirmed_on: None,
        }
    }

    /// Director, 2026-11-22: a kindergarten enrolment for a child born in 1998 was accepted. The backend refuses a
    /// child older than 16. The usual age of a program is advice since 2026-11-28 („aplikacija prati i sugeriše ali ne
    /// odbija“): an enrolment outside it is saved, with the operator's confirmation when the screen asked for it.
    #[test]
    fn date_of_birth_must_fit_the_child_and_the_program() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        let mut adult = child("c1");
        adult.date_of_birth = Some("1998-01-01".into());
        assert!(matches!(save_child(&tx, &adult), Err(AppError::Validation(_))));
        let mut future = child("c1");
        future.date_of_birth = Some("2999-01-01".into());
        assert!(save_child(&tx, &future).is_err());

        save_child(&tx, &child("c1")).unwrap(); // born 2023-03-01: 3 years old on 2026-09-01
        assert!(save_enrolment(&tx, &enrolment("e1", "PRESCHOOLERS", "ACTIVE")).is_ok());
        let confirmed = Enrolment { age_confirmed_on: Some("2026-11-28".into()), ..enrolment("e2", "PRIMARY_5_9", "ACTIVE") };
        assert!(save_enrolment(&tx, &confirmed).unwrap(), "a new confirmation is reported for the audit log");
        assert!(!save_enrolment(&tx, &confirmed).unwrap(), "saved again: nothing new");
        let stored: Option<String> = tx.query_row("SELECT age_confirmed_on FROM enrolments WHERE id = 'e2'", [], |r| r.get(0)).unwrap();
        assert_eq!(stored.as_deref(), Some("2026-11-28"));
        // an imported child without a date of birth is not judged here
        let mut unknown = child("c2");
        unknown.date_of_birth = None;
        save_child(&tx, &unknown).unwrap();
        let mut e = enrolment("e3", "PRIMARY_5_9", "ACTIVE");
        e.child_id = "c2".into();
        assert!(save_enrolment(&tx, &e).is_ok());
        assert_eq!((age_on("2020-09-02", "2026-09-01"), age_on("2020-09-01", "2026-09-01")), (Some(5), Some(6)));
    }

    /// SPEC A9: „Promijeni grupu“ moves Toddlers ↔ Preschoolers on the same enrolment, from a day; nothing else can be
    /// changed this way. The age is advice (2026-11-28): the confirmation given on the screen is stored with the change.
    #[test]
    fn group_change_toddlers_preschoolers() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &Child { date_of_birth: Some("2024-03-01".into()), ..child("c1") }).unwrap(); // 2 y 6 m on 2026-09-01
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "ACTIVE")).unwrap();
        assert_eq!(change_enrolment_group(&tx, "e1", "PRESCHOOLERS", "2026-10-01", None).unwrap(), "TODDLERS");
        let program: String = tx.query_row("SELECT program FROM enrolments WHERE id = 'e1'", [], |r| r.get(0)).unwrap();
        assert_eq!(program, "PRESCHOOLERS");
        // back to Toddlers, also after the 4th birthday when the operator confirmed it
        assert!(change_enrolment_group(&tx, "e1", "TODDLERS", "2028-03-01", Some("2026-11-28")).is_ok());
        let confirmed: Option<String> = tx.query_row("SELECT age_confirmed_on FROM enrolments WHERE id = 'e1'", [], |r| r.get(0)).unwrap();
        assert_eq!(confirmed.as_deref(), Some("2026-11-28"));
        assert!(change_enrolment_group(&tx, "e1", "PRESCHOOLERS", "2026-11-01", None).is_ok());
        assert!(change_enrolment_group(&tx, "e1", "TODDLERS", "2026-11-01", None).is_ok());
        // before the start of the enrolment, to the same group, or to another program: refused
        assert!(change_enrolment_group(&tx, "e1", "PRESCHOOLERS", "2026-08-01", None).is_err());
        assert!(change_enrolment_group(&tx, "e1", "TODDLERS", "2026-11-02", None).is_err());
        assert!(change_enrolment_group(&tx, "e1", "PRIMARY_1_4", "2026-11-02", None).is_err());
        // a withdrawn enrolment keeps its group
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "WITHDRAWN")).unwrap();
        assert!(change_enrolment_group(&tx, "e1", "PRESCHOOLERS", "2026-12-01", None).is_err());
    }

    /// SPEC §B: the same child (name and date of birth) twice in one family is refused by the backend; a different
    /// birth date, or saving the child itself again, is fine.
    #[test]
    fn the_same_child_twice_in_one_family_is_refused() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        save_child(&tx, &child("c1")).unwrap(); // the same record again
        assert!(matches!(save_child(&tx, &Child { id: "c2".into(), ..child("c2") }), Err(AppError::Conflict(_))));
        assert!(save_child(&tx, &Child { id: "c3".into(), date_of_birth: Some("2024-06-01".into()), ..child("c3") }).is_ok());
    }

    /// Director, 2026-11-27: a start in 2025 for the school year 2026/2027, before the child's birth, was accepted.
    #[test]
    fn enrolment_start_inside_the_school_year_and_after_the_birth() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &Child { date_of_birth: Some("2026-11-13".into()), ..child("c1") }).unwrap();
        let mut early = enrolment("e1", "TODDLERS", "AWAITING_ENROLMENT_PAYMENT");
        early.starts_on = "2025-01-02".into();
        assert!(matches!(save_enrolment(&tx, &early), Err(AppError::Validation(ref m)) if m.contains("školskoj godini")));
        let mut before_birth = enrolment("e1", "TODDLERS", "AWAITING_ENROLMENT_PAYMENT");
        before_birth.starts_on = "2026-10-01".into();
        assert!(matches!(save_enrolment(&tx, &before_birth), Err(AppError::Validation(ref m)) if m.contains("prije rođenja")));
        let mut fine = enrolment("e1", "TODDLERS", "AWAITING_ENROLMENT_PAYMENT");
        fine.starts_on = "2027-02-01".into();
        assert!(save_enrolment(&tx, &fine).is_ok());
        let mut backwards = fine.clone();
        backwards.ends_on = Some("2027-01-01".into());
        assert!(save_enrolment(&tx, &backwards).is_err());
    }

    /// Director, 2026-11-28: the age is advice. A corrected date of birth is saved, and the open enrolments of the child
    /// lose an earlier confirmation, so the operator looks at them again; a withdrawn enrolment keeps it.
    #[test]
    fn a_changed_date_of_birth_clears_the_age_confirmation_of_open_enrolments() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        let confirmed = |id: &str, status: &str| Enrolment { age_confirmed_on: Some("2026-11-28".into()), ..enrolment(id, "TODDLERS", status) };
        save_enrolment(&tx, &confirmed("e1", "ACTIVE")).unwrap();
        save_enrolment(&tx, &Enrolment { school_year: "2025/2026".into(), starts_on: "2025-09-01".into(), ..confirmed("e0", "COMPLETED") }).unwrap();
        let read = |id: &str| -> Option<String> { tx.query_row("SELECT age_confirmed_on FROM enrolments WHERE id = ?1", [id], |r| r.get(0)).unwrap() };
        save_child(&tx, &child("c1")).unwrap();
        assert!(read("e1").is_some(), "the same date of birth keeps the confirmation");
        save_child(&tx, &Child { date_of_birth: Some("2020-01-01".into()), ..child("c1") }).unwrap();
        assert_eq!((read("e1"), read("e0").is_some()), (None, true));
    }

    /// Director, 2026-11-28: an enrolment saved before the age checks (a child born 1998 in Preschoolers) could be neither
    /// withdrawn nor deleted (it was invoiced). The age never blocks a save now; it is advice with a confirmation.
    #[test]
    fn an_enrolment_that_does_not_fit_the_age_can_still_be_withdrawn() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        save_enrolment(&tx, &enrolment("e1", "PRESCHOOLERS", "AWAITING_ENROLMENT_PAYMENT")).unwrap();
        // as in the Director's database: the date of birth no longer fits, written before the checks existed
        tx.execute("UPDATE children SET date_of_birth = '1998-01-01' WHERE id = 'c1'", []).unwrap();
        assert!(save_enrolment(&tx, &enrolment("e1", "PRESCHOOLERS", "WITHDRAWN")).is_ok(), "withdrawing is allowed");
        // a start before the birth is still impossible
        let mut early = enrolment("e2", "PRIMARY_1_4", "ACTIVE");
        tx.execute("UPDATE children SET date_of_birth = '2026-10-01' WHERE id = 'c1'", []).unwrap();
        early.starts_on = "2026-09-01".into();
        assert!(matches!(save_enrolment(&tx, &early), Err(AppError::Validation(ref m)) if m.contains("prije rođenja")));
    }

    /// 017: confirming an enrolment outside the usual age stores the day.
    #[test]
    fn confirm_enrolment_age_stores_the_day() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        save_enrolment(&tx, &enrolment("e1", "PRIMARY_5_9", "ACTIVE")).unwrap();
        confirm_enrolment_age(&tx, "e1", "2026-11-28").unwrap();
        let day: Option<String> = tx.query_row("SELECT age_confirmed_on FROM enrolments WHERE id = 'e1'", [], |r| r.get(0)).unwrap();
        assert_eq!(day.as_deref(), Some("2026-11-28"));
        assert!(matches!(confirm_enrolment_age(&tx, "nope", "2026-11-28"), Err(AppError::NotFound(_))));
        assert!(confirm_enrolment_age(&tx, "e1", "28.11.2026").is_err(), "the column takes an ISO date only");
    }

    fn family() -> Family {
        Family { id: F.into(), display_name: "Test".into(), address: "Sarajevo".into(), ..Default::default() }
    }

    #[test]
    fn family_round_trip_and_payer_switch_e14() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true), guardian("g2", false)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "ACTIVE")).unwrap();
        // Switch the payer role — must not collide with the partial unique index.
        save_family(&tx, &family(), &[guardian("g1", false), guardian("g2", true)]).unwrap();
        tx.commit().unwrap();

        let detail = get_family(&conn, F).unwrap().unwrap();
        // the one-line address of an old caller is kept in the street, as migration 018 does
        assert_eq!(detail.family, Family { street: "Sarajevo".into(), country: crate::formats::HOME_COUNTRY.into(), ..family() });
        assert_eq!(detail.guardians, vec![guardian("g2", true), guardian("g1", false)]);
        assert_eq!(detail.children, vec![child("c1")]);
        assert_eq!(detail.enrolments, vec![enrolment("e1", "TODDLERS", "ACTIVE")]);
        let summary = list_families(&conn).unwrap();
        assert_eq!(summary[0].child_count, 1);
        assert_eq!(summary[0].payer_name.as_deref(), Some("Roditelj gC"));
    }

    #[test]
    fn database_rejects_second_active_enrolment_in_same_entity() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        // this test is about the database rule, not the age: a child without a date of birth (as imported)
        save_child(&tx, &Child { date_of_birth: None, ..child("c1") }).unwrap();
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "ACTIVE")).unwrap();
        let clash = save_enrolment(&tx, &enrolment("e2", "IDSS_PRESCHOOLERS", "ACTIVE"));
        assert!(matches!(clash, Err(AppError::Conflict(_))));
        // A school enrolment (IDSS) for the same child is allowed.
        save_enrolment(&tx, &enrolment("e3", "PRIMARY_1_4", "ACTIVE")).unwrap();
        // After withdrawal a new IMH enrolment is allowed.
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "WITHDRAWN")).unwrap();
        save_enrolment(&tx, &enrolment("e2", "IDSS_PRESCHOOLERS", "ACTIVE")).unwrap();
    }

    #[test]
    fn payer_rules_and_delete_blockers() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        assert!(save_family(&tx, &family(), &[guardian("g1", false)]).is_err());
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "ACTIVE")).unwrap();
        // Director 2026-11-21: an ACTIVE enrolment entered by mistake and never invoiced can be deleted
        delete_enrolment(&tx, "e1").unwrap();
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "ACTIVE")).unwrap();
        // a whole family entered by mistake goes in one step (children, enrolments, guardians)
        delete_family(&tx, F).unwrap();
        assert!(matches!(delete_family(&tx, F), Err(AppError::NotFound(_))));
        assert!(matches!(delete_enrolment(&tx, "e1"), Err(AppError::NotFound(_))));

        // once invoiced, nothing of it can be deleted
        save_family(&tx, &family(), &[guardian("g1", true)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        save_enrolment(&tx, &enrolment("e1", "TODDLERS", "ACTIVE")).unwrap();
        tx.execute_batch(&format!(
            "INSERT INTO invoices(id, number, entity, kind, family_id, child_id, buyer_name, issue_date, due_date, period_from,
                                  period_to, total_fenings, status, created_at)
               VALUES ('i1', 'IMH-001/26', 'IMH', 'MONTHLY', '{F}', 'c1', 'B', '2026-10-01', '2026-10-05', '2026-10-01',
                       '2026-10-31', 100, 'ISSUED', 'x');
             INSERT INTO invoice_lines(id, invoice_id, position, item_code, description, child_id, enrolment_id, program,
                                       list_amount, amount)
               VALUES ('i1-1', 'i1', 1, 'TUITION', 'x', 'c1', 'e1', 'TODDLERS', 100, 100);"
        ))
        .unwrap();
        for result in [delete_enrolment(&tx, "e1"), delete_child(&tx, "c1"), delete_family(&tx, F)] {
            let error = result.unwrap_err();
            assert!(matches!(error, AppError::Conflict(_)) && error.to_string().contains("IMH-001/26"), "{error}");
        }
    }

    /// specs/registration-validation §D, D3: a new family from the form needs a complete, canonical address; an
    /// existing family may keep an incomplete one; `address` is always the line composed from the parts.
    #[test]
    fn family_address_in_parts_from_the_form() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        let parts = |street: &str, postal: &str, place: &str, country: &str| Family {
            street: street.into(),
            postal_code: postal.into(),
            place: place.into(),
            country: country.into(),
            ..family()
        };
        let incomplete = parts("Sarajevo", "", "", "");
        assert!(save_family_from_form(&tx, &incomplete, &[guardian("g1", true)]).is_err(), "a new family needs the whole address");
        assert!(save_family_from_form(&tx, &parts("Buka 13", "69999", "Sarajevo", "Bosna i Hercegovina"), &[guardian("g1", true)]).is_err());
        assert!(save_family_from_form(&tx, &parts("buka 13", "71000", "Sarajevo", "Bosna i Hercegovina"), &[guardian("g1", true)]).is_err());

        save_family_from_form(&tx, &parts("Demo ulica 2", "10000", "Zagreb", "Hrvatska"), &[guardian("g1", true)]).unwrap();
        let saved = get_family(&tx, F).unwrap().unwrap().family;
        assert_eq!(saved.address, "Demo ulica 2, 10000 Zagreb, Hrvatska");
        assert_eq!((saved.street.as_str(), saved.postal_code.as_str(), saved.place.as_str(), saved.country.as_str()), ("Demo ulica 2", "10000", "Zagreb", "Hrvatska"));

        // an existing family may be saved with an incomplete address (e.g. only the name changes) …
        save_family_from_form(&tx, &incomplete, &[guardian("g1", true)]).unwrap();
        assert!(list_families(&tx).unwrap()[0].address_incomplete);
        assert_eq!(get_family(&tx, F).unwrap().unwrap().family.address, "Sarajevo");
        // … but a complete address is always checked
        assert!(save_family_from_form(&tx, &parts("Buka 13", "7100", "Sarajevo", "Bosna i Hercegovina"), &[guardian("g1", true)]).is_err());
        save_family_from_form(&tx, &parts("Buka 13", "71000", "Sarajevo", ""), &[guardian("g1", true)]).unwrap();
        assert_eq!(get_family(&tx, F).unwrap().unwrap().family.address, "Buka 13, 71000 Sarajevo");
        assert!(!list_families(&tx).unwrap()[0].address_incomplete);
    }

    /// The import sends only the one-line address: it is split by the rule of migration 018.
    #[test]
    fn a_one_line_address_is_split_on_save() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &Family { address: "Put života bb, 88000 Mostar, BiH".into(), ..family() }, &[guardian("g1", true)]).unwrap();
        let saved = get_family(&tx, F).unwrap().unwrap().family;
        assert_eq!((saved.street.as_str(), saved.postal_code.as_str(), saved.place.as_str()), ("Put života bb", "88000", "Mostar"));
        assert_eq!(saved.address, "Put života bb, 88000 Mostar");
    }

    #[test]
    fn completing_an_address_from_the_review_list() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &Family { address: "Buka 13".into(), ..family() }, &[guardian("g1", true)]).unwrap();
        assert!(list_families(&tx).unwrap()[0].address_incomplete);
        let parts = |postal: &str, place: &str| crate::formats::AddressParts {
            street: "Buka 13".into(),
            postal_code: postal.into(),
            place: place.into(),
            country: crate::formats::HOME_COUNTRY.into(),
        };
        assert!(complete_family_address(&tx, F, &parts("", "Sarajevo")).is_err());
        assert!(complete_family_address(&tx, F, &parts("7100", "Sarajevo")).is_err());
        assert!(complete_family_address(&tx, "nema", &parts("71000", "Sarajevo")).is_err());
        complete_family_address(&tx, F, &parts("71000", "Sarajevo")).unwrap();
        let saved = get_family(&tx, F).unwrap().unwrap();
        assert_eq!(saved.family.address, "Buka 13, 71000 Sarajevo");
        assert_eq!(saved.guardians.len(), 1, "guardians are not touched");
        assert!(!list_families(&tx).unwrap()[0].address_incomplete);
    }

    /// specs/gdpr G2/G3: only after 20 years from the newest invoice; the children and every amount stay.
    #[test]
    fn a_family_is_anonymised_only_after_twenty_years_and_the_children_stay() {
        let mut conn = db();
        let tx = conn.transaction().unwrap();
        save_family(&tx, &Family { address: "Buka 13, 71000 Sarajevo".into(), ..family() }, &[guardian("g1", true)]).unwrap();
        save_child(&tx, &child("c1")).unwrap();
        assert!(anonymise_family(&tx, F, "2050-01-01").is_err(), "no invoice: deleted instead");
        tx.execute_batch(&format!(
            "INSERT INTO invoices(id, number, entity, kind, family_id, child_id, buyer_name, buyer_address, issue_date, due_date,
                                  period_from, period_to, total_fenings, status, created_at)
               VALUES ('i', 'IMH-1/26', 'IMH', 'OTHER', '{F}', 'c1', 'Roditelj A', 'Buka 13, 71000 Sarajevo', '2026-11-10', '2026-11-20',
                       '2026-11-01', '2026-11-30', 5000, 'ISSUED', 'x');
             INSERT INTO payments(id, invoice_id, paid_on, amount, payer_name, created_at) VALUES ('p', 'i', '2026-11-12', 5000, 'Baka A', 'x');"
        ))
        .unwrap();
        assert_eq!(anonymisable_from(&tx, F).unwrap().as_deref(), Some("2046-11-10"));
        let refused = anonymise_family(&tx, F, "2046-11-09").unwrap_err().to_string();
        assert!(refused.contains("10.11.2046."), "{refused}");
        anonymise_family(&tx, F, "2046-11-10").unwrap();

        let detail = get_family(&tx, F).unwrap().unwrap();
        assert_eq!((detail.family.display_name.as_str(), detail.family.address.as_str()), (ANONYMISED, "Anonimizirano, 71000 Sarajevo"));
        assert_eq!((detail.guardians[0].full_name.as_str(), detail.guardians[0].iban.as_str()), (ANONYMISED, ""));
        assert_eq!(detail.children, vec![child("c1")], "child data is kept permanently (G3)");
        let (buyer, total, payer, amount): (String, i64, String, i64) = tx
            .query_row("SELECT i.buyer_name, i.total_fenings, p.payer_name, p.amount FROM invoices i JOIN payments p ON p.invoice_id = i.id", [], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .unwrap();
        assert_eq!((buyer.as_str(), total, payer.as_str(), amount), (ANONYMISED, 5000, ANONYMISED, 5000));
        assert!(!list_families(&tx).unwrap()[0].address_incomplete, "not listed for completion");
    }
}
