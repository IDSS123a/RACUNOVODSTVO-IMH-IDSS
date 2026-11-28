-- 017: the usual age of a program is advice, not a rule (Director, 2026-11-28: „aplikacija prati i sugeriše ali ne
-- odbija. Operator je taj koji će potvrditi da li se dijete može upisati u određenu kategoriju“).
-- An enrolment outside the usual age keeps the day the operator confirmed it; NULL = not confirmed or not needed.
-- Existing enrolments start unconfirmed: one that does not fit is shown for confirmation on the family card.
-- Rollback: restore the backup taken before the update.
ALTER TABLE enrolments ADD COLUMN age_confirmed_on TEXT
  CHECK (age_confirmed_on IS NULL OR age_confirmed_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]');
