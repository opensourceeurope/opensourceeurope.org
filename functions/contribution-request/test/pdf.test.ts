import fontkit from '@pdf-lib/fontkit';
import { expect, it } from 'vitest';
import { FONT_FEATURES, loadAssets, spacedIban, longDate } from '../src/pdf';

// A substituted glyph has no character behind it, so copied text would lose it.
it('draws every character of a number with its own glyph', async () => {
  const assets = await loadAssets({ fonts: 'src/assets/fonts', logo: 'public/brand/ose-logo-white.png' });
  for (const bytes of [assets.regular, assets.bold]) {
    const font = fontkit.create(bytes);
    for (const text of ['demo-docs OSE-CR-2026-014 1234567', '04CK-WHSQ-DG64-72B1', '(BCE/KBO) 0680.493.996', 'office affiliate']) {
      const drawn = font.layout(text, FONT_FEATURES as never).glyphs.map((g) => g.id);
      expect(drawn).toEqual([...text].map((c) => font.glyphForCodePoint(c.codePointAt(0)!).id));
    }
  }
});

it('formats the IBAN and the date', () => {
  expect(spacedIban('BE71096123456769')).toBe('BE71 0961 2345 6769');
  expect(longDate('2026-12-03')).toBe('3 December 2026');
});
