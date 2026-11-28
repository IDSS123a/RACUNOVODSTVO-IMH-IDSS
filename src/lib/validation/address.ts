import { squashSpaces } from './formats';

/**
 * The family address in parts (specs/registration-validation §D; Director, 2026-11-28: „Da, odobravam“, D1–D3).
 * The same rules are in src-tauri/src/formats.rs (checked again on save) and the split in migration 018; all three
 * are tested with the examples in `address-cases.json` (M-7). The invoice keeps ONE line, `addressLine`.
 */

export const HOME_COUNTRY = 'Bosna i Hercegovina';

/** Countries in the list (D2) and the length of their postal code; any other country is typed by the operator. */
export const COUNTRIES: ReadonlyArray<{ readonly name: string; readonly digits: 4 | 5 }> = [
  { name: HOME_COUNTRY, digits: 5 },
  { name: 'Hrvatska', digits: 5 },
  { name: 'Srbija', digits: 5 },
  { name: 'Crna Gora', digits: 5 },
  { name: 'Slovenija', digits: 4 },
  { name: 'Austrija', digits: 4 },
  { name: 'Njemačka', digits: 5 },
  { name: 'Švicarska', digits: 4 },
];

export const OTHER_COUNTRY = 'Druga država';

export interface AddressParts {
  readonly street: string;
  readonly postalCode: string;
  readonly place: string;
  readonly country: string;
}

export const ADDRESS_FORMAT = {
  street: 'ulica i broj ili „bb“, npr. Buka 13',
  postalCode: 'BiH: 5 cifara, 70000–89999 (npr. 71000)',
  place: 'npr. Sarajevo',
  country: 'npr. Velika Britanija',
} as const;

const listed = (country: string) => COUNTRIES.find((c) => c.name === country);

function capitalFirst(text: string): string {
  return text.charAt(0).toLocaleUpperCase('bs') + text.slice(1);
}

/** „buka 13“ → „Buka 13“; „Put života BB“ → „Put života bb“. Must contain a house number or „bb“. */
export function normalizeStreet(value: string): string | null {
  const text = capitalFirst(squashSpaces(value.normalize('NFC'))).replace(/(^|\s)bb(?=$|[\s,])/gi, '$1bb');
  if (text.length < 3 || text.length > 100 || /[{}<>]/.test(text)) return null;
  return /\d/.test(text) || /(^|\s)bb($|[\s,])/.test(text) ? text : null;
}

function capitalizeWords(text: string): string {
  // a word typed all in lower or all in upper case gets a capital initial; a short lower-case word inside („i“) stays
  return text
    .split(/([ -])/)
    .map((word, i) => {
      if (word === ' ' || word === '-' || word === '') return word;
      const lower = word.toLocaleLowerCase('bs');
      if (word !== lower && word !== word.toLocaleUpperCase('bs')) return word;
      if (i > 0 && word === lower && word.length <= 2) return word;
      return capitalFirst(lower);
    })
    .join('');
}

const PLACE_PATTERN = /^\p{L}[\p{L}\p{M}]*\.?(?:[ '-]\p{L}[\p{L}\p{M}]*\.?)*$/u;

/** „sarajevo“ → „Sarajevo“, „NOVI GRAD“ → „Novi Grad“: letters, space, hyphen, apostrophe and dot; no digits. */
export function normalizePlace(value: string): string | null {
  const text = capitalizeWords(squashSpaces(value.normalize('NFC')).replace(/\s*-\s*/g, '-'));
  return text.length >= 2 && text.length <= 60 && PLACE_PATTERN.test(text) ? text : null;
}

/** The country from the list, or a typed one with a capital initial („velika britanija“ → „Velika Britanija“). */
export function normalizeCountry(value: string): string | null {
  const text = squashSpaces(value.normalize('NFC'));
  const known = COUNTRIES.find((c) => c.name.toLocaleLowerCase('bs') === text.toLocaleLowerCase('bs'));
  if (known) return known.name;
  return normalizePlace(text);
}

/** BiH: 5 digits 70000–89999 (D1); a listed country: its 4 or 5 digits; any other: letters and digits, up to 10. */
export function normalizePostalCode(value: string, country: string): string | null {
  const text = squashSpaces(value).toLocaleUpperCase('bs');
  const known = listed(country);
  if (known) {
    const digits = text.replace(/ /g, '');
    if (!new RegExp(`^\\d{${known.digits}}$`).test(digits)) return null;
    if (country === HOME_COUNTRY && (Number(digits) < 70000 || Number(digits) > 89999)) return null;
    return digits;
  }
  return /^[A-Z0-9](?:[A-Z0-9 -]{0,8}[A-Z0-9])?$/.test(text) ? text : null;
}

/** Street, postal code and place are all filled (a complete address can be printed on an invoice). */
export function isAddressComplete(parts: AddressParts): boolean {
  return parts.street.trim() !== '' && parts.postalCode.trim() !== '' && parts.place.trim() !== '';
}

/**
 * The one line printed on invoices: „Buka 13, 71000 Sarajevo“, with the country added outside Bosnia and Herzegovina.
 * An incomplete (not yet split) address is printed as it is.
 */
export function addressLine(parts: AddressParts): string {
  const city = [parts.postalCode.trim(), parts.place.trim()].filter(Boolean).join(' ');
  const country = parts.country.trim() && parts.country.trim() !== HOME_COUNTRY ? parts.country.trim() : '';
  return [parts.street.trim(), city, country].filter(Boolean).join(', ');
}

/** The canonical parts, or null when one of them is not valid. */
export function normalizeAddressParts(parts: AddressParts): AddressParts | null {
  const country = normalizeCountry(parts.country || HOME_COUNTRY);
  if (!country) return null;
  const street = normalizeStreet(parts.street);
  const postalCode = normalizePostalCode(parts.postalCode, country);
  const place = normalizePlace(parts.place);
  return street && postalCode && place ? { street, postalCode, place, country } : null;
}

/** What the postal code of a country must look like, for the error message. */
export function postalCodeMessage(country: string): string {
  const known = listed(country);
  if (country === HOME_COUNTRY) return 'Poštanski broj u BiH ima 5 cifara, od 70000 do 89999 (npr. 71000).';
  if (known) return `Poštanski broj za državu ${country} ima ${known.digits === 5 ? '5 cifara' : '4 cifre'}.`;
  return 'Poštanski broj: slova i cifre, do 10 znakova.';
}
