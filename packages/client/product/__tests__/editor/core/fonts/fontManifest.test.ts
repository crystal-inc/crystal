import { describe, expect, it } from 'vitest';
import type { FontManifestEntry } from '@repo/renderer';
import { buildFontManifest } from '@/features/editor/core/fonts/fontManifest';

const fixtureEntry: FontManifestEntry = {
  family: 'Lobster',
  weights: [400],
  hasItalic: false,
  variable: false,
  urlType: 'fontsource-api',
  urlTemplate: 'http://127.0.0.1:4174/v1/fonts/lobster',
  subsetUrlTemplate:
    'http://127.0.0.1:4174/fonts/lobster/{subset}-{weight}-{style}.ttf',
  approxBytes: 102_952,
};

describe('buildFontManifest', () => {
  it('replaces only explicitly overridden families while retaining the catalog', () => {
    const manifest = buildFontManifest(
      [
        { family: 'Roboto', weights: [400], category: 'sans-serif' },
        {
          family: 'Lobster',
          weights: [400],
          category: 'display',
          italicCapable: false,
        },
      ],
      { Lobster: fixtureEntry },
    );

    expect(manifest.entries).toHaveLength(2);
    expect(manifest.entries[0]).toMatchObject({
      family: 'Roboto',
      urlType: 'fontsource-api',
    });
    expect(manifest.entries[1]).toEqual(fixtureEntry);
  });
});
