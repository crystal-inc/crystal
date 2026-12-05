import { describe, it, expect, vi } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import {
  getMeasureContext,
  resolveLineHeight,
  resolveLetterSpacing,
} from '../../../src/shapes/text/measure';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

describe('getMeasureContext', () => {
  it('never substitutes an estimate for a missing 2D context', () => {
    // With no canvas, the seam fails rather than fabricating an advance.
    vi.stubGlobal('OffscreenCanvas', undefined);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.resetModules();
    return import('../../../src/shapes/text/measure').then((fresh) => {
      expect(() => fresh.getMeasureContext()).toThrow(
        fresh.MissingTextMeasureContextError,
      );
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });
  });

  it('memoizes the real 2D context it acquires', () => {
    expect(getMeasureContext()).toBe(getMeasureContext());
  });
});

it('renders each authored text case and leaves small-cap characters intact for shaping', () => {
  const cases = [
    ['hello', 'upper', 'HELLO'],
    ['hi', 'upper', 'HI'],
    ['HELLO', 'lower', 'hello'],
    ['hello world', 'title', 'Hello World'],
    ['hello world from crystal', 'title', 'Hello World From Crystal'],
    ['żółć ąęś', 'title', 'Żółć Ąęś'],
    ['γειά σου', 'title', 'Γειά Σου'],
    ['привет мир', 'title', 'Привет Мир'],
    ['hello', 'small-caps', 'hello'],
    ['Hello World', 'small-caps', 'Hello World'],
    ['Hello', 'none', 'Hello'],
  ] as const;
  const fragment = makeFragmentFromSpec(
    cases.map(([text, textCase]) => ({
      type: 'paragraph',
      runs: [{ text, marks: { textCase } }],
    })),
  );
  const { lines } = layoutTextDoc(fragment, NO_WRAP_OPTS);
  expect(
    lines.map((line) => line.runs.map((run) => run.text).join('')),
  ).toEqual(cases.map(([, , text]) => text));
});

it('passes decoration defaults, explicit decoration and hyperlinks through to their own layout runs', () => {
  const link = { type: 'url', value: 'https://example.com' } as const;
  const fragment = makeFragmentFromSpec([
    {
      type: 'paragraph',
      runs: [{ text: 'hi', marks: { textDecoration: 'underline' } }],
    },
    {
      type: 'paragraph',
      runs: [
        {
          text: 'hi',
          marks: {
            textDecoration: 'underline',
            textDecorationStyle: 'dashed',
            textDecorationOffset: 3,
            textDecorationThickness: 2,
            textDecorationColor: '#FF0000',
            textDecorationSkipInk: false,
          },
        },
      ],
    },
    {
      type: 'paragraph',
      runs: [{ text: 'click', marks: { hyperlink: link } }],
    },
  ]);
  const { lines } = layoutTextDoc(fragment, NO_WRAP_OPTS);
  expect(lines).toHaveLength(3);
  const [defaults, explicit, linked] = lines.map((line) => line.runs[0]);
  expect(defaults).toMatchObject({
    textDecoration: 'underline',
    textDecorationStyle: null,
    textDecorationOffset: null,
    textDecorationThickness: null,
    textDecorationColor: null,
    textDecorationSkipInk: null,
  });
  expect(explicit).toMatchObject({
    textDecorationStyle: 'dashed',
    textDecorationOffset: 3,
    textDecorationThickness: 2,
    textDecorationColor: '#FF0000',
    textDecorationSkipInk: false,
  });
  expect(linked!.hyperlink).toEqual({
    type: 'url',
    value: 'https://example.com',
  });
});

describe('mark boundaries', () => {
  it('resolves zero-height and extreme tracking units without dropping their signs', () => {
    expect(resolveLineHeight({ unit: 'px', value: 0 }, 16)).toBe(0);
    expect(resolveLineHeight({ unit: 'px', value: -10 }, 16)).toBe(0);
    expect(resolveLineHeight({ unit: 'percent', value: 0 }, 16)).toBe(0);
    expect(resolveLineHeight({ unit: 'auto' }, 0)).toBe(0);
    expect(resolveLetterSpacing({ unit: 'px', value: 10_000 }, 16)).toBe(
      10_000,
    );
    expect(resolveLetterSpacing({ unit: 'px', value: -500 }, 16)).toBe(-500);
    expect(resolveLetterSpacing({ unit: 'percent', value: 100 }, 0)).toBe(0);
  });

  it('resolves authored line-height and tracking units and measures both sides of zero tracking', () => {
    const cases = [
      {
        marks: {
          fontSize: 16,
          lineHeight: { unit: 'px', value: 50 },
          letterSpacing: { unit: 'px', value: -1 },
        },
        height: 50,
        spacing: -1,
      },
      {
        marks: {
          fontSize: 20,
          lineHeight: { unit: 'auto' },
          letterSpacing: { unit: 'px', value: 3 },
        },
        height: 24,
        spacing: 3,
      },
      {
        marks: {
          fontSize: 16,
          lineHeight: { unit: 'percent', value: 200 },
          letterSpacing: { unit: 'percent', value: 10 },
        },
        height: 32,
        spacing: 1.6,
      },
      {
        marks: {
          fontSize: 20,
          lineHeight: { unit: 'percent', value: 100 },
          letterSpacing: { unit: 'percent', value: 10 },
        },
        height: 20,
        spacing: 2,
      },
      {
        marks: {
          fontSize: 16,
          lineHeight: { unit: 'percent', value: 150 },
          letterSpacing: { unit: 'px', value: 2 },
        },
        height: 24,
        spacing: 2,
      },
      {
        marks: { fontSize: 20, letterSpacing: { unit: 'percent', value: 5 } },
        height: 24,
        spacing: 1,
      },
      { marks: { fontSize: 16 }, height: 19.2, spacing: 0 },
    ];
    const fragment = makeFragmentFromSpec([
      ...cases.map(({ marks }, index) => ({
        type: 'paragraph' as const,
        runs: [{ text: `Line ${index + 1}`, marks }],
      })),
      ...[-2, 0, 100].map((value) => ({
        type: 'paragraph' as const,
        runs: [
          { text: 'hello', marks: { letterSpacing: { unit: 'px', value } } },
        ],
      })),
    ]);
    const { lines } = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(lines).toHaveLength(cases.length + 3);
    expect(lines[0]?.blockSize).toBe(50);
    for (const [index, { height, spacing }] of cases.entries()) {
      const run = lines[index]!.runs[0]!;
      expect(run.blockSize, `line ${index + 1}`).toBeCloseTo(height, 5);
      expect(run.letterSpacing, `line ${index + 1}`).toBeCloseTo(spacing, 5);
    }
    const [negative, normal, positive] = lines.slice(cases.length);
    expect(negative!.inlineSize).toBeLessThan(normal!.inlineSize);
    expect(positive!.inlineSize).toBeGreaterThan(normal!.inlineSize);
  });

  it('uses the narrower measured run to decide if a tracked word fits', () => {
    const tracked = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'abcdefgh',
            marks: { letterSpacing: { unit: 'px', value: -6 } },
          },
        ],
      },
    ]);
    const normal = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'abcdefgh' }] },
    ]);
    const narrowWidth = layoutTextDoc(tracked, NO_WRAP_OPTS).lines[0]!
      .inlineSize;
    const normalWidth = layoutTextDoc(normal, NO_WRAP_OPTS).lines[0]!
      .inlineSize;
    expect(narrowWidth).toBeLessThan(normalWidth);
    const options = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed' as const,
      boxWidth: (narrowWidth + normalWidth) / 2,
    };
    expect(layoutTextDoc(normal, options).lines.length).toBeGreaterThan(1);
    expect(layoutTextDoc(tracked, options).lines).toHaveLength(1);
  });

  it('keeps content on a zero-size run and passes through negative offsets and zero thickness', () => {
    const layout = layoutTextDoc(
      makeFragmentFromSpec([
        { type: 'paragraph', runs: [{ text: 'hi', marks: { fontSize: 0 } }] },
        {
          type: 'paragraph',
          runs: [
            {
              text: 'underlined',
              marks: {
                textDecoration: 'underline',
                textDecorationOffset: -5,
                textDecorationThickness: 0,
              },
            },
          ],
        },
      ]),
      NO_WRAP_OPTS,
    );
    expect(layout.lines).toHaveLength(2);
    expect(layout.lines[0]!.runs.map((run) => run.text).join('')).toBe('hi');
    expect(layout.lines[1]!.runs[0]).toMatchObject({
      textDecorationOffset: -5,
      textDecorationThickness: 0,
      textDecorationColor: null,
    });
  });
});
