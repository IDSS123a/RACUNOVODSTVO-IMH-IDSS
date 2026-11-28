import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { addressLine, COUNTRIES, normalizeAddressParts, normalizePostalCode } from './address';
import { familyFormSchema } from './schemas';

interface PartsCase { street: string; postalCode: string; place: string; country: string; line: string | null }
const cases = JSON.parse(readFileSync(resolve(__dirname, 'address-cases.json'), 'utf8')) as { parts: PartsCase[]; normalize: PartsCase[] };

/** The same examples are checked in src-tauri/src/formats.rs and in the migration 018 test (M-7). */
describe('family address in parts (specs/registration-validation §D)', () => {
  it.each(cases.parts)('$street, $postalCode $place ($country)', (c) => {
    const parts = normalizeAddressParts(c);
    if (c.line === null) {
      expect(parts).toBeNull();
    } else {
      expect(parts).toEqual({ street: c.street, postalCode: c.postalCode, place: c.place, country: c.country });
      expect(addressLine(c)).toBe(c.line);
    }
  });

  it.each(cases.normalize)('corrects „$street, $postalCode $place“', (c) => {
    const parts = normalizeAddressParts(c);
    expect(parts && addressLine(parts)).toBe(c.line);
  });

  it('BiH postal codes from 70000 to 89999 (D1)', () => {
    expect(normalizePostalCode('70000', 'Bosna i Hercegovina')).toBe('70000');
    expect(normalizePostalCode('89999', 'Bosna i Hercegovina')).toBe('89999');
    expect(normalizePostalCode('69999', 'Bosna i Hercegovina')).toBeNull();
    expect(normalizePostalCode('90000', 'Bosna i Hercegovina')).toBeNull();
  });

  it('the country list of D2', () => {
    expect(COUNTRIES.map((c) => c.name)).toEqual(['Bosna i Hercegovina', 'Hrvatska', 'Srbija', 'Crna Gora', 'Slovenija', 'Austrija', 'Njemačka', 'Švicarska']);
  });

  it('a new family needs the whole address; an existing one may keep it incomplete (D3)', () => {
    const family = { id: '00000000-0000-4000-8000-000000000001', displayName: 'Demo', address: 'Sarajevo', street: 'Sarajevo', postalCode: '', place: '', country: 'Bosna i Hercegovina' };
    const fresh = familyFormSchema(false).safeParse(family);
    expect(fresh.success).toBe(false);
    expect(fresh.error?.issues.map((i) => i.path.join('.'))).toEqual(['street', 'postalCode', 'place']);
    const existing = familyFormSchema(true).safeParse(family);
    expect(existing.success && existing.data.address).toBe('Sarajevo');
    const complete = familyFormSchema(true).safeParse({ ...family, street: 'buka 13', postalCode: '71 000', place: 'sarajevo' });
    expect(complete.success && complete.data).toMatchObject({ street: 'Buka 13', postalCode: '71000', place: 'Sarajevo', address: 'Buka 13, 71000 Sarajevo' });
    expect(familyFormSchema(true).safeParse({ ...family, street: 'Buka 13', postalCode: '7100', place: 'Sarajevo' }).success).toBe(false);
  });
});
