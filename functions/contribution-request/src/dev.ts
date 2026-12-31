import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serveHandler } from '@scaleway/serverless-functions';
import { demoState, startFakeOc } from './fake-oc';
import { createHandler } from './handler';
import { loadAssets } from './pdf';
import { folderStore } from './store';

// The dev server talks to a stand-in for Open Collective and stores documents
// in a temporary folder. The IBAN is the example from the IBAN registry.
const oc = await startFakeOc({ ...demoState(), newPersonEachLogin: true });
Object.assign(process.env, {
  OC_URL: oc.url,
  OC_API_URL: `${oc.url}/graphql`,
  OC_CLIENT_ID: 'demo',
  OC_CLIENT_SECRET: 'demo-secret',
  SESSION_SECRET: 'local-development-only-local-development-only',
  BANK_HOLDER: 'Example Holder (local development)',
  BANK_IBAN: 'BE71 0961 2345 6769',
  BANK_BIC: 'GKCCBEBB',
  BANK_NAME: 'Example Bank',
  RPM_COURT: "Bruxelles (tribunal de l'entreprise francophone)",
});
process.env.SITE_URL ??= 'http://localhost:4321';
process.env.ALLOWED_ORIGINS ??= 'http://localhost:4321';

const handler = createHandler({
  store: folderStore(process.env.STORE_DIR ?? mkdtempSync(join(tmpdir(), 'contribution-request-'))),
  assets: () => loadAssets({ fonts: 'src/assets/fonts', logo: 'public/brand/ose-logo-white.png' }),
});
serveHandler(handler as never, Number(process.env.PORT) || 8083);
