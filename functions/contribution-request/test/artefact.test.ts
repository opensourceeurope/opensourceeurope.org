import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';

// Runs the zip in a separate Node process, as Scaleway would. The fonts must
// load from inside the zip, and a missing setting must not pass.
it('ships a self-contained handler with its fonts and logo', () => {
  execFileSync('node', ['functions/contribution-request/build.mjs']);
  const out = mkdtempSync(join(tmpdir(), 'cr-zip-'));
  const files = unzipSync(new Uint8Array(readFileSync('functions/contribution-request/contribution-request.zip')));
  expect(Object.keys(files).sort()).toEqual(['assets/Manrope-500.ttf', 'assets/Manrope-700.ttf', 'assets/ose-logo-white.png', 'handler.js', 'package.json']);
  for (const [name, data] of Object.entries(files)) {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), data);
  }
  const code = Buffer.from(files['handler.js']).toString('utf8');
  expect(code).not.toContain('demo-secret');

  const run = (env: Record<string, string>) => {
    const script = `const { handle } = await import(${JSON.stringify(pathToFileURL(join(out, 'handler.js')).href)});
      const r = await handle({ httpMethod: 'POST', headers: { origin: 'https://site.example' }, body: JSON.stringify({ action: 'issue' }) });
      process.stdout.write(JSON.stringify([r.statusCode, r.body]));`;
    return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { cwd: out, env: { PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  };
  expect(run({})).toEqual([502, '']);
  expect(run({
    ALLOWED_ORIGINS: 'https://site.example', SITE_URL: 'https://site.example', RPM_COURT: 'x', SESSION_SECRET: 's'.repeat(32), BANK_HOLDER: 'x',
    BANK_IBAN: 'BE71096123456769', BANK_BIC: 'GKCCBEBB', BANK_NAME: 'x', OC_CLIENT_ID: 'x', OC_CLIENT_SECRET: 'x',
    STORAGE_BUCKET: 'x', STORAGE_REGION: 'pl-waw', STORAGE_ACCESS_KEY: 'x', STORAGE_SECRET_KEY: 'x',
  })).toEqual([401, '{"error":"session"}']);
}, 60_000);
