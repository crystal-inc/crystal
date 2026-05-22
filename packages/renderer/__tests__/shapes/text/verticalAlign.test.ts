import { describe, it, expect } from 'vitest';
import { layoutTextDoc } from '../../../src/shapes/text/layout';
import { makeFragmentFromSpec, NO_WRAP_OPTS } from './_fixtures';
import type { LayoutOptions } from '../../../src/shapes/text/types';

function makeOneLine(): ReturnType<typeof makeFragmentFromSpec> {
  return makeFragmentFromSpec([{ type: 'paragraph', runs: [{ text: 'hi' }] }]);
}

describe('layoutTextDoc — verticalAlign (fixed mode)', () => {
  it('top → y=0 with slack at the bottom', () => {
    const fragment = makeOneLine();
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 100,
      verticalAlign: 'top',
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines[0]!.blockStart).toBe(0);
  });

  it('middle → line centered vertically', () => {
    const fragment = makeOneLine();
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 100,
      verticalAlign: 'middle',
    };
    const layout = layoutTextDoc(fragment, opts);
    const lineHeight = layout.lines[0]!.blockSize;
    const expected = (100 - lineHeight) / 2;
    expect(layout.lines[0]!.blockStart).toBeCloseTo(expected, 3);
  });

  it('bottom → line flush with bottom edge', () => {
    const fragment = makeOneLine();
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 100,
      verticalAlign: 'bottom',
    };
    const layout = layoutTextDoc(fragment, opts);
    const lineHeight = layout.lines[0]!.blockSize;
    expect(layout.lines[0]!.blockStart).toBeCloseTo(100 - lineHeight, 3);
  });

  it('ignored in auto-height mode (box hugs content)', () => {
    const fragment = makeOneLine();
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-height',
      boxWidth: 1000,
      boxHeight: 100, // would create slack in fixed, ignored here
      verticalAlign: 'middle',
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines[0]!.blockStart).toBe(0);
  });

  it('ignored in auto-both mode', () => {
    const fragment = makeOneLine();
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'auto-both',
      boxHeight: 100,
      verticalAlign: 'bottom',
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines[0]!.blockStart).toBe(0);
  });

  it('no slack to distribute when content exactly fills boxHeight', () => {
    const fragment = makeOneLine();
    const opts: LayoutOptions = {
      ...NO_WRAP_OPTS,
      autoResize: 'fixed',
      boxWidth: 1000,
      boxHeight: 19.2, // matches one line's default height
      verticalAlign: 'middle',
    };
    const layout = layoutTextDoc(fragment, opts);
    expect(layout.lines[0]!.blockStart).toBeCloseTo(0, 3);
  });
});
