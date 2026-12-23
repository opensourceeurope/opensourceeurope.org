import { formatAmount, parseAmount } from './amount';
import { ConfigError, configFromEnv, storageFromEnv, type Bank, type Config } from './config';
import {
  brusselsDate, cancelDocument, DAILY_LIMIT, documentsOf, findByCode, findDocument, isBlocked, newCode, readPdf,
  reserveNumber, saveIssued, setBlocked, takeDailyPlace, type DocumentRecord,
} from './documents';
import { MAX } from './limits';
import { HOST_ID, HOST_SLUG, OcLoginRefused, OcUnavailable, openCollective, type Account, type OpenCollective } from './oc';
import { drawPdf, fontCoverage, issuerText, spacedIban, type Assets } from './pdf';
import { createSession, readSession, type Session } from './session';
import { s3Store, type Store } from './store';
import { MAX_DIGITS_ACROSS_FIELDS, checkField, hasAccountNumber, namesOse, printableName, tidy, type CanPrint } from './text';

type Event = {
  httpMethod: string;
  headers: Record<string, string>;
  queryStringParameters?: Record<string, string> | null;
  body: string;
  isBase64Encoded?: boolean;
};
type Result = { statusCode: number; headers: Record<string, string>; body: string };
type Json = Record<string, unknown>;

/** An answer other than 200. The page shows its own text for each `error`. */
class Refusal extends Error {
  constructor(readonly status: number, readonly error: string, readonly errors?: Record<string, string>) {
    super(error);
  }
}

type Deps = {
  assets: () => Promise<Assets>;
  /** Tests and the dev server pass a folder. The deployed function uses the bucket. */
  store?: Store;
  now?: () => number;
};

type Context = {
  config: Config;
  store: Store;
  oc: OpenCollective;
  assets: Assets;
  canPrint: CanPrint;
  now: number;
};

const str = (body: Json, key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '');

function requireSession(ctx: Context, body: Json): Session {
  const session = readSession(str(body, 'session'), ctx.config.sessionSecret, ctx.now);
  if (!session) throw new Refusal(401, 'session');
  return session;
}

async function isHostAdmin(ctx: Context, userId: number): Promise<boolean> {
  const host = await ctx.oc.account({ slug: HOST_SLUG });
  return host?.id === HOST_ID && host.adminIds.includes(userId);
}

/** Lets in an admin of the account and an admin of OSE. Only an admin of OSE learns that an account does not exist. */
async function requireAccess(ctx: Context, session: Session, by: { ref: string } | { slug: string }): Promise<Account> {
  const account = await ctx.oc.account(by);
  if (account?.adminIds.includes(session.userId)) return account;
  if (await isHostAdmin(ctx, session.userId)) {
    if (account) return account;
    throw new Refusal(404, 'no-account');
  }
  throw new Refusal(403, 'forbidden');
}

const verifyUrl = (ctx: Context, record: DocumentRecord) => `${ctx.config.siteUrl}/verify/#${record.number}/${record.code}`;

/** What an admin sees about a document. */
const summary = (ctx: Context, r: DocumentRecord) => ({
  number: r.number,
  status: r.status,
  issuedOn: r.issuedOn,
  company: r.company,
  amount: formatAmount(r.amountCents),
  verifyUrl: verifyUrl(ctx, r),
});

const pdfAnswer = async (ctx: Context, number: string) => ({
  fileName: `${number}.pdf`,
  pdf: Buffer.from(await readPdf(ctx.store, number)).toString('base64'),
});

async function login(ctx: Context, body: Json) {
  const user = await ctx.oc.login(str(body, 'code'), str(body, 'verifier'));
  const [accounts, hostAdmin] = await Promise.all([ctx.oc.accountsOf(user.slug), isHostAdmin(ctx, user.id)]);
  return {
    session: createSession(user, ctx.config.sessionSecret, ctx.now),
    user: { name: user.name },
    hostAdmin,
    accounts: accounts.map((a) => ({ slug: a.slug, name: a.name, parent: a.parent?.name })),
  };
}

async function issue(ctx: Context, body: Json) {
  const session = requireSession(ctx, body);

  const errors: Record<string, string> = {};
  const field = (name: 'company' | 'address' | 'reference', required: boolean, allowDomain: boolean) => {
    const value = tidy(str(body, name));
    const problem = checkField(value, { max: MAX[name], required, allowDomain, canPrint: ctx.canPrint });
    if (problem) errors[name] = problem;
    return value;
  };
  const company = field('company', true, true);
  const address = field('address', true, false);
  const reference = field('reference', false, false);
  const contribution = str(body, 'contribution').trim().replace(/^#/, '');
  if (contribution && !(/^\d+$/.test(contribution) && contribution.length <= MAX.contribution)) {
    errors.contribution = 'Use the digits of the contribution number only.';
  }
  // These values stand close together on the document, so one account number could be split over them.
  if (!Object.keys(errors).length && hasAccountNumber([company, address, reference].filter(Boolean).join(', '), MAX_DIGITS_ACROSS_FIELDS)) {
    errors.company = errors.address = 'Leave out account numbers, also in parts. The document shows the OSE bank details.';
  }
  const amountCents = parseAmount(str(body, 'amount'));
  if (amountCents === null) errors.amount = 'Enter an amount from 1.00 to 10,000,000.00, for example 3300.00.';
  if (body.nothingInReturn !== true) errors.nothingInReturn = 'Confirm this to issue the document.';
  if (Object.keys(errors).length || amountCents === null) throw new Refusal(422, 'invalid', errors);

  const account = await requireAccess(ctx, session, { slug: str(body, 'account') });
  if (!account.eligible) throw new Refusal(403, 'not-hosted');
  if (await isBlocked(ctx.store, account)) throw new Refusal(403, 'blocked');

  const name = printableName(account.name, account.slug, ctx.canPrint);
  const parentName = account.parent && printableName(account.parent.name, account.parent.slug, ctx.canPrint);
  if (name === null || parentName === null) throw new Refusal(422, 'account-name');
  const issuer = printableName(session.name, session.slug, ctx.canPrint);
  if (issuer === null || namesOse(session.name)) throw new Refusal(422, 'issuer-name');

  const issuedOn = brusselsDate(ctx.now);
  const place = await takeDailyPlace(ctx.store, session.userId, issuedOn);
  if (!place) throw new Refusal(429, 'daily-limit');

  let saving: string | undefined;
  try {
    const draft = await reserveNumber(ctx.store, issuedOn.slice(0, 4), (number) => ({
      number,
      code: newCode(),
      status: 'pending',
      issuedOn,
      issuedAt: new Date(ctx.now).toISOString(),
      account: { id: account.id, ref: account.ref, slug: account.slug, name, type: account.type },
      ...(account.parent && parentName && { parent: { ...account.parent, name: parentName } }),
      company,
      address,
      ...(reference && { reference }),
      ...(contribution && { contribution }),
      amountCents,
      paymentReference: [account.slug, number, contribution].filter(Boolean).join(' '),
      bank: ctx.config.bank,
      issuedBy: { id: session.userId, slug: session.slug, name: issuer, role: account.adminIds.includes(session.userId) ? 'admin' : 'ose' },
    }));
    const pdf = await drawPdf(ctx.assets, {
      record: draft,
      verifyUrl: verifyUrl(ctx, draft),
      verifyPage: `${ctx.config.siteUrl}/verify/`,
      rpmCourt: ctx.config.rpmCourt,
    });
    saving = draft.number;
    const record = await saveIssued(ctx.store, draft, pdf);
    return { ...summary(ctx, record), fileName: `${record.number}.pdf`, pdf: Buffer.from(pdf).toString('base64') };
  } catch (err) {
    // The admin gets the place back, unless the bucket holds the document despite the error, or cannot tell.
    const kept = saving && (await findDocument(ctx.store, saving).then((r) => r?.status === 'issued', () => true));
    if (!kept) await ctx.store.delete(place).catch(() => {});
    throw err;
  }
}

async function list(ctx: Context, body: Json) {
  const session = requireSession(ctx, body);
  const account = await requireAccess(ctx, session, { slug: str(body, 'account') });
  const [documents, blocked] = await Promise.all([documentsOf(ctx.store, account.id), isBlocked(ctx.store, account)]);
  return { account: { slug: account.slug, name: account.name, parent: account.parent?.name }, blocked, documents: documents.map((r) => summary(ctx, r)) };
}

/** Finds a document and checks that this person may handle it. */
async function ownDocument(ctx: Context, body: Json): Promise<{ session: Session; record: DocumentRecord }> {
  const session = requireSession(ctx, body);
  const record = await findDocument(ctx.store, str(body, 'number'));
  if (!record) throw new Refusal(403, 'forbidden');
  const account = await ctx.oc.account({ ref: record.account.ref });
  if (!account?.adminIds.includes(session.userId) && !(await isHostAdmin(ctx, session.userId))) throw new Refusal(403, 'forbidden');
  return { session, record };
}

async function download(ctx: Context, body: Json) {
  const { record } = await ownDocument(ctx, body);
  return pdfAnswer(ctx, record.number);
}

async function cancel(ctx: Context, body: Json) {
  const { session, record } = await ownDocument(ctx, body);
  return summary(ctx, await cancelDocument(ctx.store, record, { id: session.userId, slug: session.slug }, ctx.now));
}

async function block(ctx: Context, body: Json) {
  const session = requireSession(ctx, body);
  if (!(await isHostAdmin(ctx, session.userId))) throw new Refusal(403, 'forbidden');
  if (typeof body.blocked !== 'boolean') throw new Refusal(400, 'request');
  const account = await ctx.oc.account({ slug: str(body, 'account') });
  if (!account) throw new Refusal(404, 'no-account');
  await setBlocked(ctx.store, account.id, body.blocked, session.slug, ctx.now);
  return { blocked: await isBlocked(ctx.store, account) };
}

/**
 * hosted: the account still passes the checks of the day it was issued.
 * unchecked: Open Collective did not answer, so the page must not say "hosted".
 */
async function hostingState(ctx: Context, record: DocumentRecord): Promise<'hosted' | 'not-hosted' | 'unchecked'> {
  try {
    const account = await ctx.oc.account({ ref: record.account.ref });
    if (!account?.eligible || account.id !== record.account.id) return 'not-hosted';
    return (await isBlocked(ctx.store, account)) ? 'not-hosted' : 'hosted';
  } catch (err) {
    if (err instanceof OcUnavailable) return 'unchecked';
    throw err;
  }
}

const sameBank = (a: Bank, b: Bank) => a.iban === b.iban && a.bic === b.bic && a.holder === b.holder && a.name === b.name;

async function verify(ctx: Context, body: Json) {
  const record = await findByCode(ctx.store, str(body, 'number'), str(body, 'code'));
  if (!record) return { state: 'unknown' };
  const hosting = record.status === 'canceled' ? 'hosted' : await hostingState(ctx, record);
  const state =
    record.status === 'canceled' ? 'canceled'
    : hosting !== 'hosted' ? hosting
    : !sameBank(record.bank, ctx.config.bank) ? 'old-bank'
    : 'valid';
  return {
    state,
    document: {
      number: record.number,
      issuedOn: record.issuedOn,
      issuedBy: issuerText(record),
      company: record.company,
      amount: formatAmount(record.amountCents),
      account: { name: record.account.name, slug: record.account.slug },
      ...(record.parent && { parent: { name: record.parent.name, slug: record.parent.slug } }),
      paymentReference: record.paymentReference,
      // Only for a document that is safe to pay from.
      ...(state === 'valid' && { bank: { ...record.bank, iban: spacedIban(record.bank.iban) } }),
    },
  };
}

async function verifyPdf(ctx: Context, body: Json) {
  const record = await findByCode(ctx.store, str(body, 'number'), str(body, 'code'));
  if (!record) throw new Refusal(403, 'forbidden');
  return pdfAnswer(ctx, record.number);
}

const ACTIONS: Record<string, (ctx: Context, body: Json) => Promise<Json>> = {
  login, issue, list, download, cancel, block, verify, 'verify-pdf': verifyPdf,
};

export function createHandler(deps: Deps) {
  let loaded: Promise<{ assets: Assets; canPrint: CanPrint }> | undefined;
  const load = () => (loaded ??= deps.assets().then((assets) => ({ assets, canPrint: fontCoverage(assets) })));

  return async (event: Event, _context?: unknown): Promise<Result> => {
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(event.headers ?? {})) headers[k.toLowerCase()] = String(v);
    const plain = (statusCode: number, extra: Record<string, string> = {}): Result => ({ statusCode, headers: extra, body: '' });

    let config: Config;
    let store: Store;
    try {
      config = configFromEnv(process.env);
      store = deps.store ?? s3Store(storageFromEnv(process.env));
    } catch (err) {
      console.error('contribution-request: config error', err instanceof ConfigError ? err.message : 'unknown');
      return plain(502);
    }
    const oc = openCollective({ ...config.oc, redirectUri: `${config.siteUrl}/contribution-request/` });

    // The login window opens this address, and it sends the browser on to Open Collective.
    if (event.httpMethod === 'GET') {
      const { state = '', challenge = '' } = event.queryStringParameters ?? {};
      if (!/^[\w-]{43}$/.test(state) || !/^[\w-]{43}$/.test(challenge)) return plain(400);
      return plain(302, { Location: oc.authorizeUrl(state, challenge), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    }

    const origin = headers.origin;
    const allowed = !!origin && config.allowedOrigins.includes(origin);
    const cors: Record<string, string> = allowed ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {};
    if (event.httpMethod === 'OPTIONS') {
      return plain(204, allowed ? { ...cors, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'content-type' } : {});
    }
    if (event.httpMethod !== 'POST') return plain(405);
    if (!allowed) return plain(403);

    const json = (statusCode: number, payload: Json): Result => ({
      statusCode,
      headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      body: JSON.stringify(payload),
    });
    const raw = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : (event.body ?? '');
    if (raw.length > 20_000) return json(413, { error: 'request' });
    let body: Json;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: 'request' });
    }
    const name = body && typeof body === 'object' ? str(body, 'action') : '';
    if (!Object.hasOwn(ACTIONS, name)) return json(400, { error: 'request' });

    try {
      const { assets, canPrint } = await load();
      return json(200, await ACTIONS[name]({ config, store, oc, assets, canPrint, now: (deps.now ?? Date.now)() }, body));
    } catch (err) {
      if (err instanceof Refusal) return json(err.status, { error: err.error, ...(err.errors && { errors: err.errors }) });
      if (err instanceof OcLoginRefused) return json(401, { error: 'login' });
      // Messages name the step and a status code. They hold no form values, codes or tokens.
      console.error(`contribution-request: ${name} failed`, err instanceof Error ? err.message : 'unknown');
      return json(502, { error: err instanceof OcUnavailable ? 'open-collective' : 'server' });
    }
  };
}
