//! Tauri commands — the Application layer boundary (Commander E-6 translated per DL-P002):
//! validate → execute → persist → return. Every write is audited.
//! Inputs are additionally validated with Zod on the TypeScript side (E-2).

use std::fs;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::repository::{self as repo, Institution, MinistryApproval, PriceListItem};
use crate::store::{AppStore, DatabaseStatus};

const SETTINGS_KEY: &str = "app";
const RECOVERY_ACK_KEY: &str = "recovery_key_acknowledged";
const BACKUP_EXTENSION: &str = "fkbak";

/// GET status of the encrypted database.
#[tauri::command]
pub fn db_status(state: State<'_, AppStore>) -> AppResult<DatabaseStatus> {
    let store = state.get()?;
    store.status()
}

/// Recovery key — returned only until the operator confirms it was stored safely.
#[tauri::command]
pub fn get_recovery_key(state: State<'_, AppStore>) -> AppResult<Option<String>> {
    let store = state.get()?;
    let acknowledged = store.read(|c| repo::get_setting(c, RECOVERY_ACK_KEY))?.is_some();
    if acknowledged {
        return Ok(None);
    }
    Ok(Some(store.recovery_key()?))
}

#[tauri::command]
pub fn acknowledge_recovery_key(state: State<'_, AppStore>) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        repo::set_setting(tx, RECOVERY_ACK_KEY, "true")?;
        repo::audit(tx, "ACKNOWLEDGE", "recovery_key", "", "")
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReferenceData {
    pub institutions: Vec<Institution>,
    pub price_items: Vec<PriceListItem>,
}

/// Seed institutions and price lists on first run. Idempotent: does nothing if data exists.
/// Returns true when seeding happened.
#[tauri::command]
pub fn seed_reference_data(state: State<'_, AppStore>, data: ReferenceData) -> AppResult<bool> {
    let store = state.get()?;
    if data.institutions.is_empty() || data.price_items.is_empty() {
        return Err(AppError::Validation("reference data must not be empty".into()));
    }
    store.write(|tx| {
        if repo::count_price_items(tx)? > 0 {
            return Ok(false);
        }
        for institution in &data.institutions {
            repo::upsert_institution(tx, institution)?;
        }
        for item in &data.price_items {
            repo::insert_price_item(tx, item)?;
        }
        repo::audit(
            tx,
            "SEED",
            "reference_data",
            "",
            &format!("{} institutions, {} price items", data.institutions.len(), data.price_items.len()),
        )?;
        Ok(true)
    })
}

#[tauri::command]
pub fn list_institutions(state: State<'_, AppStore>) -> AppResult<Vec<Institution>> {
    let store = state.get()?;
    store.read(repo::list_institutions)
}

#[tauri::command]
pub fn save_institution(state: State<'_, AppStore>, institution: Institution) -> AppResult<()> {
    let store = state.get()?;
    if institution.code != "IMH" && institution.code != "IDSS" {
        return Err(AppError::Validation("unknown legal entity".into()));
    }
    // canonical formats, checked again on save (DL-P017)
    crate::formats::check_phone(&institution.phone, "telefon")?;
    crate::formats::check_phone(&institution.fax, "fax")?;
    crate::formats::check_phone(&institution.mobile, "mobitel")?;
    crate::formats::check_email(&institution.email, "e-mail")?;
    if institution.iban.is_empty() {
        return Err(AppError::Validation("IBAN ustanove je obavezan".into()));
    }
    crate::formats::check_iban(&institution.iban, "IBAN")?;
    store.write(|tx| {
        repo::upsert_institution(tx, &institution)?;
        repo::audit(tx, "UPDATE", "legal_entity", &institution.code, "")
    })
}

#[tauri::command]
pub fn list_price_items(state: State<'_, AppStore>, school_year: Option<String>) -> AppResult<Vec<PriceListItem>> {
    let store = state.get()?;
    store.read(|c| repo::list_price_items(c, school_year.as_deref()))
}

#[tauri::command]
pub fn list_school_years(state: State<'_, AppStore>) -> AppResult<Vec<String>> {
    let store = state.get()?;
    store.read(repo::list_school_years)
}

#[tauri::command]
pub fn list_ministry_approvals(state: State<'_, AppStore>) -> AppResult<Vec<MinistryApproval>> {
    let store = state.get()?;
    store.read(repo::list_ministry_approvals)
}

#[tauri::command]
pub fn save_ministry_approval(state: State<'_, AppStore>, approval: MinistryApproval) -> AppResult<()> {
    let store = state.get()?;
    if approval.document_number.trim().is_empty() {
        return Err(AppError::Validation("broj akta je obavezan".into()));
    }
    store.write(|tx| {
        repo::upsert_ministry_approval(tx, &approval)?;
        repo::audit(tx, "UPSERT", "ministry_approval", &approval.school_year, "")
    })
}

/// Settings are stored as one JSON document validated by Zod on the frontend.
#[tauri::command]
pub fn get_settings(state: State<'_, AppStore>) -> AppResult<Option<serde_json::Value>> {
    let store = state.get()?;
    let raw = store.read(|c| repo::get_setting(c, SETTINGS_KEY))?;
    raw.map(|text| serde_json::from_str(&text).map_err(AppError::from)).transpose()
}

#[tauri::command]
pub fn save_settings(state: State<'_, AppStore>, settings: serde_json::Value) -> AppResult<()> {
    let store = state.get()?;
    if !settings.is_object() {
        return Err(AppError::Validation("settings must be an object".into()));
    }
    let text = serde_json::to_string(&settings)?;
    // WHY no details: settings contain the operator's personal data (BR-22).
    store.write(|tx| {
        repo::set_setting(tx, SETTINGS_KEY, &text)?;
        repo::audit(tx, "UPDATE", "settings", SETTINGS_KEY, "")
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub file_path: String,
    pub bytes: u64,
    pub created_at: String,
}

/// Write an encrypted backup into `folder` (must exist).
#[tauri::command]
pub fn create_backup(state: State<'_, AppStore>, folder: String) -> AppResult<BackupResult> {
    let store = state.get()?;
    let dir = PathBuf::from(&folder);
    if !dir.is_dir() {
        return Err(AppError::NotFound("folder za rezervne kopije ne postoji".into()));
    }
    let created_at = repo::now();
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S");
    let path = dir.join(format!("fakturisanje-{stamp}.{BACKUP_EXTENSION}"));
    let bytes = store.encrypted_snapshot()?;
    fs::write(&path, &bytes)?;
    store.write(|tx| repo::audit(tx, "BACKUP", "database", "", ""))?;
    Ok(BackupResult { file_path: path.display().to_string(), bytes: bytes.len() as u64, created_at })
}

/// Restore an encrypted backup. A recovery key is needed only for backups made under another key.
#[tauri::command]
pub fn restore_backup(state: State<'_, AppStore>, file_path: String, recovery_key: Option<String>) -> AppResult<()> {
    let store = state.get()?;
    let bytes = fs::read(&file_path)?;
    store.restore(&bytes, recovery_key.as_deref())?;
    store.write(|tx| repo::audit(tx, "RESTORE", "database", "", ""))
}

// ---------- Families (Sprint 02) ----------

use crate::families::{self, Child, Enrolment, Family, FamilyDetail, FamilySummary, Guardian};

#[tauri::command]
pub fn list_families(state: State<'_, AppStore>) -> AppResult<Vec<FamilySummary>> {
    let store = state.get()?;
    store.read(families::list_families)
}

/// Enrolments of a school year without names, for the dashboard (F3, BR-29).
#[tauri::command]
pub fn list_enrolment_overview(state: State<'_, AppStore>, school_year: String) -> AppResult<Vec<families::EnrolmentOverview>> {
    let store = state.get()?;
    store.read(|c| families::enrolment_overview(c, &school_year))
}

/// The audit log, read-only (F3, BR-30). There is no command that changes or deletes an entry.
#[tauri::command]
pub fn list_audit_log(state: State<'_, AppStore>, filter: crate::audit::AuditFilter) -> AppResult<crate::audit::AuditPage> {
    let store = state.get()?;
    store.read(|c| crate::audit::list_audit(c, &filter))
}

/// The operator saved a record that looked like an existing one (SPEC registration-validation §B). Only ids are
/// logged — the families it resembled — never names, telephones or e-mails (BR-22).
#[tauri::command]
pub fn confirm_not_duplicate(state: State<'_, AppStore>, entity: String, entity_id: String, similar_family_ids: Vec<String>) -> AppResult<()> {
    if !matches!(entity.as_str(), "family" | "child") {
        return Err(AppError::Validation("nepoznata vrsta zapisa".into()));
    }
    let store = state.get()?;
    store.write(|tx| repo::audit(tx, "DUPLICATE_CONFIRMED", &entity, &entity_id, &format!("slično: {}", similar_family_ids.join(","))))
}

/// „Promijeni grupu“ (SPEC registration-validation A9): Toddlers ↔ Preschoolers from a day; written to the audit log.
#[tauri::command]
pub fn change_enrolment_group(
    state: State<'_, AppStore>,
    enrolment_id: String,
    program: String,
    from: String,
    age_confirmed_on: Option<String>,
) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        let previous = families::change_enrolment_group(tx, &enrolment_id, &program, &from, age_confirmed_on.as_deref())?;
        let confirmed = if age_confirmed_on.is_some() { " · starost potvrdio operater" } else { "" };
        repo::audit(tx, "GROUP_CHANGE", "enrolment", &enrolment_id, &format!("{previous} -> {program} od {from}{confirmed}"))
    })
}

/// „Potvrdi upis“: an enrolment outside the usual age of its program, confirmed by the operator (Director, 2026-11-28).
#[tauri::command]
pub fn confirm_enrolment_age(state: State<'_, AppStore>, enrolment_id: String, on: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        families::confirm_enrolment_age(tx, &enrolment_id, &on)?;
        repo::audit(tx, "AGE_CONFIRMED", "enrolment", &enrolment_id, "")
    })
}

/// Services outside the price list already on issued invoices of an institution and month (no double billing).
#[tauri::command]
pub fn list_billed_services(state: State<'_, AppStore>, entity: String, period_from: String) -> AppResult<Vec<crate::invoices::BilledService>> {
    let store = state.get()?;
    store.read(|c| crate::invoices::billed_services(c, &entity, &period_from))
}

/// One-time items already billed for a school year (one invoice per child: the monthly preview adds the rest).
#[tauri::command]
pub fn list_billed_one_time(state: State<'_, AppStore>, school_year: String) -> AppResult<Vec<crate::invoices::BilledOneTime>> {
    let store = state.get()?;
    store.read(|c| crate::invoices::billed_one_time(c, &school_year))
}

#[tauri::command]
pub fn get_family(state: State<'_, AppStore>, family_id: String) -> AppResult<FamilyDetail> {
    let store = state.get()?;
    store
        .read(|c| families::get_family(c, &family_id))?
        .ok_or_else(|| AppError::NotFound("porodica ne postoji".into()))
}

#[tauri::command]
pub fn save_family(state: State<'_, AppStore>, family: Family, guardians: Vec<Guardian>) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        families::save_family_from_form(tx, &family, &guardians)?;
        repo::audit(tx, "UPSERT", "family", &family.id, &format!("{} guardians", guardians.len()))
    })
}

/// „Porodice s nepotpunom adresom“: complete one family's address (specs/registration-validation §D); audit-logged
/// without the address itself (BR-22).
#[tauri::command]
pub fn complete_family_address(
    state: State<'_, AppStore>,
    family_id: String,
    street: String,
    postal_code: String,
    place: String,
    country: String,
) -> AppResult<()> {
    let store = state.get()?;
    let parts = crate::formats::AddressParts { street, postal_code, place, country };
    store.write(|tx| {
        families::complete_family_address(tx, &family_id, &parts)?;
        repo::audit(tx, "ADDRESS_COMPLETED", "family", &family_id, "")
    })
}

#[tauri::command]
pub fn save_child(state: State<'_, AppStore>, child: Child) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        families::save_child(tx, &child)?;
        repo::audit(tx, "UPSERT", "child", &child.id, "")
    })
}

#[tauri::command]
pub fn save_enrolment(state: State<'_, AppStore>, enrolment: Enrolment) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        let confirmed = families::save_enrolment(tx, &enrolment)?;
        repo::audit(tx, "UPSERT", "enrolment", &enrolment.id, &format!("{} {}", enrolment.program, enrolment.status))?;
        if confirmed {
            repo::audit(tx, "AGE_CONFIRMED", "enrolment", &enrolment.id, "")?;
        }
        Ok(())
    })
}

/// „Upis uvezene djece“: the child's data (date of birth, residency) and its new enrolment for many children in ONE
/// transaction — all are saved or none (one invoice per child needs an enrolment; the old workbook has none).
#[tauri::command]
pub fn save_enrolments_bulk(state: State<'_, AppStore>, items: Vec<(Child, Enrolment)>) -> AppResult<usize> {
    let store = state.get()?;
    if items.is_empty() {
        return Err(AppError::Validation("nijedno dijete nije odabrano".into()));
    }
    store.write(|tx| {
        for (child, enrolment) in &items {
            if enrolment.child_id != child.id {
                return Err(AppError::Validation("upis ne pripada djetetu".into()));
            }
            families::save_child(tx, child)?;
            repo::audit(tx, "UPSERT", "child", &child.id, "bulk")?;
            if families::save_enrolment(tx, enrolment)? {
                repo::audit(tx, "AGE_CONFIRMED", "enrolment", &enrolment.id, "bulk")?;
            }
            repo::audit(tx, "UPSERT", "enrolment", &enrolment.id, &format!("{} {} bulk", enrolment.program, enrolment.status))?;
        }
        Ok(items.len())
    })
}

#[tauri::command]
pub fn delete_child(state: State<'_, AppStore>, child_id: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        families::delete_child(tx, &child_id)?;
        repo::audit(tx, "DELETE", "child", &child_id, "")
    })
}

#[tauri::command]
pub fn delete_enrolment(state: State<'_, AppStore>, enrolment_id: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        families::delete_enrolment(tx, &enrolment_id)?;
        repo::audit(tx, "DELETE", "enrolment", &enrolment_id, "")
    })
}

/// The first day a family may be anonymised (20 years after its newest invoice); None = no invoice.
#[tauri::command]
pub fn family_anonymisable_from(state: State<'_, AppStore>, family_id: String) -> AppResult<Option<String>> {
    let store = state.get()?;
    store.read(|c| families::anonymisable_from(c, &family_id))
}

/// „Anonimiziraj porodicu“ (specs/gdpr G2/G3); audit-logged with the family id only.
#[tauri::command]
pub fn anonymise_family(state: State<'_, AppStore>, family_id: String, today: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        families::anonymise_family(tx, &family_id, &today)?;
        repo::audit(tx, "ANONYMISE", "family", &family_id, "")
    })
}

#[tauri::command]
pub fn delete_family(state: State<'_, AppStore>, family_id: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        families::delete_family(tx, &family_id)?;
        repo::audit(tx, "DELETE", "family", &family_id, "")
    })
}

// ---------- Invoices (Sprint 03) ----------

use crate::invoices::{self, InvoiceDetail, InvoiceDraft, InvoiceSummary, Payment, PaymentPlan};

/// Issue several invoices in ONE transaction: either all get numbers or none (no gaps on failure).
#[tauri::command]
pub fn issue_invoices(state: State<'_, AppStore>, drafts: Vec<InvoiceDraft>) -> AppResult<Vec<String>> {
    let store = state.get()?;
    if drafts.is_empty() {
        return Err(AppError::Validation("nema računa za izdavanje".into()));
    }
    store.write(|tx| {
        let mut numbers = Vec::with_capacity(drafts.len());
        for draft in &drafts {
            let number = invoices::issue_invoice(tx, draft)?;
            repo::audit(tx, "ISSUE", "invoice", &draft.id, &format!("{number} {}", draft.total))?;
            numbers.push(number);
        }
        Ok(numbers)
    })
}

#[tauri::command]
pub fn list_invoices(state: State<'_, AppStore>, entity: Option<String>, month: Option<String>) -> AppResult<Vec<InvoiceSummary>> {
    let store = state.get()?;
    store.read(|c| invoices::list_invoices(c, entity.as_deref(), month.as_deref()))
}

#[tauri::command]
pub fn get_invoice(state: State<'_, AppStore>, invoice_id: String) -> AppResult<InvoiceDetail> {
    let store = state.get()?;
    store
        .read(|c| invoices::get_invoice(c, &invoice_id))?
        .ok_or_else(|| AppError::NotFound("račun ne postoji".into()))
}

#[tauri::command]
pub fn record_payment(state: State<'_, AppStore>, payment: Payment) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        invoices::record_payment(tx, &payment)?;
        // amount and the payer's relation only — never the payer's name or the reference (BR-22)
        repo::audit(tx, "PAYMENT", "invoice", &payment.invoice_id, &format!("{} · {}", payment.amount, payment.payer_relation.trim()))
    })
}

// ---------- Child prepayment (specs/family-advance, migration 016) ----------

use crate::prepayments::{self, ChildBalance, NamedBalance, PrepaidSource, Prepayment, PrepaymentInput, PrepaymentUse};

/// Every child's card of every family, optionally of one institution — reports and step E.
#[tauri::command]
pub fn list_all_child_balances(state: State<'_, AppStore>, entity: Option<String>) -> AppResult<Vec<NamedBalance>> {
    let store = state.get()?;
    store.read(|c| prepayments::all_child_balances(c, entity.as_deref()))
}

/// A payment without an invoice for one child in one institution (BR-24 amended, Q1).
#[tauri::command]
pub fn record_prepayment(state: State<'_, AppStore>, prepayment: PrepaymentInput) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        prepayments::record_prepayment(tx, &prepayment)?;
        repo::audit(
            tx,
            "PREPAYMENT",
            "child",
            &prepayment.child_id,
            &format!("{} {} · {}", prepayment.entity, prepayment.amount, prepayment.payer_relation.trim()),
        )
    })
}

/// Use a child's prepaid money on an invoice, or refund it when `invoice_id` is None (Q1, Q2).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn use_prepaid(
    state: State<'_, AppStore>,
    family_id: String,
    entity: String,
    child_id: Option<String>,
    invoice_id: Option<String>,
    amount: i64,
    used_on: String,
    note: String,
    sibling: bool,
) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        prepayments::use_prepaid(tx, &family_id, &entity, child_id.as_deref(), invoice_id.as_deref(), amount, &used_on, &note, sibling)?;
        let child = child_id.as_deref().unwrap_or("");
        match &invoice_id {
            Some(to) => repo::audit(tx, "PREPAYMENT_APPLIED", "invoice", to, &format!("{amount} ← {child}{}", if sibling { " (prenos)" } else { "" })),
            None => repo::audit(tx, "PREPAYMENT_REFUND", "child", child, &format!("{entity} {amount}")),
        }
    })
}

#[tauri::command]
pub fn reverse_prepayment(state: State<'_, AppStore>, prepayment_id: String, reversed_on: String, reason: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        prepayments::reverse_prepayment(tx, &prepayment_id, &reversed_on, &reason)?;
        repo::audit(tx, "PREPAYMENT_REVERSAL", "prepayment", &prepayment_id, "")
    })
}

#[tauri::command]
pub fn reverse_prepayment_use(state: State<'_, AppStore>, use_id: String, reversed_on: String, reason: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        prepayments::reverse_use(tx, &use_id, &reversed_on, &reason)?;
        repo::audit(tx, "PREPAYMENT_USE_REVERSAL", "prepayment_use", &use_id, "")
    })
}

#[tauri::command]
pub fn list_prepayments(state: State<'_, AppStore>, family_id: String) -> AppResult<Vec<Prepayment>> {
    let store = state.get()?;
    store.read(|c| prepayments::list_prepayments(c, &family_id))
}

/// Every child's ledger card of a family, per institution.
#[tauri::command]
pub fn list_child_balances(state: State<'_, AppStore>, family_id: String) -> AppResult<Vec<ChildBalance>> {
    let store = state.get()?;
    store.read(|c| prepayments::child_balances(c, &family_id))
}

#[tauri::command]
pub fn list_prepaid_sources(state: State<'_, AppStore>, family_id: String, entity: String, child_id: Option<String>) -> AppResult<Vec<PrepaidSource>> {
    let store = state.get()?;
    store.read(|c| prepayments::sources(c, &family_id, &entity, child_id.as_deref()))
}

/// Prepaid money used on an invoice, or taken from its excess (negative), for the invoice detail.
#[tauri::command]
pub fn list_invoice_prepayment_uses(state: State<'_, AppStore>, invoice_id: String) -> AppResult<Vec<PrepaymentUse>> {
    let store = state.get()?;
    store.read(|c| prepayments::invoice_uses(c, &invoice_id))
}

// ---------- Storno, credit notes, payment correction (specs/storno-credit-notes, migration 010) ----------

use crate::credit_notes::{self, CreditNoteDraft, FamilyCredit, IssuedCreditNote};

/// Issue a credit note for a whole invoice or part of it (S1, S2). Audited with numbers and amount only.
#[tauri::command]
pub fn issue_credit_note(state: State<'_, AppStore>, draft: CreditNoteDraft) -> AppResult<IssuedCreditNote> {
    let store = state.get()?;
    store.write(|tx| {
        let issued = credit_notes::issue_credit_note(tx, &draft)?;
        let total: i64 = draft.lines.iter().map(|l| l.amount).sum();
        repo::audit(tx, "CREDIT_NOTE", "invoice", &draft.invoice_id, &format!("{} {}{}", issued.number, total, if issued.cancelled { " storniran" } else { "" }))?;
        Ok(issued)
    })
}

/// Reverse a wrongly booked payment by a counter-entry (S4). The reason stays in the database, not in the audit text.
#[tauri::command]
pub fn reverse_payment(state: State<'_, AppStore>, payment_id: String, reversed_on: String, reason: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        let invoice_id = credit_notes::reverse_payment(tx, &payment_id, &reversed_on, &reason)?;
        repo::audit(tx, "PAYMENT_REVERSAL", "payment", &payment_id, &invoice_id)
    })
}

/// Move family credit to an open invoice of the same family and institution, or record a refund (S3).
#[tauri::command]
pub fn move_credit(
    state: State<'_, AppStore>,
    from_invoice_id: String,
    to_invoice_id: Option<String>,
    amount: i64,
    moved_on: String,
    note: String,
) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        credit_notes::move_credit(tx, &from_invoice_id, to_invoice_id.as_deref(), amount, &moved_on, &note)?;
        match &to_invoice_id {
            Some(to) => repo::audit(tx, "CREDIT_MOVE", "invoice", &from_invoice_id, &format!("{amount} → {to}")),
            None => repo::audit(tx, "CREDIT_REFUND", "invoice", &from_invoice_id, &amount.to_string()),
        }
    })
}

/// Link a legacy credit note to the invoice it cancels and resolve its import finding (S5).
#[tauri::command]
pub fn link_legacy_credit_note(state: State<'_, AppStore>, credit_note_id: String, invoice_id: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        credit_notes::link_legacy_credit_note(tx, &credit_note_id, &invoice_id)?;
        repo::audit(tx, "CREDIT_NOTE_LINK", "invoice", &credit_note_id, &invoice_id)
    })
}

/// Invoices of a family that carry credit, per institution (S3).
#[tauri::command]
pub fn list_family_credit(state: State<'_, AppStore>, family_id: String) -> AppResult<Vec<FamilyCredit>> {
    let store = state.get()?;
    store.read(|c| credit_notes::family_credit(c, &family_id))
}

#[tauri::command]
pub fn save_payment_plan(state: State<'_, AppStore>, plan: PaymentPlan) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        invoices::save_payment_plan(tx, &plan)?;
        repo::audit(tx, "SAVE", "payment_plan", &plan.id, &format!("{} {}x {}", plan.item_code, plan.instalments, plan.total))
    })
}

#[tauri::command]
pub fn list_payment_plans(state: State<'_, AppStore>, school_year: String) -> AppResult<Vec<PaymentPlan>> {
    let store = state.get()?;
    store.read(|c| invoices::list_payment_plans(c, &school_year))
}

// ---------- Board billing rules and breakfast ----------

use crate::rules::{self, BoardBillingRules};

#[tauri::command]
pub fn list_board_rules(state: State<'_, AppStore>, school_year: String) -> AppResult<Vec<BoardBillingRules>> {
    let store = state.get()?;
    store.read(|c| rules::list_rules(c, &school_year))
}

#[tauri::command]
pub fn save_board_rules(state: State<'_, AppStore>, rules: BoardBillingRules) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        rules::save_rules(tx, &rules)?;
        repo::audit(
            tx,
            "SAVE",
            "board_rules",
            &format!("{} {}", rules.entity, rules.school_year),
            &format!("rok {:?}, doručak {:?}, odluka {}", rules.last_instalment_by, rules.breakfast_months, rules.decision_ref),
        )
    })
}

#[tauri::command]
pub fn set_breakfast(state: State<'_, AppStore>, enrolment_id: String, on: bool) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        rules::set_breakfast(tx, &enrolment_id, on)?;
        repo::audit(tx, if on { "BREAKFAST_ON" } else { "BREAKFAST_OFF" }, "enrolment", &enrolment_id, "")
    })
}

#[tauri::command]
pub fn list_breakfast(state: State<'_, AppStore>, school_year: String) -> AppResult<Vec<String>> {
    let store = state.get()?;
    store.read(|c| rules::list_breakfast(c, &school_year))
}


// ---------- Documents (PDF, later .zip) ----------

const DOCUMENT_EXTENSIONS: [&str; 5] = ["pdf", "zip", "xlsx", "docx", "csv"];

/// Save a document produced by the frontend (invoice PDF, .zip export) to a path the operator chose
/// in the save dialog. Only .pdf, .zip and .xlsx (the import report) are allowed; the folder must exist. Audited (BR-30).
#[tauri::command]
pub fn save_document(state: State<'_, AppStore>, path: String, bytes: Vec<u8>, reference: String) -> AppResult<()> {
    let store = state.get()?;
    let target = PathBuf::from(&path);
    let extension = target.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
    if !DOCUMENT_EXTENSIONS.contains(&extension.as_str()) {
        return Err(AppError::Validation("dokument se sprema samo kao .pdf, .zip, .xlsx, .docx ili .csv".into()));
    }
    if !target.parent().is_some_and(|dir| dir.is_dir()) {
        return Err(AppError::NotFound("odabrani folder ne postoji".into()));
    }
    if bytes.is_empty() {
        return Err(AppError::Validation("dokument je prazan".into()));
    }
    fs::write(&target, &bytes)?;
    // only the kind of document is logged: the path holds the user's folders and the file name a child's name (BR-22)
    store.write(|tx| repo::audit(tx, "EXPORT", "document", &reference, &format!(".{extension}")))
}

const DRAFT_FOLDER: &str = "fakturisanje-nacrti";
/// Drafts older than this are removed: Outlook has long read them by then, and they hold personal data.
const DRAFT_MAX_AGE: std::time::Duration = std::time::Duration::from_secs(60 * 60);

/// Write an unsent e-mail (.eml, DL-P006) to a private temp folder and open it with the default
/// mail program, where the operator reviews it and presses Send. Old drafts are cleaned up first.
#[tauri::command]
pub fn open_mail_draft(state: State<'_, AppStore>, file_name: String, content: String, reference: String) -> AppResult<()> {
    let store = state.get()?;
    if !file_name.ends_with(".eml") || !file_name.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) {
        return Err(AppError::Validation("neispravan naziv nacrta".into()));
    }
    let dir = std::env::temp_dir().join(DRAFT_FOLDER);
    fs::create_dir_all(&dir)?;
    for entry in fs::read_dir(&dir)?.flatten() {
        let old = entry.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok());
        if old.is_some_and(|age| age > DRAFT_MAX_AGE) {
            let _ = fs::remove_file(entry.path()); // best effort: a draft still open in Outlook may be locked
        }
    }
    let path = dir.join(&file_name);
    fs::write(&path, content.as_bytes())?;
    std::process::Command::new("explorer")
        .arg(&path)
        .spawn()
        .map_err(|e| AppError::NotFound(format!("program za e-mail nije pokrenut: {e}")))?;
    store.write(|tx| repo::audit(tx, "MAIL_DRAFT", "document", &reference, &file_name))
}

// ---------- Import from the previous Excel solution (BR-32) ----------

use crate::legacy::{self, ImportPlan, ImportResult, LegacyKeys, LegacyWorkbook};

/// Read the old workbook (cell values only; macros are never run).
#[tauri::command]
pub fn read_legacy_workbook(state: State<'_, AppStore>, path: String) -> AppResult<LegacyWorkbook> {
    state.get()?;
    legacy::read_workbook(&path)
}

/// What a previous import already wrote (families, children, invoices) — for idempotent re-imports.
#[tauri::command]
pub fn legacy_import_keys(state: State<'_, AppStore>) -> AppResult<LegacyKeys> {
    let store = state.get()?;
    store.read(legacy::existing_keys)
}

/// Write the prepared import plan in ONE transaction; audited with the counts and the source file.
#[tauri::command]
pub fn import_legacy(state: State<'_, AppStore>, plan: ImportPlan, file_name: String) -> AppResult<ImportResult> {
    let store = state.get()?;
    store.write(|tx| {
        let mut result = legacy::import(tx, &plan)?;
        // Findings are stored after the invoices, so REVIEW/INFO findings link to the imported invoice.
        result.findings = findings::store(tx, &plan.findings, &file_name)?;
        repo::audit(
            tx,
            "IMPORT",
            "legacy",
            &file_name,
            &format!(
                "porodice {}, djeca {}, računi {}, uplate {}, nalazi {}",
                result.families, result.children, result.invoices, result.payments, result.findings
            ),
        )?;
        Ok(result)
    })
}

// ---------- Findings of the legacy import (specs/legacy-import-diagnostics, migration 009) ----------

use crate::findings::{self, FindingRow};

/// Findings for the "Za provjeru" view; `only_open` hides resolved ones.
#[tauri::command]
pub fn list_import_findings(state: State<'_, AppStore>, only_open: bool) -> AppResult<Vec<FindingRow>> {
    let store = state.get()?;
    store.read(|c| findings::list(c, only_open))
}

/// Open ISOLATE + REVIEW findings — the number kept visible in the menu (Q4).
#[tauri::command]
pub fn import_findings_open_count(state: State<'_, AppStore>) -> AppResult<i64> {
    let store = state.get()?;
    store.read(findings::open_count)
}

/// Mark a finding resolved with the operator's note; audited with the category only (the note may name people).
#[tauri::command]
pub fn resolve_import_finding(state: State<'_, AppStore>, finding_id: String, note: String) -> AppResult<()> {
    let store = state.get()?;
    store.write(|tx| {
        let category = findings::resolve(tx, &finding_id, &note)?;
        repo::audit(tx, "RESOLVE", "import_finding", &finding_id, &category)
    })
}

/// „Ispravi fakturu“ (specs/correct-invoice): credit note + corrected invoice in one transaction; audit-logged with the
/// three numbers and the reason, without personal data (BR-22).
#[tauri::command]
pub fn correct_invoice(state: State<'_, AppStore>, draft: crate::corrections::CorrectionDraft) -> AppResult<crate::corrections::IssuedCorrection> {
    let store = state.get()?;
    store.write(|tx| {
        let done = crate::corrections::correct_invoice(tx, &draft)?;
        repo::audit(
            tx,
            "INVOICE_CORRECTED",
            "invoice",
            &draft.original_id,
            &format!("{} → {} ({})", done.credit_note_number, done.invoice_number, draft.reason.trim()),
        )?;
        Ok(done)
    })
}
