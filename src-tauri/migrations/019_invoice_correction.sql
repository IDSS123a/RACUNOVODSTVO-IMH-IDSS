-- 019: „Ispravi fakturu“ (specs/correct-invoice; Director, 2026-11-28: „Da, odobravam“, P1–P4).
-- A corrected invoice remembers the invoice it replaces; the replaced invoice is cancelled by a credit note in the
-- same transaction. NULL for every other invoice. The PDF of the corrected invoice says which invoice it replaces (P2).
-- Rollback: the column is read only by the invoice summary; nothing else depends on it.
ALTER TABLE invoices ADD COLUMN corrects_invoice_id TEXT REFERENCES invoices(id) ON DELETE RESTRICT;
CREATE UNIQUE INDEX ux_invoices_corrects ON invoices(corrects_invoice_id) WHERE corrects_invoice_id IS NOT NULL;
