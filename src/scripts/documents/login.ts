/**
 * The Open Collective login in a second window. The page keeps the form and the
 * login secrets in memory, because the site stores nothing in the browser. The
 * second window comes back to this same page and passes the code on through a
 * BroadcastChannel, which only pages of this site can read.
 */
const CHANNEL = 'ose-documents-login';

type Message = { state: string; code: string | null };
export type LoginCode = { code: string; verifier: string };

const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

/** In the login window: passes the answer on and closes the window. Returns whether this is that window. */
export function finishLogin(): boolean {
  const query = new URLSearchParams(location.search);
  const state = query.get('state');
  if (!state || !(query.has('code') || query.has('error'))) return false;
  history.replaceState(null, '', location.pathname);
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage({ state, code: query.get('code') } satisfies Message);
  channel.close();
  window.close();
  return true;
}

export async function prepareLogin(endpoint: string) {
  const secrets = async () => {
    const verifier = random();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return { verifier, state: random(), challenge: base64url(new Uint8Array(digest)) };
  };
  // Made ahead of the click: a browser blocks a window that opens after a wait.
  let next = await secrets();
  let stop = () => {};

  /** Opens the window. Returns null when the browser blocked it. Resolves without a code when the login was refused. */
  return function open(): Promise<LoginCode | null> | null {
    const { verifier, state, challenge } = next;
    const address = new URL(endpoint);
    address.search = new URLSearchParams({ state, challenge }).toString();
    const opened = window.open(address, 'ose-login', 'popup,width=520,height=720');
    if (!opened) return null;
    stop();
    void secrets().then((made) => (next = made));
    return new Promise((resolve) => {
      const channel = new BroadcastChannel(CHANNEL);
      stop = () => channel.close();
      channel.addEventListener('message', ({ data }: MessageEvent<Message>) => {
        // Another tab may have a login of its own.
        if (data.state !== state) return;
        channel.close();
        resolve(data.code ? { code: data.code, verifier } : null);
      });
    });
  };
}
