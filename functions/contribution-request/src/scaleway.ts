import { fileURLToPath } from 'node:url';
import { createHandler } from './handler';
import { loadAssets } from './pdf';

// build.mjs puts the fonts and the logo into assets/ next to the bundle.
const folder = fileURLToPath(new URL('./assets/', import.meta.url));

export const handle = createHandler({ assets: () => loadAssets({ fonts: folder, logo: `${folder}ose-logo-white.png` }) });
