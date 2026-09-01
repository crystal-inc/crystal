import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createFontTableTextLayoutMetricsProvider,
  type MeasurableFontFace,
} from '../../src/geometry-projection/fontTableMeasure';
import { createTextLayoutMetricsRequest } from '../../src/text-metrics/createTextLayoutMetricsRequest';
import { makeFragmentFromPlainText } from '../shapes/text/_fixtures';

// The renderer's vitest environment is jsdom, where `import.meta.url` is an http URL rather than a
// file one, so the font is resolved from the package root (vitest's cwd) instead — same fixture
// path `fontTableMeasure.test.ts` uses.
const interBytes = new Uint8Array(
  readFileSync(resolve(process.cwd(), '../render-core/src/text/text_fonts/Inter-Regular.ttf')),
);

function faces(): readonly MeasurableFontFace[] {
  return [
    { cacheKey: 'inter-regular', family: 'Inter', weight: 400, italic: false, bytes: interBytes },
  ];
}

const BASE_TEXT = {
  autoResize: 'auto-both' as const,
  verticalAlign: 'top' as const,
  textTruncation: 'none' as const,
  maxLines: null,
};

describe('createFontTableTextLayoutMetricsProvider', () => {
  it('measures real shaped advances for non-empty text and echoes the revision', () => {
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    const request = createTextLayoutMetricsRequest({
      nodeId: 'n1',
      revision: 9,
      text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('Hello') },
      boxWidth: 1000,
      boxHeight: 1000,
      internFont: provider.internFont,
    });

    const metrics = provider.measureText(request);

    expect(metrics.revision).toBe(9);
    expect(metrics.logicalSize.width).toBeGreaterThan(0);
    expect(metrics.logicalSize.height).toBeGreaterThan(0);
    expect(metrics.firstLine).not.toBeNull();
    expect(metrics.firstLine?.blockSize).toBeGreaterThan(0);
    expect(metrics.inkBounds).toBeNull();
  });

  it('a longer string shapes to a wider advance than a shorter one', () => {
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    const short = provider.measureText(
      createTextLayoutMetricsRequest({
        nodeId: 'n1',
        revision: 1,
        text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('A') },
        boxWidth: 1000,
        boxHeight: 1000,
        internFont: provider.internFont,
      }),
    );
    const long = provider.measureText(
      createTextLayoutMetricsRequest({
        nodeId: 'n1',
        revision: 2,
        text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('AAAAAAAAAA') },
        boxWidth: 1000,
        boxHeight: 1000,
        internFont: provider.internFont,
      }),
    );

    expect(long.logicalSize.width).toBeGreaterThan(short.logicalSize.width);
  });

  it('uses the empty-document style for an empty document', () => {
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    const request = createTextLayoutMetricsRequest({
      nodeId: 'n2',
      revision: 1,
      text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('') },
      boxWidth: 1000,
      boxHeight: 1000,
      emptyDocumentStyle: { fontSize: 20, lineHeight: { unit: 'px', value: 30 } },
      internFont: provider.internFont,
    });

    const metrics = provider.measureText(request);

    expect(metrics.logicalSize).toEqual({ width: 0, height: 30 });
    expect(metrics.firstLine).toEqual({ blockSize: 30, baselineFromTop: 24 });
    expect(metrics.inkBounds).toBeNull();
  });

  it('returns a fully empty result for an empty document with no empty-document style', () => {
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    const request = createTextLayoutMetricsRequest({
      nodeId: 'n3',
      revision: 1,
      text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('') },
      boxWidth: 1000,
      boxHeight: 1000,
      internFont: provider.internFont,
    });

    expect(provider.measureText(request)).toEqual({
      revision: 1,
      logicalSize: { width: 0, height: 0 },
      firstLine: null,
      inkBounds: null,
    });
  });

  it('throws when a request references a font id this provider never interned', () => {
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    // Built with an unrelated interner — fontId 0 is never registered with `provider`.
    const request = createTextLayoutMetricsRequest({
      nodeId: 'n4',
      revision: 1,
      text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('Hello') },
      boxWidth: 1000,
      boxHeight: 1000,
      internFont: () => 0,
    });

    expect(() => provider.measureText(request)).toThrow(/never interned/);
  });
});
