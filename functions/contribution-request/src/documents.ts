import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { Bank } from './config';
import type { AccountRef } from './oc';
import { getJson, type Store } from './store';

/** What the bucket keeps about one document. */
export type DocumentRecord = {
  number: string;
  code: string;
  /** pending: the number is taken but the PDF is not stored yet. Nobody sees such a record. */
  status: 'pending' | 'issued' | 'canceled';
  issuedOn: string;
  issuedAt: string;
  /** Names are stored as the PDF shows them. */
  account: AccountRef;
  parent?: AccountRef;
  company: string;
  address: string;
  reference?: string;
  contribution?: string;
  amountCents: number;
  paymentReference: string;
  bank: Bank;
  /** Shown on the document. `ose`: an admin of OSE who is not an admin of the account. */
  issuedBy: { id: number; slug: string; name: string; role: 'admin' | 'ose' };
  canceledAt?: string;
  canceledBy?: { id: number; slug: string };
};

export const DAILY_LIMIT = 5;
/** OSE made OSE-CR-2026-001 by hand, before this function existed. */
const RESERVED: Record<string, number> = { '2026': 1 };

const NUMBER = /^OSE-CR-\d{4}-\d{3,}$/;
const recordKey = (number: string) => `records/${number}.json`;
const pdfKey = (number: string) => `pdf/${number}.pdf`;
const indexPrefix = (accountId: number) => `accounts/${accountId}/`;
const blockKey = (accountId: number) => `blocks/${accountId}.json`;

/** The date in Brussels, as YYYY-MM-DD. Numbers, issue dates and the daily limit follow it. */
export const brusselsDate = (now: number) => new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Europe/Brussels' });

// Crockford's alphabet: no I, L, O or U, so a code can be typed from paper.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 80 random bits, as XXXX-XXXX-XXXX-XXXX. */
export function newCode(): string {
  const chars = [...randomBytes(16)].map((byte) => ALPHABET[byte % 32]).join('');
  return chars.match(/.{4}/g)!.join('-');
}

const plainCode = (code: string) =>
  code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

function sameCode(given: string, stored: string): boolean {
  const a = Buffer.from(plainCode(given));
  const b = Buffer.from(plainCode(stored));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Takes one of the day's places for this person. Null when all are taken. */
export async function takeDailyPlace(store: Store, userId: number, date: string): Promise<string | null> {
  for (let place = 1; place <= DAILY_LIMIT; place++) {
    const key = `limits/${date}/${userId}/${place}`;
    if (await store.create(key, '')) return key;
  }
  return null;
}

/** Takes the next free number of the year by creating its record. A conditional write, so no number is given twice. */
export async function reserveNumber(
  store: Store,
  year: string,
  record: (number: string) => DocumentRecord,
): Promise<DocumentRecord> {
  // The counter only saves time. It can lag behind, because the record decides.
  const counter = `counters/${year}.json`;
  const last = (await getJson<{ last: number }>(store, counter))?.last ?? 0;
  for (let sequence = Math.max(last, RESERVED[year] ?? 0) + 1; ; sequence++) {
    const draft = record(`OSE-CR-${year}-${String(sequence).padStart(3, '0')}`);
    if (await store.create(recordKey(draft.number), JSON.stringify(draft))) {
      await store.put(counter, JSON.stringify({ last: sequence }));
      return draft;
    }
  }
}

/** Stores the PDF first, then the list entry, and marks the record as issued last. */
export async function saveIssued(store: Store, draft: DocumentRecord, pdf: Uint8Array): Promise<DocumentRecord> {
  await store.put(pdfKey(draft.number), pdf, 'application/pdf');
  await store.put(indexPrefix(draft.account.id) + draft.number, '');
  const issued: DocumentRecord = { ...draft, status: 'issued' };
  await store.put(recordKey(draft.number), JSON.stringify(issued));
  return issued;
}

export async function findDocument(store: Store, number: string): Promise<DocumentRecord | null> {
  if (!NUMBER.test(number)) return null;
  const record = await getJson<DocumentRecord>(store, recordKey(number));
  return record && record.status !== 'pending' ? record : null;
}

/** Finds a document for someone who holds the PDF. A wrong code and an unknown number give the same answer. */
export async function findByCode(store: Store, number: string, code: string): Promise<DocumentRecord | null> {
  const record = await findDocument(store, number.trim().toUpperCase());
  return record && sameCode(code, record.code) ? record : null;
}

export async function documentsOf(store: Store, accountId: number): Promise<DocumentRecord[]> {
  const numbers = (await store.list(indexPrefix(accountId))).map((key) => key.split('/').at(-1)!);
  const records = await Promise.all(numbers.map((number) => findDocument(store, number)));
  return records.filter((r) => r !== null).sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
}

export async function cancelDocument(
  store: Store,
  record: DocumentRecord,
  by: { id: number; slug: string },
  now: number,
): Promise<DocumentRecord> {
  if (record.status === 'canceled') return record;
  const canceled: DocumentRecord = { ...record, status: 'canceled', canceledAt: new Date(now).toISOString(), canceledBy: by };
  await store.put(recordKey(record.number), JSON.stringify(canceled));
  return canceled;
}

export async function readPdf(store: Store, number: string): Promise<Uint8Array> {
  const pdf = await store.get(pdfKey(number));
  if (!pdf) throw new Error(`the PDF of ${number} is missing`);
  return pdf;
}

/** A block on a Collective also covers its Projects. */
export async function isBlocked(store: Store, account: { id: number; parent?: { id: number } }): Promise<boolean> {
  const ids = [account.id, ...(account.parent ? [account.parent.id] : [])];
  return (await Promise.all(ids.map((id) => store.get(blockKey(id))))).some((body) => body !== null);
}

export async function setBlocked(store: Store, accountId: number, blocked: boolean, by: string, now: number): Promise<void> {
  if (blocked) await store.put(blockKey(accountId), JSON.stringify({ by, at: new Date(now).toISOString() }));
  else await store.delete(blockKey(accountId));
}
