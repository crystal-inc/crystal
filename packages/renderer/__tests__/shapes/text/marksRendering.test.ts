import { describe, it, expect, vi } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { applyTextCase, getMeasureContext } from '../../../src/shapes/text/measure';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';

describe('applyTextCase', () => {
  it('upper → uppercase', () => {
    expect(applyTextCase('hello', 'upper')).toBe('HELLO');
  });

  it('lower → lowercase', () => {
    expect(applyTextCase('HELLO', 'lower')).toBe('hello');
  });

  it('title → capitalizes first letter of each word', () => {
    expect(applyTextCase('hello world from crystal', 'title')).toBe(
      'Hello World From Crystal',
    );
  });

  it('title → capitalizes non-ASCII word-initials (Polish / Greek / Cyrillic)', () => {
    expect(applyTextCase('żółć ąęś', 'title')).toBe('Żółć Ąęś');
    expect(applyTextCase('γειά σου', 'title')).toBe('Γειά Σου');
    expect(applyTextCase('привет мир', 'title')).toBe('Привет Мир');
  });

  it('small-caps → unchanged, because small caps are a font feature and not a transform', () => {
    // render-core sets the OpenType `smcp` feature on the run and shapes the
    // ORIGINAL text (`render/text/style.rs`, `render/text/textcase.rs`), so
    // uppercasing here measured a string the painter never draws. The two must
    // transform the same characters or the caret walks a different string from
    // the one on screen.
    expect(applyTextCase('hello', 'small-caps')).toBe('hello');
    expect(applyTextCase('Hello World', 'small-caps')).toBe('Hello World');
  });

  it('none → unchanged', () => {
    expect(applyTextCase('Hello', 'none')).toBe('Hello');
  });
});

describe('getMeasureContext', () => {
  it('never substitutes an estimate for a missing 2D context', () => {
    // The 0.6-em-per-character estimated measure context this used to return
    // is deleted (CRY-165). With no canvas anywhere, the seam FAILS rather
    // than fabricating an advance no font produced.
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

describe('layoutTextDoc — textCase mark applies to glyphs', () => {
  it('upper transforms emitted run text', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'hi', marks: { textCase: 'upper' } }] },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.text).toBe('HI');
  });

  it('title-cases multi-word runs', () => {
    const fragment = makeFragmentFromSpec([
      { type: 'paragraph', runs: [{ text: 'hello world', marks: { textCase: 'title' } }] },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.text).toBe('Hello World');
  });
});

describe('layoutTextDoc — decoration sub-marks pass through to LayoutRun', () => {
  it('null defaults survive on the run for the renderer to fill in', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [{ text: 'hi', marks: { textDecoration: 'underline' } }],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    expect(run.textDecoration).toBe('underline');
    expect(run.textDecorationStyle).toBe(null);
    expect(run.textDecorationOffset).toBe(null);
    expect(run.textDecorationThickness).toBe(null);
    expect(run.textDecorationColor).toBe(null);
    expect(run.textDecorationSkipInk).toBe(null);
  });

  it('explicit sub-mark values flow through to LayoutRun', () => {
    const fragment = makeFragmentFromSpec([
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
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    const run = layout.lines[0]!.runs[0]!;
    expect(run.textDecorationStyle).toBe('dashed');
    expect(run.textDecorationOffset).toBe(3);
    expect(run.textDecorationThickness).toBe(2);
    expect(run.textDecorationColor).toBe('#FF0000');
    expect(run.textDecorationSkipInk).toBe(false);
  });

  it('hyperlink mark flows through to LayoutRun', () => {
    const fragment = makeFragmentFromSpec([
      {
        type: 'paragraph',
        runs: [
          {
            text: 'click',
            marks: { hyperlink: { type: 'url', value: 'https://example.com' } },
          },
        ],
      },
    ]);
    const layout = layoutTextDoc(fragment, NO_WRAP_OPTS);
    expect(layout.lines[0]!.runs[0]!.hyperlink).toEqual({
      type: 'url',
      value: 'https://example.com',
    });
  });
});
