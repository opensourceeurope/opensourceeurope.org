import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';

/**
 * A small stand-in for Open Collective, for the dev server and the tests. Its
 * login window logs in `user` at once. The API answers the queries of oc.ts.
 */
export type FakeAccount = {
  legacyId: number;
  slug: string;
  name: string;
  type?: string;
  admins: number[];
  parent?: string;
  host?: string;
  isApproved?: boolean;
  isArchived?: boolean;
  isFrozen?: boolean;
  isSuspended?: boolean;
};

export type FakeState = {
  user: { legacyId: number; slug: string; name: string };
  accounts: FakeAccount[];
  /** Answers every API call with 503. */
  down: boolean;
  /** Gives each login its own person, an admin of the demo accounts and of OSE. Parallel browser tests then never share a daily limit. */
  newPersonEachLogin?: boolean;
};

export const demoState = (): FakeState => ({
  user: { legacyId: 1, slug: 'ada', name: 'Ada Admin' },
  down: false,
  accounts: [
    { legacyId: 9807, slug: 'europe', name: 'Open Source Europe', type: 'ORGANIZATION', admins: [99], host: 'europe' },
    { legacyId: 10, slug: 'demo-collective', name: 'Demo Collective', admins: [1] },
    { legacyId: 11, slug: 'demo-docs', name: 'Demo Docs 🚀', type: 'PROJECT', parent: 'demo-collective', admins: [1] },
    { legacyId: 20, slug: 'other-collective', name: 'Other Collective', admins: [2] },
  ],
});

export async function startFakeOc(state: FakeState, port = 0): Promise<{ url: string; server: Server }> {
  type User = FakeState['user'];
  const codes = new Map<string, { challenge: string; user: User }>();
  const tokens = new Map<string, User>();
  let people = 1000;

  const nextUser = (): User => {
    if (!state.newPersonEachLogin) return state.user;
    const legacyId = ++people;
    for (const account of state.accounts) if (account.slug !== 'other-collective') account.admins.push(legacyId);
    return { legacyId, slug: `ada-${legacyId}`, name: 'Ada Admin' };
  };

  const shape = (a: FakeAccount, nested = false): Record<string, unknown> => {
    const parent = state.accounts.find((p) => p.slug === a.parent);
    const children = state.accounts.filter((c) => c.parent === a.slug);
    return {
      id: `acc_${a.legacyId}`,
      legacyId: a.legacyId,
      slug: a.slug,
      name: a.name,
      type: a.type ?? 'COLLECTIVE',
      isArchived: a.isArchived ?? false,
      isFrozen: a.isFrozen ?? false,
      isSuspended: a.isSuspended ?? false,
      isApproved: a.isApproved ?? true,
      host: { legacyId: (a.host ?? 'europe') === 'europe' ? 9807 : 1 },
      ...(!nested && {
        parent: parent ? shape(parent, true) : null,
        childrenAccounts: { totalCount: children.length, nodes: children.map((c) => shape(c, true)) },
        members: { totalCount: a.admins.length, nodes: a.admins.map((legacyId) => ({ account: { legacyId } })) },
      }),
    };
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (status: number, payload: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    };

    if (url.pathname === '/oauth/authorize') {
      const code = randomUUID();
      codes.set(code, { challenge: url.searchParams.get('code_challenge') ?? '', user: nextUser() });
      const back = new URL(url.searchParams.get('redirect_uri')!);
      back.searchParams.set('code', code);
      back.searchParams.set('state', url.searchParams.get('state') ?? '');
      res.writeHead(302, { location: back.href });
      return res.end();
    }
    if (url.pathname === '/oauth/token') {
      const form = new URLSearchParams(body);
      const login = codes.get(form.get('code') ?? '');
      codes.delete(form.get('code') ?? '');
      const verifier = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
      if (!login || login.challenge !== verifier || form.get('client_secret') !== 'demo-secret') return json(400, { error: 'invalid_grant' });
      const token = randomUUID();
      tokens.set(token, login.user);
      return json(200, { access_token: token });
    }
    if (state.down) return json(503, {});
    const { query, variables } = JSON.parse(body) as { query: string; variables: { id?: string; slug?: string } };
    if (query.includes('loggedInAccount')) {
      const user = tokens.get((req.headers.authorization ?? '').replace('Bearer ', ''));
      return json(200, { data: { loggedInAccount: user ?? null } });
    }
    if (query.includes('memberOf')) {
      const user = [...tokens.values()].find((u) => u.slug === variables.slug) ?? state.user;
      const mine = state.accounts.filter((a) => a.admins.includes(user.legacyId) && a.type !== 'ORGANIZATION' && !a.parent);
      return json(200, { data: { account: { memberOf: { totalCount: mine.length, nodes: mine.map((a) => ({ account: shape(a) })) } } } });
    }
    const found = state.accounts.find((a) => (variables.id ? `acc_${a.legacyId}` === variables.id : a.slug === variables.slug));
    json(200, { data: { account: found ? shape(found) : null } });
  });
  await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
  return { url: `http://localhost:${(server.address() as { port: number }).port}`, server };
}
