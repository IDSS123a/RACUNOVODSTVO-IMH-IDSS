//! Fakturisanje IMH & IDSS — Tauri backend.
//! Layers (DL-P001): commands (Application) → repository (Infrastructure, SQL)
//! → store (encrypted SQLite) → crypto/keystore. Business rules live in TypeScript
//! (`src/features/*/domain`), never here.

mod audit;
mod commands;
mod corrections;
mod credit_notes;
mod crypto;
mod error;
mod families;
mod formats;
mod findings;
mod invoices;
mod keystore;
mod legacy;
mod migrations;
mod prepayments;
mod repository;
mod rules;
#[cfg(test)]
mod stress_tests;
mod store;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build(),
                )?;
            }
            let data_dir = app.path().app_data_dir()?;
            let opened = store::Store::open(&data_dir);
            if let Err(error) = &opened {
                // No personal data in this message — only the technical reason (BR-22).
                log::error!("database could not be opened: {error}");
            }
            app.manage(store::AppStore::new(opened));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::db_status,
            commands::get_recovery_key,
            commands::acknowledge_recovery_key,
            commands::seed_reference_data,
            commands::list_institutions,
            commands::save_institution,
            commands::list_price_items,
            commands::list_school_years,
            commands::list_ministry_approvals,
            commands::save_ministry_approval,
            commands::get_settings,
            commands::save_settings,
            commands::create_backup,
            commands::restore_backup,
            commands::list_families,
            commands::get_family,
            commands::list_enrolment_overview,
            commands::list_audit_log,
            commands::list_billed_one_time,
            commands::list_billed_services,
            commands::change_enrolment_group,
            commands::confirm_enrolment_age,
            commands::complete_family_address,
            commands::correct_invoice,
            commands::family_anonymisable_from,
            commands::anonymise_family,
            commands::confirm_not_duplicate,
            commands::save_family,
            commands::save_child,
            commands::save_enrolment,
            commands::save_enrolments_bulk,
            commands::delete_child,
            commands::delete_enrolment,
            commands::delete_family,
            commands::issue_invoices,
            commands::list_invoices,
            commands::get_invoice,
            commands::record_payment,
            commands::record_prepayment,
            commands::use_prepaid,
            commands::reverse_prepayment,
            commands::reverse_prepayment_use,
            commands::list_prepayments,
            commands::list_child_balances,
            commands::list_all_child_balances,
            commands::list_prepaid_sources,
            commands::list_invoice_prepayment_uses,
            commands::issue_credit_note,
            commands::reverse_payment,
            commands::move_credit,
            commands::link_legacy_credit_note,
            commands::list_family_credit,
            commands::save_payment_plan,
            commands::list_payment_plans,
            commands::list_board_rules,
            commands::save_board_rules,
            commands::set_breakfast,
            commands::list_breakfast,
            commands::save_document,
            commands::open_mail_draft,
            commands::read_legacy_workbook,
            commands::legacy_import_keys,
            commands::import_legacy,
            commands::list_import_findings,
            commands::import_findings_open_count,
            commands::resolve_import_finding,
        ])
        .run(tauri::generate_context!())
        .expect("error while running the Tauri application");
}
