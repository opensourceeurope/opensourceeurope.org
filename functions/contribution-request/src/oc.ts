/** The Open Collective side: who logged in, and what an account looks like right now. */

export const HOST_SLUG = 'europe';
/** The number of the OSE account. It stays the same when someone else takes the slug. */
export const HOST_ID = 9807;

/** An account as the records store it. `ref` is the public API id. It survives a rename, and `id` never changes. */
export type AccountRef = { id: number; ref: string; slug: string; name: string; type: string };

export type Account = AccountRef & {
  parent?: AccountRef;
  /** Hosted by OSE, approved, and not archived, frozen or suspended. For a Project, its Collective too. */
  eligible: boolean;
  adminIds: number[];
};

/** Open Collective did not answer, or answered with an error. */
export class OcUnavailable extends Error {}
/** Open Collective refused the login. */
export class OcLoginRefused extends Error {}

type ApiAccount = {
  id: string;
  legacyId: number;
  slug: string;
  name: string | null;
  type: string;
  isArchived: boolean;
  isFrozen: boolean;
  isSuspended: boolean;
  isApproved?: boolean;
  host?: { legacyId: number } | null;
  parent?: ApiAccount | null;
  members?: { totalCount: number; nodes: { account: { legacyId: number } | null }[] };
  childrenAccounts?: { totalCount: number; nodes: ApiAccount[] };
};

const STATE = `id legacyId slug name type isArchived isFrozen isSuspended ... on AccountWithHost { isApproved host { legacyId } }`;
const PAGE = 100;

const toRef = (a: ApiAccount): AccountRef => ({ id: a.legacyId, ref: a.id, slug: a.slug, name: a.name ?? a.slug, type: a.type });

const hosted = (a: ApiAccount) =>
  a.host?.legacyId === HOST_ID && a.isApproved === true && !a.isArchived && !a.isFrozen && !a.isSuspended;

function isEligible(a: ApiAccount, parent: ApiAccount | null | undefined): boolean {
  if (!hosted(a)) return false;
  if (a.type === 'COLLECTIVE' || a.type === 'FUND') return true;
  return a.type === 'PROJECT' && !!parent && (parent.type === 'COLLECTIVE' || parent.type === 'FUND') && hosted(parent);
}

export type OcOptions = {
  url: string;
  apiUrl: string;
  clientId: string;
  clientSecret: string;
  apiToken?: string;
  redirectUri: string;
};

export function openCollective(options: OcOptions) {
  async function query<T>(text: string, variables: Record<string, unknown>, accessToken?: string): Promise<T> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (accessToken) headers.authorization = `Bearer ${accessToken}`;
    else if (options.apiToken) headers['personal-token'] = options.apiToken;
    let body: { data?: T; errors?: unknown[] };
    try {
      const res = await fetch(options.apiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({ query: text, variables }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      body = (await res.json()) as typeof body;
    } catch (err) {
      throw new OcUnavailable(`Open Collective API: ${err instanceof Error ? err.message : 'no answer'}`);
    }
    // A partial answer could hide an admin or a frozen account, so any error fails the check.
    if (body.errors?.length || !body.data) throw new OcUnavailable('Open Collective API: the answer holds errors');
    return body.data;
  }

  return {
    /** The login address. It asks for no scopes. */
    authorizeUrl(state: string, challenge: string): string {
      const params = new URLSearchParams({
        response_type: 'code',
        client_id: options.clientId,
        redirect_uri: options.redirectUri,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
      });
      return `${options.url}/oauth/authorize?${params}`;
    },

    /** Exchanges the code and reads who logged in. The access token is not kept. */
    async login(code: string, verifier: string): Promise<{ id: number; slug: string; name: string }> {
      let res: Response;
      try {
        res = await fetch(`${options.url}/oauth/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: options.clientId,
            client_secret: options.clientSecret,
            redirect_uri: options.redirectUri,
            code,
            code_verifier: verifier,
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new OcUnavailable('Open Collective login: no answer');
      }
      if (res.status >= 500 || res.status === 429) throw new OcUnavailable(`Open Collective login: status ${res.status}`);
      const token = res.ok ? ((await res.json().catch(() => null)) as { access_token?: string } | null)?.access_token : undefined;
      if (!token) throw new OcLoginRefused(`Open Collective login: status ${res.status}`);
      const { loggedInAccount: me } = await query<{ loggedInAccount: { legacyId: number; slug: string; name: string | null } | null }>(
        '{ loggedInAccount { legacyId slug name } }',
        {},
        token,
      );
      if (!me) throw new OcLoginRefused('Open Collective login: no account');
      return { id: me.legacyId, slug: me.slug, name: me.name ?? me.slug };
    },

    /** The accounts that a person can issue for: hosted ones they administer, and the Projects of those. */
    async accountsOf(userSlug: string): Promise<(AccountRef & { parent?: AccountRef })[]> {
      const found = new Map<number, AccountRef & { parent?: AccountRef }>();
      const add = (a: ApiAccount, parent?: ApiAccount | null) => {
        if (isEligible(a, parent)) found.set(a.legacyId, { ...toRef(a), ...(parent && { parent: toRef(parent) }) });
      };
      for (let offset = 0; ; offset += PAGE) {
        const { account } = await query<{ account: { memberOf: { totalCount: number; nodes: { account: ApiAccount | null }[] } } }>(
          `query($slug: String!, $offset: Int!) { account(slug: $slug) {
            memberOf(role: [ADMIN], accountType: [COLLECTIVE, FUND, PROJECT], limit: ${PAGE}, offset: $offset) { totalCount nodes { account {
              ${STATE} ... on AccountWithParent { parent { ${STATE} } }
              childrenAccounts(accountType: [PROJECT], limit: ${PAGE}) { totalCount nodes { ${STATE} } }
            } } } } }`,
          { slug: userSlug, offset },
        );
        for (const { account: a } of account.memberOf.nodes) {
          if (!a) continue;
          add(a, a.parent);
          for (const child of a.childrenAccounts?.nodes ?? []) add(child, a);
        }
        if (offset + PAGE >= account.memberOf.totalCount) break;
      }
      return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
    },

    /** One account with its current state and admins. Null when it does not exist. */
    async account(by: { ref: string } | { slug: string }): Promise<Account | null> {
      const { account: a } = await query<{ account: ApiAccount | null }>(
        `query($id: String, $slug: String) { account(id: $id, slug: $slug, throwIfMissing: false) {
          ${STATE} ... on AccountWithParent { parent { ${STATE} } }
          members(role: [ADMIN], limit: 1000) { totalCount nodes { account { legacyId } } }
        } }`,
        'ref' in by ? { id: by.ref } : { slug: by.slug },
      );
      if (!a) return null;
      return {
        ...toRef(a),
        ...(a.parent && { parent: toRef(a.parent) }),
        eligible: isEligible(a, a.parent),
        adminIds: (a.members?.nodes ?? []).flatMap((m) => (m.account ? [m.account.legacyId] : [])),
      };
    },
  };
}

export type OpenCollective = ReturnType<typeof openCollective>;
