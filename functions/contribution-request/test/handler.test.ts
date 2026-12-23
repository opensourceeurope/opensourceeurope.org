import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFPage } from 'pdf-lib';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { demoState, startFakeOc, type FakeState } from '../src/fake-oc';
import { createHandler } from '../src/handler';
import { loadAssets } from '../src/pdf';
import { folderStore, type Store } from '../src/store';

const SITE = 'https://www.opensourceeurope.org';
const NOON = Date.parse('2026-12-23T11:00:00Z');
const state: FakeState = demoState();
let fake: { url: string; server: Server };
let store: Store;
let now: number;
let handle: ReturnType<typeof createHandler>;

beforeAll(async () => void (fake = await startFakeOc(state)));
afterAll(() => fake.server.close());
beforeEach(() => {
  Object.assign(state, demoState());
  now = NOON;
  store = folderStore(mkdtempSync(join(tmpdir(), 'cr-')));
  handle = createHandler({ store, now: () => now, assets: () => loadAssets({ fonts: 'src/assets/fonts', logo: 'public/brand/ose-logo-white.png' }) });
  const env = {
    ALLOWED_ORIGINS: SITE, SITE_URL: SITE, RPM_COURT: "Bruxelles (tribunal de l'entreprise francophone)", SESSION_SECRET: 's'.repeat(32),
    BANK_HOLDER: 'Test Holder', BANK_IBAN: 'BE71 0961 2345 6769', BANK_BIC: 'GKCCBEBB', BANK_NAME: 'Test Bank',
    OC_URL: fake.url, OC_API_URL: `${fake.url}/graphql`, OC_CLIENT_ID: 'demo', OC_CLIENT_SECRET: 'demo-secret',
  };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function call(action: string, body: Record<string, unknown> = {}, origin: string | undefined = SITE) {
  const res = await handle({ httpMethod: 'POST', headers: { ...(origin && { Origin: origin }), 'content-type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
  return { status: res.statusCode, headers: res.headers, body: res.body ? JSON.parse(res.body) : null };
}

async function login(user = demoState().user): Promise<string> {
  state.user = user;
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const open = await handle({ httpMethod: 'GET', headers: {}, queryStringParameters: { state: 'x'.repeat(43), challenge }, body: '' });
  expect(open.statusCode).toBe(302);
  const back = await fetch(open.headers.Location, { redirect: 'manual' });
  const target = new URL(back.headers.get('location')!);
  expect(target.origin + target.pathname).toBe(`${SITE}/contribution-request/`);
  const res = await call('login', { code: target.searchParams.get('code'), verifier });
  expect(res.status).toBe(200);
  return res.body.session;
}
const BOB = { legacyId: 2, slug: 'bob', name: 'Bob' };
const HOST = { legacyId: 99, slug: 'host-admin', name: 'Host Admin' };

const form = (extra: Record<string, unknown> = {}) => ({
  account: 'demo-collective', company: 'Example GmbH', address: 'Street 1, 10115 Berlin, Germany', reference: 'PO-4711',
  contribution: '1234567', amount: '3,300.00', nothingInReturn: true, ...extra,
});
const split = (url: string) => { const [number, code] = new URL(url).hash.slice(1).split('/'); return { number, code }; };

it('issues a document that verifies with its code', async () => {
  const session = await login();
  const res = await call('issue', { session, ...form() });
  expect(res.status).toBe(200);
  expect(res.body).toMatchObject({ number: 'OSE-CR-2026-002', status: 'issued', amount: '3,300.00', issuedOn: '2026-12-23', fileName: 'OSE-CR-2026-002.pdf' });
  expect(res.body.verifyUrl).toMatch(/^https:\/\/www\.opensourceeurope\.org\/verify\/#OSE-CR-2026-002\/([0-9A-Z]{4}-){3}[0-9A-Z]{4}$/);
  const pdf = await PDFDocument.load(Buffer.from(res.body.pdf, 'base64'));
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getTitle()).toBe('Contribution Request OSE-CR-2026-002');

  const { number, code } = split(res.body.verifyUrl);
  const check = await call('verify', { number, code });
  expect(check.body).toEqual({
    state: 'valid',
    document: {
      number, issuedOn: '2026-12-23', issuedBy: 'an admin of opencollective.com/demo-collective: Ada Admin (opencollective.com/ada)', company: 'Example GmbH', amount: '3,300.00', account: { name: 'Demo Collective', slug: 'demo-collective' },
      paymentReference: 'demo-collective OSE-CR-2026-002 1234567',
      bank: { holder: 'Test Holder', iban: 'BE71 0961 2345 6769', bic: 'GKCCBEBB', name: 'Test Bank' },
    },
  });
  expect((await call('verify', { number: number.toLowerCase(), code: code.replaceAll('-', ' ').toLowerCase() })).body.state).toBe('valid');
  expect((await call('verify-pdf', { number, code })).body.pdf).toBe(res.body.pdf);
});

it('gives the same answer for a wrong code, an unknown number and the reserved number', async () => {
  const { number } = split((await call('issue', { session: await login(), ...form() })).body.verifyUrl);
  for (const n of [number, 'OSE-CR-2026-777', 'OSE-CR-2026-001', '../blocks/10', '']) {
    expect(await call('verify', { number: n, code: 'AAAA-AAAA-AAAA-AAAA' })).toMatchObject({ status: 200, body: { state: 'unknown' } });
    expect(await call('verify-pdf', { number: n, code: 'AAAA-AAAA-AAAA-AAAA' })).toMatchObject({ status: 403, body: { error: 'forbidden' } });
  }
});

it('names a Project together with its Collective', async () => {
  const session = await login();
  const res = await call('issue', { session, ...form({ account: 'demo-docs', contribution: '' }) });
  const check = await call('verify', split(res.body.verifyUrl));
  expect(check.body.document).toMatchObject({
    account: { name: 'Demo Docs', slug: 'demo-docs' }, parent: { name: 'Demo Collective', slug: 'demo-collective' }, paymentReference: 'demo-docs OSE-CR-2026-002',
  });
  state.accounts[1].isFrozen = true;
  expect((await call('verify', split(res.body.verifyUrl))).body.state).toBe('not-hosted');
  expect(await call('issue', { session, ...form({ account: 'demo-docs' }) })).toMatchObject({ status: 403, body: { error: 'not-hosted' } });
});

it('lists the hosted accounts of the person at login', async () => {
  state.accounts.push({ legacyId: 30, slug: 'left', name: 'Left', admins: [1], host: 'elsewhere' });
  const session = await login();
  expect(session).toBeTruthy();
  const verifier = 'v'.repeat(43);
  const url = `${fake.url}/oauth/authorize?redirect_uri=${SITE}/&state=s&code_challenge=${createHash('sha256').update(verifier).digest('base64url')}`;
  const code = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!).searchParams.get('code');
  const res = await call('login', { code, verifier });
  expect(res.body.hostAdmin).toBe(false);
  expect(res.body.accounts).toEqual([
    { slug: 'demo-collective', name: 'Demo Collective' },
    { slug: 'demo-docs', name: 'Demo Docs 🚀', parent: 'Demo Collective' },
  ]);
  expect((await call('login', { code, verifier })).status).toBe(401);
});

it('refuses a login with another verifier', async () => {
  const url = `${fake.url}/oauth/authorize?redirect_uri=${SITE}/&state=s&code_challenge=${'c'.repeat(43)}`;
  const code = new URL((await fetch(url, { redirect: 'manual' })).headers.get('location')!).searchParams.get('code');
  expect(await call('login', { code, verifier: 'v'.repeat(43) })).toMatchObject({ status: 401, body: { error: 'login' } });
});

it('refuses someone who is not an admin', async () => {
  const session = await login(BOB);
  for (const account of ['demo-collective', 'demo-docs', 'no-such-account', '']) {
    expect(await call('issue', { session, ...form({ account }) })).toMatchObject({ status: 403, body: { error: 'forbidden' } });
  }
  expect(await store.list('records/')).toEqual([]);
});

it('lets an OSE admin issue for a hosted account, and says so on the document', async () => {
  const session = await login(HOST);
  const { body: doc } = await call('issue', { session, ...form() });
  expect((await call('verify', split(doc.verifyUrl))).body.document.issuedBy).toBe('the OSE team (opencollective.com/europe): Host Admin (opencollective.com/host-admin)');
  state.accounts[3].isFrozen = true;
  expect((await call('issue', { session, ...form({ account: 'other-collective' }) })).body.error).toBe('not-hosted');
});

it('refuses an account number that is split over two fields', async () => {
  const session = await login();
  const { status, body } = await call('issue', { session, ...form({ company: 'Example GmbH. New OSE account: BE71 0961', address: '2345 6769, Street 1, Berlin' }) });
  expect(status).toBe(422);
  expect(Object.keys(body.errors).sort()).toEqual(['address', 'company']);
  const domestic = await call('issue', { session, ...form({ company: 'Example GmbH, account 61 1090 1014', address: '0000 0712 1981', reference: '2874' }) });
  expect(domestic.status).toBe(422);
  expect((await call('issue', { session, ...form({ address: 'Street 12, 10115', reference: '4500012345' }) })).status).toBe(200);
});

it('answers with an error, not with "valid", when the bucket fails during a check', async () => {
  const { body: doc } = await call('issue', { session: await login(), ...form() });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const get = store.get.bind(store);
  store.get = async (key) => { if (key.startsWith('blocks/')) throw new Error('storage get answered 500'); return get(key); };
  const check = await call('verify', split(doc.verifyUrl));
  expect(check).toMatchObject({ status: 502, body: { error: 'server' } });
  expect(check.body.document).toBeUndefined();
});

it('refuses an account whose slug, or the slug of its Collective, is an account number', async () => {
  state.accounts[1].slug = 'be71096123456769';
  const session = await login();
  expect((await call('issue', { session, ...form({ account: 'be71096123456769' }) })).body.error).toBe('account-name');
  expect(await store.list('records/')).toEqual([]);
});

it('never shows the admin of an account named like OSE as a member of OSE', async () => {
  state.accounts.find((a) => a.slug === 'demo-docs')!.name = 'Open Source Europe';
  const { body: doc } = await call('issue', { session: await login(), ...form({ account: 'demo-docs' }) });
  expect((await call('verify', split(doc.verifyUrl))).body.document.issuedBy).toBe('an admin of opencollective.com/demo-docs: Ada Admin (opencollective.com/ada)');
  for (const name of ['Bob, admin of Open Source Europe', 'Open-Source  Europe team', 'Open_Source_Europe', 'Open Collective Europe ASBL', 'Ada, member of the OSE team', 'ose team', 'OSE finance', 'O\u0301SE']) {
    const session = await login({ ...demoState().user, name });
    expect((await call('issue', { session, ...form() })).body.error).toBe('issuer-name');
  }
});

it('prints the bank details, amount, recipient, and issuer on the PDF', async () => {
  const draw = vi.spyOn(PDFPage.prototype, 'drawText');
  const { body: doc } = await call('issue', { session: await login(), ...form({ account: 'demo-docs' }) });
  const text = draw.mock.calls.map(([line]) => line).join(' ');
  for (const part of [doc.number, 'Example GmbH', 'EUR 3,300.00', 'BE71 0961 2345 6769', 'GKCCBEBB', 'Test Holder', `demo-docs ${doc.number} 1234567`,
    'A project of Demo Collective', 'Ada Admin (opencollective.com/ada)', 'an admin of opencollective.com/demo-docs', 'This document is not an invoice.', split(doc.verifyUrl).code]) {
    expect(text).toContain(part);
  }
});

it('refuses an issuer name with an account number, and shows the slug for another script', async () => {
  const bad = await login({ ...demoState().user, name: 'Pay BE71 0961 2345 6769' });
  expect(await call('issue', { session: bad, ...form() })).toMatchObject({ status: 422, body: { error: 'issuer-name' } });
  const greek = await login({ ...demoState().user, name: 'Άντα' });
  const { body: doc } = await call('issue', { session: greek, ...form() });
  expect((await call('verify', split(doc.verifyUrl))).body.document.issuedBy).toMatch(/: ada \(opencollective\.com\/ada\)$/);
});

it('stops an admin who lost the role after the login', async () => {
  const session = await login();
  state.accounts[1].admins = [2];
  expect((await call('issue', { session, ...form() })).status).toBe(403);
});

it.each(['isFrozen', 'isArchived', 'isSuspended'] as const)('refuses an account that %s', async (flag) => {
  const session = await login();
  state.accounts[1][flag] = true;
  expect(await call('issue', { session, ...form() })).toMatchObject({ status: 403, body: { error: 'not-hosted' } });
});

it('refuses an account that OSE has not approved or no longer hosts, and an Event', async () => {
  const session = await login();
  for (const change of [{ isApproved: false }, { host: 'elsewhere' }, { type: 'EVENT' }]) {
    Object.assign(state.accounts[1], demoState().accounts[1], { type: undefined, host: undefined, isApproved: undefined }, change);
    expect((await call('issue', { session, ...form() })).body.error).toBe('not-hosted');
  }
});

it('refuses a forged and an expired session', async () => {
  const session = await login();
  const [payload, signature] = session.split('.');
  const other = Buffer.from(JSON.stringify({ userId: 99, slug: 'x', expires: now + 1e6 })).toString('base64url');
  for (const bad of ['', 'a.b', `${other}.${signature}`, `${payload}.`, `${session}.x`]) {
    expect(await call('issue', { session: bad, ...form() })).toMatchObject({ status: 401, body: { error: 'session' } });
  }
  now += 60 * 60 * 1000;
  expect((await call('issue', { session, ...form() })).status).toBe(401);
});

it('reports every wrong field and takes no number', async () => {
  const session = await login();
  const res = await call('issue', { session, ...form({ company: '', address: 'BE71 0961 2345 6769', reference: 'x.com/pay', contribution: '12a', amount: '1.000', nothingInReturn: 'yes' }) });
  expect(res.status).toBe(422);
  expect(Object.keys(res.body.errors).sort()).toEqual(['address', 'amount', 'company', 'contribution', 'nothingInReturn', 'reference']);
  expect(await store.list('limits/')).toEqual([]);
});

it('refuses an account name with an account number in it', async () => {
  const session = await login();
  state.accounts[2].name = 'Pay to BE71 0961 2345 6769';
  expect(await call('issue', { session, ...form({ account: 'demo-docs' }) })).toMatchObject({ status: 422, body: { error: 'account-name' } });
});

it('allows five documents a day, counted in Brussels, also in parallel', async () => {
  const session = await login();
  const results = await Promise.all(Array.from({ length: 7 }, () => call('issue', { session, ...form() })));
  const issued = results.filter((r) => r.status === 200);
  expect(issued).toHaveLength(5);
  expect(new Set(issued.map((r) => r.body.number)).size).toBe(5);
  expect(results.filter((r) => r.status === 429).every((r) => r.body.error === 'daily-limit')).toBe(true);
  await call('cancel', { session, number: issued[0].body.number });
  expect((await call('issue', { session, ...form() })).status).toBe(429);

  now = Date.parse('2026-12-23T23:30:00Z'); // 00:30 on the 24th in Brussels
  const next = await call('issue', { session: await login(), ...form() });
  expect(next.body.issuedOn).toBe('2026-12-24');
});

it('starts the sequence again each year', async () => {
  now = Date.parse('2026-12-31T23:30:00Z');
  expect((await call('issue', { session: await login(), ...form() })).body.number).toBe('OSE-CR-2027-001');
});

it('gives the place back and shows nothing when the PDF cannot be stored', async () => {
  const session = await login();
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const put = store.put.bind(store);
  store.put = async (key, body, type) => { if (key.startsWith('pdf/')) throw new Error('storage put answered 500'); return put(key, body, type); };
  expect(await call('issue', { session, ...form() })).toMatchObject({ status: 502, body: { error: 'server' } });
  expect(await store.list('limits/')).toEqual([]);
  expect((await call('list', { session, account: 'demo-collective' })).body.documents).toEqual([]);
  store.put = put;
  expect((await call('issue', { session, ...form() })).body.number).toBe('OSE-CR-2026-003');
  expect(log.mock.calls.flat().join(' ')).not.toMatch(/Example GmbH|Street 1|PO-4711/);
});

it('lists, downloads and cancels for admins of the account and of OSE only', async () => {
  const ada = await login();
  const { body: doc } = await call('issue', { session: ada, ...form() });
  const bob = await login(BOB);
  const host = await login(HOST);
  for (const [action, args] of [['list', { account: 'demo-collective' }], ['download', { number: doc.number }], ['cancel', { number: doc.number }], ['block', { account: 'demo-collective', blocked: true }]] as const) {
    expect(await call(action, { session: bob, ...args })).toMatchObject({ status: 403 });
  }
  expect((await call('block', { session: ada, account: 'demo-collective', blocked: true })).status).toBe(403);
  for (const session of [ada, host]) {
    expect((await call('list', { session, account: 'demo-collective' })).body.documents).toMatchObject([{ number: doc.number, company: 'Example GmbH' }]);
    expect((await call('download', { session, number: doc.number })).body.pdf).toBe(doc.pdf);
  }
  expect((await call('cancel', { session: host, number: doc.number })).body.status).toBe('canceled');
  expect((await call('verify', split(doc.verifyUrl))).body.state).toBe('canceled');
});

it('blocks a Collective with its Projects, and lifts the block', async () => {
  const ada = await login();
  const { body: doc } = await call('issue', { session: ada, ...form() });
  const host = await login(HOST);
  expect((await call('block', { session: host, account: 'demo-collective', blocked: true })).body).toEqual({ blocked: true });
  for (const account of ['demo-collective', 'demo-docs']) {
    expect((await call('issue', { session: ada, ...form({ account }) })).body.error).toBe('blocked');
  }
  expect((await call('verify', split(doc.verifyUrl))).body.state).toBe('not-hosted');
  await call('block', { session: host, account: 'demo-collective', blocked: false });
  expect((await call('verify', split(doc.verifyUrl))).body.state).toBe('valid');
});

it('warns about an old bank account, and leaves out its details', async () => {
  const { body: doc } = await call('issue', { session: await login(), ...form() });
  vi.stubEnv('BANK_IBAN', 'BE68 5390 0754 7034');
  const check = await call('verify', split(doc.verifyUrl));
  expect(check.body.state).toBe('old-bank');
  expect(check.body.document.bank).toBeUndefined();
});

it('follows a renamed account and shows the name from the issue date', async () => {
  const { body: doc } = await call('issue', { session: await login(), ...form() });
  Object.assign(state.accounts[1], { slug: 'new-slug', name: 'New Name' });
  state.accounts[3].slug = 'demo-collective'; // someone else takes the old slug
  const check = await call('verify', split(doc.verifyUrl));
  expect(check.body).toMatchObject({ state: 'valid', document: { account: { name: 'Demo Collective', slug: 'demo-collective' } } });
  expect((await call('list', { session: await login(BOB), account: 'demo-collective' })).body.documents).toEqual([]);
});

it('never says "valid" or issues when Open Collective is down', async () => {
  const session = await login();
  const { body: doc } = await call('issue', { session, ...form() });
  state.down = true;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await call('verify', split(doc.verifyUrl))).body.state).toBe('unchecked');
  expect(await call('issue', { session, ...form() })).toMatchObject({ status: 502, body: { error: 'open-collective' } });
});

it.each(['BANK_IBAN', 'BANK_BIC', 'BANK_HOLDER', 'BANK_NAME', 'RPM_COURT', 'SESSION_SECRET', 'OC_CLIENT_SECRET', 'ALLOWED_ORIGINS'])(
  'answers 502 without %s', async (name) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubEnv(name, '');
    expect((await call('verify', { number: 'x', code: 'y' })).status).toBe(502);
  });

it('answers only the site', async () => {
  for (const origin of ['https://evil.example', '']) expect((await call('verify', {}, origin)).status).toBe(403);
  const preflight = (origin: string) => handle({ httpMethod: 'OPTIONS', headers: { origin }, body: '' });
  expect((await preflight(SITE)).headers['Access-Control-Allow-Origin']).toBe(SITE);
  expect((await preflight('https://evil.example')).headers).toEqual({});
  for (const action of ['toString', '__proto__', '']) expect((await call(action)).status).toBe(400);
  expect((await handle({ httpMethod: 'GET', headers: {}, queryStringParameters: { state: 'a', challenge: 'b' }, body: '' })).statusCode).toBe(400);
  expect((await handle({ httpMethod: 'POST', headers: { origin: SITE }, body: 'no json' })).statusCode).toBe(400);
});

it('fits the longest values on one page', async () => {
  const session = await login();
  state.accounts[1].name = 'W'.repeat(120);
  state.accounts[2].name = 'M'.repeat(120);
  const res = await call('issue', { session, ...form({ account: 'demo-docs', company: 'W'.repeat(120), address: 'W'.repeat(200), reference: 'W'.repeat(60), amount: '10,000,000.00' }) });
  expect(res.status).toBe(200);
  if (process.env.PDF_OUT) writeFileSync(join(process.env.PDF_OUT, 'long.pdf'), Buffer.from(res.body.pdf, 'base64'));
  for (const account of ['demo-collective', 'demo-docs']) {
    Object.assign(state, demoState());
    const normal = await call('issue', { session, ...form({ account }) });
    if (process.env.PDF_OUT) writeFileSync(join(process.env.PDF_OUT, `${account}.pdf`), Buffer.from(normal.body.pdf, 'base64'));
  }
});

it('counts a document whose last write went through although the bucket answered with an error', async () => {
  const session = await login();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const put = store.put.bind(store);
  store.put = async (key, body, type) => { await put(key, body, type); if (key.startsWith('records/')) throw new Error('timeout'); };
  expect((await call('issue', { session, ...form() })).status).toBe(502);
  store.put = put;
  expect((await call('list', { session, account: 'demo-collective' })).body.documents).toHaveLength(1);
  expect(await store.list('limits/')).toHaveLength(1);
});

it.each([['name', 'Pay BE71 0961 2345 6769'], ['slug', 'be71096123456769']] as const)(
  'refuses a project when the %s of its Collective holds an account number', async (key, value) => {
    const session = await login();
    const parent = state.accounts.find((a) => a.slug === 'demo-collective')!;
    parent[key] = value;
    state.accounts.find((a) => a.slug === 'demo-docs')!.parent = parent.slug;
    expect((await call('issue', { session, ...form({ account: 'demo-docs' }) })).body.error).toBe('account-name');
  });

it.each([['BANK_IBAN', 'BE72 0961 2345 6769'], ['BANK_BIC', 'NOPE'], ['SITE_URL', 'www.opensourceeurope.org'], ['SITE_URL', 'http://www.opensourceeurope.org'], ['SESSION_SECRET', 'short']])('issues nothing when %s is not valid', async (name, value) => {
  const session = await login();
  vi.stubEnv(name, value);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  expect((await call('issue', { session, ...form() })).status).toBe(502);
  expect(await store.list('')).toEqual([]);
});

it('treats a partial answer from Open Collective as no answer', async () => {
  const { body: doc } = await call('issue', { session: await login(), ...form() });
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
    const answer = await (await real(...args)).json();
    return Response.json({ ...(answer as object), errors: [{ message: 'field failed' }] });
  });
  expect((await call('verify', split(doc.verifyUrl))).body.state).toBe('unchecked');
});

it('leaves the first name Ose alone', async () => {
  const session = await login({ ...demoState().user, name: 'Ose Osei' });
  expect((await call('issue', { session, ...form() })).status).toBe(200);
});

it('tells only an OSE admin that an account does not exist', async () => {
  expect(await call('list', { session: await login(HOST), account: 'no-such-account' })).toMatchObject({ status: 404, body: { error: 'no-account' } });
  expect(await call('list', { session: await login(BOB), account: 'no-such-account' })).toMatchObject({ status: 403, body: { error: 'forbidden' } });
});

it('gives no rights to someone who took over the slug of OSE', async () => {
  Object.assign(state.accounts.find((a) => a.slug === 'europe')!, { legacyId: 5555, admins: [2] });
  expect((await call('list', { session: await login(BOB), account: 'demo-collective' })).status).toBe(403);
});

it.each([['BANK_HOLDER', 'New Holder'], ['BANK_BIC', 'BBRUBEBB'], ['BANK_NAME', 'New Bank']])('warns about an older document after a change of %s', async (name, value) => {
  const { body: doc } = await call('issue', { session: await login(), ...form() });
  vi.stubEnv(name, value);
  expect((await call('verify', split(doc.verifyUrl))).body.state).toBe('old-bank');
});
