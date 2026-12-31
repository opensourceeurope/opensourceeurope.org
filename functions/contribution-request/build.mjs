import { build } from 'esbuild';
import { zipSync } from 'fflate';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const repo = join(root, '..', '..');
const dist = join(root, 'dist');

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'assets'), { recursive: true });

await build({
  entryPoints: [join(root, 'src', 'scaleway.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  outfile: join(dist, 'handler.js'),
});
writeFileSync(join(dist, 'package.json'), '{"type":"module"}\n');
for (const font of ['Manrope-500.ttf', 'Manrope-700.ttf']) cpSync(join(repo, 'src/assets/fonts', font), join(dist, 'assets', font));
cpSync(join(repo, 'public/brand/ose-logo-white.png'), join(dist, 'assets/ose-logo-white.png'));

// A fixed mtime keeps the zip byte-identical between builds of the same source.
const files = {};
for (const name of readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name).slice(dist.length + 1))
  .sort()) {
  files[name] = [readFileSync(join(dist, name)), { mtime: new Date('2000-01-01T00:00:00Z') }];
}
writeFileSync(join(root, 'contribution-request.zip'), zipSync(files));
