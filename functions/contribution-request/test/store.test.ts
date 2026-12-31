import { mkdtempSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { folderStore, s3Store, type Store } from '../src/store';

// A minimal S3 server with conditional writes and lists of two keys per page.
const objects = new Map<string, Buffer>();
const seen: string[] = [];
let server: Server;
let endpoint: string;

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, 'http://localhost');
    const key = decodeURIComponent(url.pathname).replace(/^\/bucket\/?/, '');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    seen.push(String(req.headers.authorization));
    const end = (status: number, body: string | Buffer = '') => { res.writeHead(status); res.end(body); };
    if (key === 'broken') return end(403);
    if (req.method === 'PUT') {
      if (req.headers['if-none-match'] === '*' && objects.has(key)) return end(412);
      objects.set(key, Buffer.concat(chunks));
      return end(200);
    }
    if (req.method === 'DELETE') return end(objects.delete(key) ? 204 : 204);
    if (url.searchParams.has('list-type')) {
      const all = [...objects.keys()].filter((k) => k.startsWith(url.searchParams.get('prefix')!)).sort();
      const from = Number(url.searchParams.get('continuation-token')?.split('&')[1] ?? 0);
      const next = from + 2 < all.length ? `<NextContinuationToken>t&amp;${from + 2}</NextContinuationToken>` : '';
      return end(200, `<R>${all.slice(from, from + 2).map((k) => `<Contents><Key>${k}</Key></Contents>`).join('')}${next}</R>`);
    }
    const found = objects.get(key);
    return found ? end(200, found) : end(404);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  endpoint = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
afterAll(() => server.close());

const s3 = () => s3Store({ endpoint, region: 'pl-waw', bucket: 'bucket', accessKeyId: 'KEY', secretAccessKey: 'SECRET' });
const kinds: [string, () => Store][] = [
  ['bucket', s3],
  ['folder', () => folderStore(mkdtempSync(join(tmpdir(), 'store-')))],
];

describe.each(kinds)('%s store', (_name, make) => {
  it('reads, writes, lists and deletes', async () => {
    const store = make();
    expect(await store.get('a/none')).toBeNull();
    for (const key of ['a/3', 'a/1', 'a/2', 'b/1']) await store.put(key, key);
    expect(Buffer.from((await store.get('a/2'))!).toString()).toBe('a/2');
    expect(await store.list('a/')).toEqual(['a/1', 'a/2', 'a/3']);
    expect(await store.list('none/')).toEqual([]);
    await store.delete('a/2');
    await store.delete('a/2');
    expect(await store.get('a/2')).toBeNull();
  });
  it('creates a key only once, also under parallel requests', async () => {
    const store = make();
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => store.create('c/1', `v${i}`)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await store.create('c/1', 'late')).toBe(false);
  });
});

it('signs requests and fails on a refused one', async () => {
  await expect(s3().get('broken')).rejects.toThrow('storage get answered 403');
  await expect(s3().create('broken', '')).rejects.toThrow('403');
  expect(seen.every((h) => h.startsWith('AWS4-HMAC-SHA256 Credential=KEY/'))).toBe(true);
});
