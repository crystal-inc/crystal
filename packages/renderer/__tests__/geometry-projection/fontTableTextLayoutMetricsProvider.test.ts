import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createFontTableTextLayoutMetricsProvider,
  decodeFlatTextDocument,
  type MeasurableFontFace,
} from '../../src/geometry-projection/fontTableMeasure';
import { createTextLayoutMetricsRequest } from '../../src/text-metrics/createTextLayoutMetricsRequest';
import {
  makeFragmentFromParagraphs,
  makeFragmentFromPlainText,
  makeFragmentFromSpec,
} from '../shapes/text/_fixtures';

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

  it('sizes an empty document from the caret style carried by its synthesized run', () => {
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    const request = createTextLayoutMetricsRequest({
      nodeId: 'n2',
      revision: 1,
      text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('') },
      boxWidth: 1000,
      boxHeight: 1000,
      emptyParagraphStyle: {
        fontFamily: 'Inter',
        fontWeight: 400,
        italic: false,
        fontSize: 20,
        lineHeight: { unit: 'px', value: 30 },
      },
      internFont: provider.internFont,
    });

    const metrics = provider.measureText(request);

    expect(metrics.logicalSize).toEqual({ width: 0, height: 30 });
    expect(metrics.firstLine).toEqual({ blockSize: 30, baselineFromTop: 24 });
    expect(metrics.inkBounds).toBeNull();
  });

  it('sizes an empty document with no caret style from the engine defaults', () => {
    // Never a collapsed 0-height box: the synthesized run always carries a
    // style, so the paragraph is the line box that style implies.
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    const request = createTextLayoutMetricsRequest({
      nodeId: 'n3',
      revision: 1,
      text: { ...BASE_TEXT, doc: makeFragmentFromPlainText('') },
      boxWidth: 1000,
      boxHeight: 1000,
      internFont: provider.internFont,
    });

    const metrics = provider.measureText(request);
    expect(metrics.logicalSize.width).toBe(0);
    // Default 16px at the auto multiplier.
    expect(metrics.logicalSize.height).toBeCloseTo(19.2, 5);
    expect(metrics.firstLine?.blockSize).toBeCloseTo(19.2, 5);
    expect(metrics.inkBounds).toBeNull();
  });

  it('gives a blank line between two paragraphs its own full height', () => {
    // The collapse R16 exists to remove: a paragraph reaching the wire with no
    // run at all is sized from an unstyled default rather than from its style.
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    const measure = (lines: string[]) =>
      provider.measureText(
        createTextLayoutMetricsRequest({
          nodeId: 'n5',
          revision: 1,
          text: { ...BASE_TEXT, doc: makeFragmentFromParagraphs(lines) },
          boxWidth: 1000,
          boxHeight: 1000,
          internFont: provider.internFont,
        }),
      );

    const twoLines = measure(['A', 'B']).logicalSize.height;
    const withBlank = measure(['A', '', 'B']).logicalSize.height;
    expect(withBlank).toBeCloseTo((twoLines / 2) * 3, 5);
  });

  it('throws when a request references a font id this provider never interned', () => {
    const provider = createFontTableTextLayoutMetricsProvider(faces());
    // Built with an unrelated interner — fontId 0 is never registered with `provider`. This is
    // exactly the failure mode the fontId-namespace contract on `TextLayoutMetricsProvider` exists
    // to make loud rather than silent: a caller that builds a request with the wrong `internFont`
    // gets an explicit throw here, not a garbled or estimated measurement.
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

describe('decodeFlatTextDocument (test-only export)', () => {
  it('decodes a multi-paragraph, multi-span document — pins the two-pass header/blob accumulation', () => {
    // Deliberately shaped to fail loudly on a wrong `headerCursor` accumulation:
    // - paragraph 0 has TWO spans of DIFFERENT lengths (2 vs 5 chars), so a wrong blob-start
    //   offset slices the wrong bytes for the second span;
    // - paragraph 1 has a DIFFERENT span count (1, not 2) and different text again, so a wrong
    //   per-paragraph header-size accumulation misreads everything after paragraph 0.
    // A single-paragraph, single-span document (every other test in this file) cannot distinguish
    // a correct accumulation from a naive one — both interpretations of the blob origin coincide.
    const text = {
      ...BASE_TEXT,
      doc: makeFragmentFromSpec([
        {
          type: 'paragraph',
          attrs: { paragraphSpacing: 12 },
          runs: [
            { text: 'AB', marks: { fontSize: 10 } },
            { text: 'CDEFG', marks: { fontSize: 22 } },
          ],
        },
        {
          type: 'paragraph',
          attrs: { paragraphSpacing: 8 },
          runs: [{ text: 'second paragraph line', marks: { fontSize: 14 } }],
        },
      ]),
    };
    let nextId = 0;
    const request = createTextLayoutMetricsRequest({
      nodeId: 'multi',
      revision: 1,
      text,
      boxWidth: 1000,
      boxHeight: 1000,
      internFont: () => nextId++,
    });

    const decoded = decodeFlatTextDocument(request.document);

    expect(decoded).toHaveLength(2);

    expect(decoded[0]!.paragraphSpacing).toBe(12);
    expect(decoded[0]!.spans).toHaveLength(2);
    expect(decoded[0]!.spans[0]!.text).toBe('AB');
    expect(decoded[0]!.spans[0]!.fontSize).toBe(10);
    expect(decoded[0]!.spans[1]!.text).toBe('CDEFG');
    expect(decoded[0]!.spans[1]!.fontSize).toBe(22);

    expect(decoded[1]!.paragraphSpacing).toBe(8);
    expect(decoded[1]!.spans).toHaveLength(1);
    expect(decoded[1]!.spans[0]!.text).toBe('second paragraph line');
    expect(decoded[1]!.spans[0]!.fontSize).toBe(14);
  });
});
