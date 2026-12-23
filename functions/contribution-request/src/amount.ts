/** Amounts are integer cents everywhere after this file. */

export const MIN_CENTS = 100;
export const MAX_CENTS = 1_000_000_000;

/**
 * Reads "3300", "3300.50" or "3,300.50". Anything that could mean two amounts
 * in different countries, such as "1.000", "0,100" or "3300,50", returns null.
 */
export function parseAmount(value: string): number | null {
  const text = value.trim();
  if (!/^([1-9]\d{0,7}|[1-9]\d{0,2}(,\d{3}){1,2})(\.\d{2})?$/.test(text)) return null;
  const [euros, cents = '00'] = text.replaceAll(',', '').split('.');
  const total = Number(euros) * 100 + Number(cents);
  return total >= MIN_CENTS && total <= MAX_CENTS ? total : null;
}

export function formatAmount(cents: number): string {
  const euros = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+$)/g, ',');
  return `${euros}.${String(cents % 100).padStart(2, '0')}`;
}

const SMALL = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen',
  'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function words(n: number): string {
  const rest = (size: number, name: string) => `${words(Math.floor(n / size))} ${name}${n % size ? ` ${words(n % size)}` : ''}`;
  if (n >= 1_000_000) return rest(1_000_000, 'million');
  if (n >= 1000) return rest(1000, 'thousand');
  if (n >= 100) return rest(100, 'hundred');
  if (n >= 20) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${SMALL[n % 10]}` : '');
  return SMALL[n];
}

/** Writes 330050 cents as "three thousand three hundred euros and fifty cents". */
export function amountInWords(cents: number): string {
  const [euros, rest] = [Math.floor(cents / 100), cents % 100];
  const euroWords = `${words(euros)} euro${euros === 1 ? '' : 's'}`;
  return rest ? `${euroWords} and ${words(rest)} cent${rest === 1 ? '' : 's'}` : euroWords;
}
