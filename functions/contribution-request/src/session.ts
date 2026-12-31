import { createHmac, timingSafeEqual } from 'node:crypto';

/** Who logged in. The page keeps the signed token in memory only. */
export type Session = { userId: number; slug: string; name: string; expires: number };

const SESSION_MS = 60 * 60 * 1000;

const sign = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest();

export function createSession(user: { id: number; slug: string; name: string }, secret: string, now: number): string {
  const session: Session = { userId: user.id, slug: user.slug, name: user.name, expires: now + SESSION_MS };
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url');
  return `${payload}.${sign(payload, secret).toString('base64url')}`;
}

export function readSession(token: string, secret: string, now: number): Session | null {
  const [payload, signature, ...rest] = token.split('.');
  if (!payload || !signature || rest.length) return null;
  const given = Buffer.from(signature, 'base64url');
  const expected = sign(payload, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Session;
  return session.expires > now ? session : null;
}
