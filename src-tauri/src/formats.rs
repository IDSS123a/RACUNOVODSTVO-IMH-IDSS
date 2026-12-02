//! Canonical formats, checked again on save (defence in depth; the forms normalize, DL-P017).
//! Mirrors `src/lib/validation/formats.ts`: telephone, e-mail and IBAN must already be in their ONE canonical form.
//! An empty value is allowed where the field is optional.

use crate::error::{AppError, AppResult};

/// A subscriber number of one repeated digit (e.g. „+387 61 111 111“) is a placeholder (SPEC registration-validation A8).
fn is_placeholder_number(subscriber: &str) -> bool {
    let mut chars = subscriber.chars().filter(char::is_ascii_digit);
    match chars.next() {
        Some(first) => chars.all(|c| c == first),
        None => false,
    }
}

/// „+387 33 562 114“, „+387 60 345 1275“ or a foreign E.164 number „+4917612345678“.
pub fn is_canonical_phone(value: &str) -> bool {
    if let Some(national) = value.strip_prefix("+387 ") {
        let parts: Vec<&str> = national.split(' ').collect();
        return parts.len() == 3
            && !is_placeholder_number(&format!("{}{}", parts[1], parts[2]))
            && parts[0].len() == 2
            && parts[1].len() == 3
            && (parts[2].len() == 3 || parts[2].len() == 4)
            && parts.iter().all(|p| p.chars().all(|c| c.is_ascii_digit()))
            && matches!(parts[0].as_bytes()[0], b'3'..=b'6');
    }
    let Some(digits) = value.strip_prefix('+') else { return false };
    !digits.starts_with("387")
        && (8..=15).contains(&digits.len())
        && digits.chars().all(|c| c.is_ascii_digit())
        && !is_placeholder_number(digits.get(3..).unwrap_or(""))
}

/// A person's name as saved: not empty, at most 80 characters, letters of any alphabet with their accents, space,
/// hyphen, apostrophe and dot — no digits or other symbols (SPEC registration-validation A5; the forms normalize).
pub fn is_plausible_name(value: &str) -> bool {
    let trimmed = value.trim();
    !trimmed.is_empty()
        && trimmed.chars().count() <= 80
        && trimmed.chars().next().is_some_and(char::is_alphabetic)
        && trimmed.chars().all(|c| c.is_alphabetic() || matches!(c, ' ' | '-' | '\'' | '.') || is_combining_mark(c))
}

/// Unicode combining marks (accents typed as a separate character).
fn is_combining_mark(c: char) -> bool {
    matches!(c as u32, 0x0300..=0x036F | 0x1AB0..=0x1AFF | 0x1DC0..=0x1DFF | 0x20D0..=0x20FF | 0xFE20..=0xFE2F)
}

pub fn check_name(value: &str, what: &str) -> AppResult<()> {
    if is_plausible_name(value) {
        Ok(())
    } else {
        Err(AppError::Validation(format!("{what}: dozvoljena su samo slova (i razmak, crtica, apostrof), bez brojeva i simbola")))
    }
}

/// Lower case, one „@“, a dot in the domain, no spaces.
pub fn is_canonical_email(value: &str) -> bool {
    let Some((local, domain)) = value.split_once('@') else { return false };
    !local.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && !domain.contains('@')
        && value == value.to_lowercase()
        && !value.chars().any(char::is_whitespace)
}

/// „BA39 1990 4900 5848 7943“: grouped by four, with valid check digits (ISO 13616).
pub fn is_canonical_iban(value: &str) -> bool {
    let compact: String = value.chars().filter(|c| *c != ' ').collect();
    if compact.len() != 20 || !compact.starts_with("BA") || !compact[2..].chars().all(|c| c.is_ascii_digit()) {
        return false;
    }
    let grouped: String = compact.as_bytes().chunks(4).map(|c| std::str::from_utf8(c).unwrap_or("")).collect::<Vec<_>>().join(" ");
    if grouped != value {
        return false;
    }
    let rearranged = format!("{}{}", &compact[4..], "1110"); // „BA“ = 11 10
    let rearranged = format!("{rearranged}{}", &compact[2..4]);
    rearranged.bytes().fold(0u32, |r, d| (r * 10 + u32::from(d - b'0')) % 97) == 1
}

fn check(ok: bool, what: &str, format: &str) -> AppResult<()> {
    if ok { Ok(()) } else { Err(AppError::Validation(format!("{what} nije u dozvoljenom formatu ({format})"))) }
}

pub fn check_phone(value: &str, what: &str) -> AppResult<()> {
    check(value.is_empty() || is_canonical_phone(value), what, "+387 33 562 114")
}

pub fn check_email(value: &str, what: &str) -> AppResult<()> {
    check(value.is_empty() || is_canonical_email(value), what, "ime@domena.ba")
}

pub fn check_iban(value: &str, what: &str) -> AppResult<()> {
    check(value.is_empty() || is_canonical_iban(value), what, "BA39 1990 4900 5848 7943")
}

// ---------- Family address in parts (specs/registration-validation §D; mirrors src/lib/validation/address.ts) ----------

pub const HOME_COUNTRY: &str = "Bosna i Hercegovina";

/// Countries of the list (D2) and the number of digits of their postal code.
const COUNTRIES: &[(&str, usize)] = &[
    (HOME_COUNTRY, 5),
    ("Hrvatska", 5),
    ("Srbija", 5),
    ("Crna Gora", 5),
    ("Slovenija", 4),
    ("Austrija", 4),
    ("Njemačka", 5),
    ("Švicarska", 4),
];

/// The parts of a family address; an empty postal code or place = not yet complete.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AddressParts {
    pub street: String,
    pub postal_code: String,
    pub place: String,
    pub country: String,
}

fn is_squashed(value: &str) -> bool {
    value == value.trim() && !value.contains("  ") && !value.chars().any(|c| c.is_whitespace() && c != ' ')
}

fn has_house_number(street: &str) -> bool {
    street.chars().any(|c| c.is_ascii_digit()) || street.split([' ', ',']).any(|w| w == "bb")
}

/// „Buka 13“, „Put života bb“: a capital initial, a house number or „bb“, at most 100 characters.
pub fn is_canonical_street(value: &str) -> bool {
    let len = value.chars().count();
    is_squashed(value)
        && (3..=100).contains(&len)
        && !value.chars().next().is_some_and(char::is_lowercase)
        && !value.contains(['{', '}', '<', '>'])
        && has_house_number(value)
}

/// „Sarajevo“, „Novi Grad“, „München“: letters with a capital initial, space, hyphen, apostrophe and dot; no digits.
pub fn is_canonical_place(value: &str) -> bool {
    let len = value.chars().count();
    is_squashed(value)
        && (2..=60).contains(&len)
        && value.chars().next().is_some_and(|c| c.is_alphabetic() && !c.is_lowercase())
        && value.chars().all(|c| c.is_alphabetic() || matches!(c, ' ' | '-' | '\'' | '.') || is_combining_mark(c))
}

/// BiH 70000–89999 (D1); a listed country its 4 or 5 digits; any other upper-case letters and digits, up to 10.
pub fn is_canonical_postal_code(value: &str, country: &str) -> bool {
    if let Some((_, digits)) = COUNTRIES.iter().find(|(name, _)| *name == country) {
        if value.len() != *digits || !value.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
        return country != HOME_COUNTRY || (70000..=89999).contains(&value.parse::<u32>().unwrap_or(0));
    }
    let bytes = value.as_bytes();
    (1..=10).contains(&bytes.len())
        && bytes.iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b' ' || *b == b'-')
        && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
        && bytes.last().is_some_and(u8::is_ascii_alphanumeric)
}

/// A complete address in its canonical form.
pub fn is_canonical_address(parts: &AddressParts) -> bool {
    (COUNTRIES.iter().any(|(name, _)| *name == parts.country) || is_canonical_place(&parts.country))
        && is_canonical_street(&parts.street)
        && is_canonical_postal_code(&parts.postal_code, &parts.country)
        && is_canonical_place(&parts.place)
}

pub fn is_address_complete(parts: &AddressParts) -> bool {
    !parts.street.trim().is_empty() && !parts.postal_code.trim().is_empty() && !parts.place.trim().is_empty()
}

fn join_filled(parts: &[&str], separator: &str) -> String {
    parts.iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join(separator)
}

/// The one line printed on invoices (the same as `addressLine` in TypeScript).
pub fn address_line(parts: &AddressParts) -> String {
    let city = join_filled(&[parts.postal_code.trim(), parts.place.trim()], " ");
    let country = parts.country.trim();
    let country = if country == HOME_COUNTRY { "" } else { country };
    join_filled(&[parts.street.trim(), city.as_str(), country], ", ")
}

/// Split an address typed as one line („Buka 13, 71000 Sarajevo“) exactly as migration 018 does: only a BiH address
/// with a house number is split; anything else stays whole in the street, to be completed by the operator.
pub fn split_address(value: &str) -> AddressParts {
    let text = value.trim();
    let whole = AddressParts { street: text.into(), postal_code: String::new(), place: String::new(), country: HOME_COUNTRY.into() };
    let lower = text.to_lowercase();
    let base = [", bosna i hercegovina", ", bih"]
        .iter()
        .find(|suffix| lower.ends_with(*suffix))
        .map_or(text, |suffix| text[..text.len() - suffix.len()].trim());
    let Some((head, tail)) = base.rsplit_once(',') else { return whole };
    let (head, tail) = (head.trim(), tail.trim());
    let code = tail.get(..5).unwrap_or("");
    let place = tail.get(6..).unwrap_or("").trim();
    let ok = !head.is_empty()
        && (head.chars().any(|c| c.is_ascii_digit()) || format!(" {} ", head.to_lowercase()).contains(" bb "))
        && code.len() == 5
        && code.chars().all(|c| c.is_ascii_digit())
        && tail.as_bytes().get(5) == Some(&b' ')
        && (70000..=89999).contains(&code.parse::<u32>().unwrap_or(0))
        && !place.is_empty()
        && !place.starts_with(|c: char| c.is_ascii_digit());
    if !ok {
        return whole;
    }
    AddressParts { street: head.into(), postal_code: code.into(), place: place.into(), country: HOME_COUNTRY.into() }
}

/// The default place of an imported family whose address has none (Director, 2026-12-03).
pub const DEFAULT_POSTAL_CODE: &str = "71000";
pub const DEFAULT_PLACE: &str = "Sarajevo";
pub const UNKNOWN_STREET: &str = "Nepoznato bb";

/// The address of a family imported from the old workbook (Director, 2026-12-03: „gdje god u xlsm nije stavljena
/// adresa, ili je adresa neispravna, pisaće se Nepoznato bb, 71000 Sarajevo“, so nothing has to be entered by hand):
/// - a whole address („Buka 13, 71000 Sarajevo“) is split as migration 018 does;
/// - a street with a house number or „bb“ but no place keeps the street and gets „71000 Sarajevo“ (the Director's
///   choice: the street is not lost);
/// - anything else (empty, no house number, symbols) becomes „Nepoznato bb, 71000 Sarajevo“.
pub fn import_address(value: &str) -> AddressParts {
    let split = split_address(value);
    if is_address_complete(&split) {
        return split;
    }
    let text = value.split_whitespace().collect::<Vec<_>>().join(" ");
    // the part before a comma, when the rest is not a postal code and place („Buka 13, Sarajevo“)
    let street = text.split(',').next().unwrap_or("").trim();
    let mut chars = street.chars();
    let street = match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    };
    let street = street.split(' ').map(|w| if w.eq_ignore_ascii_case("bb") { "bb" } else { w }).collect::<Vec<_>>().join(" ");
    let street = if is_canonical_street(&street) { street } else { UNKNOWN_STREET.to_string() };
    AddressParts { street, postal_code: DEFAULT_POSTAL_CODE.into(), place: DEFAULT_PLACE.into(), country: HOME_COUNTRY.into() }
}

#[cfg(test)]
pub(crate) fn address_cases() -> serde_json::Value {
    serde_json::from_str(include_str!("../../src/lib/validation/address-cases.json")).unwrap()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parts_of(case: &serde_json::Value) -> AddressParts {
        let text = |key: &str| case[key].as_str().unwrap().to_string();
        AddressParts { street: text("street"), postal_code: text("postalCode"), place: text("place"), country: text("country") }
    }

    /// The shared examples of src/lib/validation/address-cases.json (M-7: TypeScript, Rust and SQL agree).
    #[test]
    fn address_split_matches_the_shared_examples() {
        for case in address_cases()["split"].as_array().unwrap() {
            let parts = split_address(case["input"].as_str().unwrap());
            assert_eq!(parts.street, case["street"].as_str().unwrap(), "{case}");
            assert_eq!(parts.postal_code, case["postalCode"].as_str().unwrap(), "{case}");
            assert_eq!(parts.place, case["place"].as_str().unwrap(), "{case}");
        }
    }

    /// Director, 2026-12-03: the import never leaves an address to be completed by hand.
    #[test]
    fn imported_addresses_get_a_default_place_or_unknown_street() {
        for (input, line) in [
            ("Buka 13, 71000 Sarajevo", "Buka 13, 71000 Sarajevo"),
            ("Put života bb, 88000 Mostar, BiH", "Put života bb, 88000 Mostar"),
            ("Buka 13", "Buka 13, 71000 Sarajevo"),
            ("  buka   13 ", "Buka 13, 71000 Sarajevo"),
            ("Put života BB", "Put života bb, 71000 Sarajevo"),
            ("Ulica Demo 1, Sarajevo", "Ulica Demo 1, 71000 Sarajevo"),
            ("Sarajevo", "Nepoznato bb, 71000 Sarajevo"),
            ("", "Nepoznato bb, 71000 Sarajevo"),
            ("   ", "Nepoznato bb, 71000 Sarajevo"),
            ("Ulica <b>12</b>", "Nepoznato bb, 71000 Sarajevo"),
            ("Demo ulica 2, 10000 Zagreb, Hrvatska", "Demo ulica 2, 71000 Sarajevo"),
        ] {
            let parts = import_address(input);
            assert!(is_canonical_address(&parts), "{input}: {parts:?}");
            assert_eq!(address_line(&parts), line, "{input}");
        }
    }

    #[test]
    fn address_parts_match_the_shared_examples() {
        for case in address_cases()["parts"].as_array().unwrap() {
            let parts = parts_of(case);
            match case["line"].as_str() {
                Some(line) => {
                    assert!(is_canonical_address(&parts), "{case}");
                    assert_eq!(address_line(&parts), line);
                }
                None => assert!(!is_canonical_address(&parts), "{case}"),
            }
        }
        // what the form corrects is not canonical yet: the backend refuses it when it is sent around the form
        for case in address_cases()["normalize"].as_array().unwrap() {
            assert!(!is_canonical_address(&parts_of(case)), "{case}");
        }
    }

    #[test]
    fn phones() {
        for ok in ["+387 33 562 114", "+387 60 345 1275", "+4917612345678"] {
            assert!(is_canonical_phone(ok), "{ok}");
        }
        for bad in ["033562114", "+387/33 562-114", "+387 33 5621 14", "+387 99 562 114", "+38733562114", "+49 176", ""] {
            assert!(!is_canonical_phone(bad), "{bad}");
        }
        // SPEC registration-validation A8: one repeated digit is a placeholder; a sequence is a real number
        for placeholder in ["+387 61 111 111", "+387 33 000 000", "+49111111111111"] {
            assert!(!is_canonical_phone(placeholder), "{placeholder}");
        }
        assert!(is_canonical_phone("+387 61 123 456"));
    }

    /// SPEC registration-validation A5: names of every alphabet; no digits or symbols.
    #[test]
    fn names() {
        for ok in ["María", "Łukasz", "Şahin", "Müller", "Van der Berg", "O'Neil", "Đurđa Čolić-Šećić", "Jean-Pierre", "e\u{301}va"] {
            assert!(is_plausible_name(ok), "{ok}");
        }
        let too_long = "A".repeat(81);
        for bad in ["", "   ", "Amir123", "Beg!ović", "-Ana", "Ana <b>", too_long.as_str()] {
            assert!(!is_plausible_name(bad), "{bad}");
        }
    }

    #[test]
    fn emails() {
        assert!(is_canonical_email("info@idss.ba"));
        for bad in ["Info@idss.ba", "info@idss", "info idss@x.ba", "@x.ba", "a@b@c.ba"] {
            assert!(!is_canonical_email(bad), "{bad}");
        }
    }

    #[test]
    fn ibans() {
        assert!(is_canonical_iban("BA39 1990 4900 5848 7943"));
        assert!(is_canonical_iban("BA39 1994 9900 2180 9884"));
        for bad in ["BA391990490058487943", "BA38 1990 4900 5848 7943", "ba39 1990 4900 5848 7943", "DE89 3704 0044 0532 0130 00"] {
            assert!(!is_canonical_iban(bad), "{bad}");
        }
        assert!(check_iban("", "IBAN").is_ok());
    }
}
