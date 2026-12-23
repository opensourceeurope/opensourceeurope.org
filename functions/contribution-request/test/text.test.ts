import { describe, expect, it } from 'vitest';
import { amountInWords, formatAmount, parseAmount } from '../src/amount';
import { fontCoverage, loadAssets } from '../src/pdf';
import { checkField, hasAccountNumber, isIban, printableName, tidy } from '../src/text';

const canPrint = fontCoverage(await loadAssets({ fonts: 'src/assets/fonts', logo: 'public/brand/ose-logo-white.png' }));
const field = (value: string, allowDomain = false) => checkField(tidy(value), { max: 200, required: true, allowDomain, canPrint });

describe('amounts', () => {
  it.each([['3300', 330000], ['3300.50', 330050], ['3,300.00', 330000], ['1,234,567.89', 123456789], ['1', 100], ['10,000,000.00', 1_000_000_000]])(
    'reads %s', (text, cents) => expect(parseAmount(text)).toBe(cents));
  it.each(['1.000', '3300,50', '3.300,00', '0,100', '0', '0.99', '-5', '1e5', '10,000,000.01', '1,00', '33 00', '', '٣٣٠٠'])(
    'refuses %s', (text) => expect(parseAmount(text)).toBeNull());
  it.each([[330000, 'three thousand three hundred euros'], [330050, 'three thousand three hundred euros and fifty cents'], [100, 'one euro'], [101, 'one euro and one cent'],
    [123456789, 'one million two hundred thirty-four thousand five hundred sixty-seven euros and eighty-nine cents'], [1_000_000_000, 'ten million euros'], [1500, 'fifteen euros'], [2000, 'twenty euros']])(
    'writes %s cents in words', (cents, text) => expect(amountInWords(cents)).toBe(text));
  it('writes thousands with a comma', () => {
    expect(formatAmount(330000)).toBe('3,300.00');
    expect(formatAmount(123456705)).toBe('1,234,567.05');
    expect(formatAmount(100)).toBe('1.00');
  });
});

describe('account numbers', () => {
  it('knows a valid IBAN', () => {
    expect(isIban('BE71 0961 2345 6769')).toBe(true);
    expect(isIban('BE72 0961 2345 6769')).toBe(false);
  });
  it.each([
    'Pay to BE71 0961 2345 6769 please', 'be71-0961-2345-6769', 'B E 7 1 0 9 6 1 2 3 4 5 6 7 6 9', 'GB82 WEST 1234 5698 7654 32',
    'NL91.ABNA.0417.1643.00', 'ＢＥ７１ ０９６１ ２３４５ ６７６９', 'IBAN on request', 'Account 1234 5678 9012 3',
    'account BE71 O961 2345 6769', 'BE7l 0961 2345 6769', 'GB82 WEST I234 5698 7654 32', 'account 1234,5678,9012,3456', '1234_5678_9012_3456',
    'Pay to 61, 1090, 1014, 0000, 0712', '(1234) (5678) (9012) (3)', '1234 5678 9OI2 3456', 'NL91 ÄBNA 0417 1643 00',
  ])('finds one in %s', (text) => expect(hasAccountNumber(text)).toBe(true));
  it.each(['CH-8001 Zurich, Bahnhofstrasse 1', 'Müllerstrasse 39, 6005 Musterstadt', '4500012345', '+32 2 555 01 23', 'DE-10115 Berlin, Invalidenstr. 117', 'Ollil 12, 10115 Lilloo', 'Street 1, 10115 Berlin, +49 30 1234567', 'Rue 12, B-1040 Bruxelles, 2nd floor'])(
    'leaves %s alone', (text) => expect(hasAccountNumber(text)).toBe(false));
});

describe('form fields', () => {
  it.each(['Example', 'Example.com B.V.', 'Łódź Sp. z o.o.', 'Müller & Söhne GmbH', "L'Oréal", 'Škoda Auto a.s.'])(
    'accepts the company %s', (text) => expect(field(text, true)).toBeUndefined());
  it.each(['Av.de Tervuren 12, 1040 Brussels', 'Rosenbergstr. 5, 9000 St.Gallen'])('accepts the address %s', (text) => expect(field(text)).toBeUndefined());
  it.each(['a\nb', 'a\u200bb', 'a\u202eb', 'a\u2028b'])('refuses hidden characters: %j', (text) => expect(field(text, true)).toMatch(/one line/));
  it.each(['www.evil.example', 'https://evil.example', 'evil.example/pay', 'pay@evil.example'])(
    'refuses the address %s', (text) => expect(field(text, true)).toMatch(/web and email/));
  it('refuses a domain where a company name does not belong', () => expect(field('Verify at ose-check.com')).toMatch(/web and email/));
  it.each(['Ελληνική Εταιρεία', 'Газпром', '株式会社'])('asks for Latin letters: %s', (text) => expect(field(text, true)).toMatch(/Latin/));
  it('refuses an empty required field and a long one', () => {
    expect(field('  ')).toMatch(/Fill in/);
    expect(field('a'.repeat(201))).toMatch(/200/);
  });
});

describe('account names', () => {
  it('drops emoji and keeps the name', () => expect(printableName('Demo 🚀 Docs 👩🏽‍💻', 'demo', canPrint)).toBe('Demo Docs'));
  it('keeps digits', () => expect(printableName('Log4j 2', 'log4j', canPrint)).toBe('Log4j 2'));
  it('uses the slug for another script', () => expect(printableName('Ωmega', 'omega', canPrint)).toBe('omega'));
  it('refuses a slug that is an account number, also behind a harmless name', () => {
    expect(printableName('Ωmega', 'be71096123456769', canPrint)).toBeNull();
    expect(printableName('Omega', 'pay-be71-0961-2345-6769', canPrint)).toBeNull();
  });
  it('uses the slug when nothing is left', () => expect(printableName('🚀', 'rocket', canPrint)).toBe('rocket'));
  it.each(['Pay BE71 0961 2345 6769', 'see evil.example/pay', 'B\u200bE71 0961 2345 6769'])('refuses %j', (name) =>
    expect(printableName(name, 'x', canPrint)).toBeNull());
});
