import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

it('uses the fee for bank transfers from the docs in the fee note', () => {
  const page = readFileSync('src/content/pages/contribution-request.yaml', 'utf8').match(/fee_percent: (\d+)/)![1];
  const docs = readFileSync('docs/faq/general-faqs.md', 'utf8').match(/\| Incoming bank transfers\s*\| (\d+)%/)![1];
  expect(page).toBe(docs);
});
