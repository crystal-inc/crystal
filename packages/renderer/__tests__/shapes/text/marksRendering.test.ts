import { describe, it, expect } from 'vitest';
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

  it('small-caps → uppercase fallback (v1)', () => {
    expect(applyTextCase('hello', 'small-caps')).toBe('HELLO');
  });

  it('none → unchanged', () => {
    expect(applyTextCase('Hello', 'none')).toBe('Hello');
  });
});

describe('getMeasureContext', () => {
  it('does not memoize the estimator fallback (a one-off null retries a real context)', () => {
    // The node test env has no canvas, so getMeasureContext returns the
    // estimator. It must NOT be cached — otherwise a transient null 2D context
    // would pin the whole session to estimated metrics — so each call yields a
    // fresh instance rather than a memoized one.
    expect(getMeasureContext()).not.toBe(getMeasureContext());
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
