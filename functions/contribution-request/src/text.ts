/** Checks on text that an admin typed, and on account names, before it goes into a document. */

/** Phone and order numbers are shorter than this. The digits of most IBANs are longer. */
const MAX_DIGIT_RUN = 12;
/** For several fields in a row: a house number, a postcode, and an order number can follow each other. */
export const MAX_DIGITS_ACROSS_FIELDS = 18;

// IBAN length by country, from the SWIFT IBAN registry.
const IBAN_LENGTH: Record<string, number> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22, CY: 28,
  CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22, GI: 23, GL: 18,
  GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30, KZ: 20, LB: 28, LC: 32,
  LI: 21, LT: 20, LU: 20, LV: 21, LY: 25, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31, MU: 30, NL: 18, NO: 15,
  PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24, SC: 31, SE: 24, SI: 19, SK: 24, SM: 27, ST: 25,
  SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

export function isIban(value: string): boolean {
  const iban = value.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]+$/.test(iban) || IBAN_LENGTH[iban.slice(0, 2)] !== iban.length) return false;
  let rest = 0;
  for (const char of iban.slice(4) + iban.slice(0, 4)) {
    for (const digit of String(parseInt(char, 36))) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}

const foldLookalikes = (text: string) => text.replaceAll('O', '0').replace(/[IL]/g, '1');

/**
 * Finds an account number, however it is spaced or punctuated, also with the
 * letters O, I and L in place of digits. It cannot find one with words between
 * its parts, so the document also marks what the Collective entered.
 */
export function hasAccountNumber(value: string, maxDigits = MAX_DIGIT_RUN): boolean {
  // Without accents, so that one accented letter cannot hide an IBAN.
  const text = value.normalize('NFKD').replace(/\p{M}/gu, '').toUpperCase();
  if (/\bIBAN\b/.test(text)) return true;
  // Only a word that has a digit and nothing but digits and look-alikes is read as a number.
  const numbers = text.replace(/[\p{L}\p{N}]+/gu, (word) => (/\d/.test(word) && /^[\dOIL]+$/.test(word) ? foldLookalikes(word) : word));
  if ((numbers.match(/\d(?:[^\p{L}\p{N}]*\d)*/gu) ?? []).some((run) => run.replace(/\D/g, '').length > maxDigits)) return true;
  const compact = text.replace(/[^A-Z0-9]/g, '');
  for (let i = 0; i < compact.length - 14; i++) {
    const length = IBAN_LENGTH[compact.slice(i, i + 2)];
    const part = length ? compact.slice(i, i + length) : '';
    if (part && (isIban(part) || isIban(part.slice(0, 2) + foldLookalikes(part.slice(2))))) return true;
  }
  return false;
}

/** Finds the name of OSE or of its legal entity, which a person cannot carry in a profile name. */
export function namesOse(value: string): boolean {
  const text = value.normalize('NFKD').replace(/[\p{M}\p{Cf}]/gu, '');
  // "Ose" is also a first name, so the short form counts only in capitals or next to "team".
  return /open[\W_]*(source|collective)[\W_]*europe/i.test(text) || /(?<![A-Za-z0-9])OSE(?![A-Za-z0-9])/.test(text) || /(?<![a-z0-9])ose[\W_]*team/i.test(text);
}

/** Finds a web or email address. A bare domain such as "Example.com" is not one, because companies use such names. */
export function hasAddress(value: string): boolean {
  const text = value.normalize('NFKC');
  return /:\/\/|\bwww\.|[a-z0-9-]\.[a-z]{2,}\/|[^\s@]@[^\s@]/i.test(text);
}

/** Finds a bare domain with a common ending. "St.Gallen" and "Av.de" do not count. */
export function hasDomain(value: string): boolean {
  return /[a-z0-9-]\.(com|org|net|eu|io|info|biz|app|dev|online|site|xyz|link|page)\b/i.test(
    value.normalize('NFKC'),
  );
}

export type CanPrint = (codePoint: number) => boolean;

const printable = (value: string, canPrint: CanPrint) => [...value].every((char) => canPrint(char.codePointAt(0)!));

/** Composes accents and turns every kind of space into one plain space. Line breaks and hidden characters stay, so that checkField can refuse them. */
export function tidy(value: string): string {
  return value.normalize('NFC').replace(/[\t\p{Zs}]+/gu, ' ').trim();
}

export type FieldRules = { max: number; required: boolean; allowDomain: boolean; canPrint: CanPrint };

/** Returns the message for the admin, or undefined when the value may go into a document. Expects tidied text. */
export function checkField(value: string, rules: FieldRules): string | undefined {
  if (!value) return rules.required ? 'Fill in this field.' : undefined;
  if (value.length > rules.max) return `Use ${rules.max} characters or fewer.`;
  if (/[\p{C}\p{Zl}\p{Zp}]/u.test(value)) return 'Use one line, without hidden characters.';
  if (hasAccountNumber(value)) return 'Leave out account numbers and other long numbers. The document shows the OSE bank details.';
  if (hasAddress(value) || (!rules.allowDomain && hasDomain(value))) return 'Leave out web and email addresses.';
  if (!printable(value, rules.canPrint)) return 'Use Latin letters. The document cannot show some of these characters.';
  return undefined;
}

/**
 * The name of an account as the document shows it. Emoji and hidden characters
 * are dropped. A name in another script becomes the slug, because a name with
 * missing letters could read as someone else's. Returns null when the name or the
 * slug holds an account number, or the name an address: no document is issued
 * then. The document prints the slug too, and admins choose the slug themselves.
 */
export function printableName(name: string, slug: string, canPrint: CanPrint): string | null {
  const clean = tidy(name.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u{1F3FB}-\u{1F3FF}\u20E3\uFE0E\uFE0F\p{Cf}]/gu, '').replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' '));
  if (hasAccountNumber(slug) || hasAccountNumber(name) || hasAccountNumber(clean) || hasAddress(name) || hasAddress(clean)) return null;
  return /[\p{L}\p{N}]/u.test(clean) && printable(clean, canPrint) ? clean : slug;
}
