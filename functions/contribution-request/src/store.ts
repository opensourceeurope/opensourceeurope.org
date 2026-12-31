import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AwsClient } from 'aws4fetch';

/**
 * The private bucket. `create` writes only when the key is free, and tells
 * whether it did. Document numbers and daily limits depend on it.
 */
export interface Store {
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, body: Uint8Array | string, type?: string): Promise<void>;
  create(key: string, body: string): Promise<boolean>;
  delete(key: string): Promise<void>;
  /** All keys under a prefix, in alphabetical order. */
  list(prefix: string): Promise<string[]>;
}

export async function getJson<T>(store: Store, key: string): Promise<T | null> {
  const body = await store.get(key);
  return body ? (JSON.parse(Buffer.from(body).toString('utf8')) as T) : null;
}

export type S3Options = { endpoint: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string };

/** Object Storage. Scaleway documents If-None-Match under "Using conditional writes". */
export function s3Store(options: S3Options): Store {
  const { endpoint, bucket, ...credentials } = options;
  const client = new AwsClient({ ...credentials, service: 's3', retries: 2 });
  const base = `${endpoint.replace(/\/$/, '')}/${bucket}`;
  const send = (path: string, init: RequestInit = {}) => client.fetch(base + path, { ...init, signal: AbortSignal.timeout(15_000) });
  const fail = (what: string, res: Response) => new Error(`storage ${what} answered ${res.status}`);

  return {
    async get(key) {
      const res = await send(`/${key}`);
      if (res.status === 404) return null;
      if (!res.ok) throw fail('get', res);
      return new Uint8Array(await res.arrayBuffer());
    },
    async put(key, body, type = 'application/json') {
      const res = await send(`/${key}`, { method: 'PUT', body: body as BodyInit, headers: { 'content-type': type } });
      if (!res.ok) throw fail('put', res);
    },
    async create(key, body) {
      const res = await send(`/${key}`, { method: 'PUT', body, headers: { 'content-type': 'application/json', 'if-none-match': '*' } });
      // 412: the key exists. 409: another request is writing it right now.
      if (res.status === 412 || res.status === 409) return false;
      if (!res.ok) throw fail('create', res);
      return true;
    },
    async delete(key) {
      const res = await send(`/${key}`, { method: 'DELETE' });
      if (!res.ok && res.status !== 404) throw fail('delete', res);
    },
    async list(prefix) {
      const keys: string[] = [];
      let token: string | undefined;
      do {
        const query = new URLSearchParams({ 'list-type': '2', prefix });
        if (token) query.set('continuation-token', token);
        const res = await send(`?${query}`);
        if (!res.ok) throw fail('list', res);
        const xml = await res.text();
        for (const match of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(match[1]);
        token = xml.match(/<NextContinuationToken>([^<]+)</)?.[1].replaceAll('&amp;', '&');
      } while (token);
      return keys;
    },
  };
}

/** A folder on disk, for local development and tests. */
export function folderStore(root: string): Store {
  const path = (key: string) => join(root, key);
  const code = (err: unknown) => (err as NodeJS.ErrnoException).code;
  // Written next to the folder first, so nobody reads half a file. The bucket works that way too.
  const draft = async (key: string, body: Uint8Array | string) => {
    await mkdir(dirname(path(key)), { recursive: true });
    const file = `${root}.${randomUUID()}`;
    await writeFile(file, body);
    return file;
  };
  return {
    async get(key) {
      try {
        return new Uint8Array(await readFile(path(key)));
      } catch (err) {
        if (code(err) === 'ENOENT') return null;
        throw err;
      }
    },
    async put(key, body) {
      await rename(await draft(key, body), path(key));
    },
    async create(key, body) {
      const file = await draft(key, body);
      try {
        await link(file, path(key));
        return true;
      } catch (err) {
        if (code(err) === 'EEXIST') return false;
        throw err;
      } finally {
        await rm(file, { force: true });
      }
    },
    async delete(key) {
      await rm(path(key), { force: true });
    },
    async list(prefix) {
      try {
        const names = await readdir(path(prefix), { recursive: true, withFileTypes: true });
        return names
          .filter((entry) => entry.isFile())
          .map((entry) => join(entry.parentPath, entry.name).slice(root.length + 1))
          .sort();
      } catch (err) {
        if (code(err) === 'ENOENT') return [];
        throw err;
      }
    },
  };
}
