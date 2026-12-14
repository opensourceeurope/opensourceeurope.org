import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import GithubSlugger from 'github-slugger';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// The knowledge index in .opencrane/: which files it reads, and where its citations link.
const SITE = 'https://www.opensourceeurope.org';
const config = parse(readFileSync('.opencrane/config.yaml', 'utf8'));
const chunks: { metadata: { source_url?: string; section_anchor?: string } }[] = JSON.parse(
  readFileSync('.opencrane/chunks.json', 'utf8'),
);

// The source file of a page that a chunk cites.
function pageFile(url: string): string | undefined {
  const path = url.slice(SITE.length).replace(/^\/|\/$/g, '');
  const candidates = path.startsWith('docs')
    ? [`${path}.md`, `${path}.mdx`, `${path}/index.md`, `${path}/index.mdx`]
    : [`src/content/legal/${path}.md`];
  return candidates.find((file) => existsSync(file));
}

// The heading IDs Astro gives a Markdown page: github-slugger over each heading's text.
function headingIds(file: string): Set<string> {
  const slugger = new GithubSlugger();
  const ids = new Set<string>();
  let inFence = false;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const match = !inFence && /^#{1,6}\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const text = match[1]
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[`*]/g, '');
    ids.add(slugger.slug(text));
  }
  return ids;
}

describe('knowledge sources', () => {
  it('indexes only term-conditions.md from the legal pages', () => {
    // The terms-of-hosting source reads the whole folder. A new legal page must be
    // added to its ignore_patterns, or the Ask chat cites it as the Terms of Hosting.
    const source = config.sources['terms-of-hosting'];
    expect(source.docs_path).toBe('src/content/legal');
    const others = readdirSync('src/content/legal').filter((f) => f !== 'term-conditions.md');
    expect(source.ignore_patterns ?? []).toEqual(expect.arrayContaining(others));
  });

  it('rebuilds the index when a source or its settings change', () => {
    const workflow = parse(readFileSync('.github/workflows/refresh.yml', 'utf8'));
    const paths: string[] = workflow.on.push.paths;
    expect(paths).toEqual(expect.arrayContaining(['.opencrane/config.yaml', '.opencrane/extensions.py']));
    for (const source of Object.values(config.sources) as { docs_path: string }[]) {
      expect(paths).toContain(`${source.docs_path}/**`);
    }
  });

  it('links each citation to a heading that exists on its page', () => {
    const broken: string[] = [];
    const ids = new Map<string, Set<string>>();
    for (const { metadata } of chunks) {
      const { source_url: url, section_anchor: anchor } = metadata;
      if (!url || !anchor) continue;
      const file = pageFile(url);
      if (!file) {
        broken.push(`${url} (no source file)`);
        continue;
      }
      if (!ids.has(file)) ids.set(file, headingIds(file));
      if (!ids.get(file)!.has(anchor)) broken.push(`${url}#${anchor}`);
    }
    expect([...new Set(broken)]).toEqual([]);
  });
});
