-- 018: the family address in parts (specs/registration-validation §D; Director, 2026-11-28: „Da, odobravam“, D1–D3).
-- `address` stays: it is the one line printed on invoices, composed from the parts on every save. Issued invoices keep
-- their `buyer_address` unchanged.
-- Existing addresses are split here, without guessing, only when they have the form „Ulica i broj, 71000 Mjesto“
-- (optionally followed by „, Bosna i Hercegovina“ or „, BiH“), a house number or „bb“ in the street, and a postal code
-- of Bosnia and Herzegovina (70000–89999). Every other address stays whole in `street`, with an empty postal code and
-- place: the family is then listed under „Porodice s nepotpunom adresom“ until the operator completes it.
-- The same rule is `split_address` in src-tauri/src/formats.rs (import); both are tested with the same examples.
-- Rollback: the new columns are read only by the family form; `address` is not changed.
ALTER TABLE families ADD COLUMN street TEXT NOT NULL DEFAULT '';
ALTER TABLE families ADD COLUMN postal_code TEXT NOT NULL DEFAULT '';
ALTER TABLE families ADD COLUMN place TEXT NOT NULL DEFAULT '';
ALTER TABLE families ADD COLUMN country TEXT NOT NULL DEFAULT 'Bosna i Hercegovina';

UPDATE families SET street = trim(address);

-- base: the address without a trailing „, Bosna i Hercegovina“ / „, BiH“
CREATE TEMP TABLE address_018 AS
  SELECT id,
         CASE
           WHEN lower(trim(address)) LIKE '%, bosna i hercegovina'
             THEN trim(substr(trim(address), 1, length(trim(address)) - length(', bosna i hercegovina')))
           WHEN lower(trim(address)) LIKE '%, bih'
             THEN trim(substr(trim(address), 1, length(trim(address)) - length(', bih')))
           ELSE trim(address)
         END AS base
  FROM families;

-- prefix: everything up to and including the last comma (rtrim removes every character that is not a comma)
ALTER TABLE address_018 ADD COLUMN prefix TEXT;
UPDATE address_018 SET prefix = rtrim(base, replace(base, ',', ''));

ALTER TABLE address_018 ADD COLUMN head TEXT;
ALTER TABLE address_018 ADD COLUMN tail TEXT;
UPDATE address_018
   SET head = trim(substr(prefix, 1, length(prefix) - 1)),
       tail = trim(substr(base, length(prefix) + 1))
 WHERE prefix <> '';

UPDATE families
   SET street = (SELECT head FROM address_018 a WHERE a.id = families.id),
       postal_code = (SELECT substr(tail, 1, 5) FROM address_018 a WHERE a.id = families.id),
       place = (SELECT trim(substr(tail, 7)) FROM address_018 a WHERE a.id = families.id)
 WHERE id IN (
   SELECT id FROM address_018
    WHERE prefix <> ''
      AND head <> ''
      AND (head GLOB '*[0-9]*' OR (' ' || lower(head) || ' ') LIKE '% bb %')
      AND tail GLOB '[0-9][0-9][0-9][0-9][0-9] ?*'
      AND CAST(substr(tail, 1, 5) AS INTEGER) BETWEEN 70000 AND 89999
      AND trim(substr(tail, 7)) <> ''
      AND NOT trim(substr(tail, 7)) GLOB '[0-9]*'
 );

DROP TABLE address_018;
