import { describe, it, expect } from 'vitest';
import { resolvePaintValue } from '../../src/svg-import/convertPaint';
import { parseSync } from 'svgson';

describe('resolvePaintValue', () => {
  const emptyDefs = new Map();
  const elementBox = { width: 10, height: 10 };

  it('returns undefined for "none" and empty string', () => {
    expect(
      resolvePaintValue('none', 1, '#000', emptyDefs, elementBox),
    ).toBeUndefined();
    expect(
      resolvePaintValue('', 1, '#000', emptyDefs, elementBox),
    ).toBeUndefined();
  });

  it('parses hex colors as solid paint', () => {
    const paint = resolvePaintValue(
      '#ff0000',
      1,
      '#000',
      emptyDefs,
      elementBox,
    );
    expect(paint).toBeDefined();
    expect(paint!.type).toBe('solid');
    expect((paint as any).color.r).toBeCloseTo(1, 2);
    expect((paint as any).color.g).toBeCloseTo(0, 2);
  });

  it('resolves `currentColor` against the supplied fallback', () => {
    const paint = resolvePaintValue(
      'currentColor',
      1,
      '#00ff00',
      emptyDefs,
      elementBox,
    );
    expect((paint as any).color.g).toBeCloseTo(1, 2);
  });

  it('CSS keyword matching is case-insensitive (per CSS spec)', () => {
    // `fill="NONE"` and `fill="CURRENTCOLOR"` are valid SVG — browsers
    // render them correctly. Reject only on actual non-keyword garbage.
    expect(
      resolvePaintValue('NONE', 1, '#000', emptyDefs, elementBox),
    ).toBeUndefined();
    expect(
      resolvePaintValue('None', 1, '#000', emptyDefs, elementBox),
    ).toBeUndefined();
    const paint = resolvePaintValue(
      'CURRENTCOLOR',
      1,
      '#00ff00',
      emptyDefs,
      elementBox,
    );
    expect((paint as any).color.g).toBeCloseTo(1, 2);
  });

  it('multiplies opacity into solid color alpha', () => {
    const paint = resolvePaintValue('#000', 0.5, '#000', emptyDefs, elementBox);
    expect((paint as any).color.a).toBeCloseTo(0.5, 2);
  });

  it('resolves url(#id) to linear gradient via defs', () => {
    const gradientAst = parseSync(
      `<svg><defs><linearGradient id="g"><stop offset="0" stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient></defs></svg>`,
    );
    const gradNode = gradientAst.children[0]!.children[0]!;
    const defs = new Map([['g', gradNode]]);
    const paint = resolvePaintValue('url(#g)', 1, '#000', defs, elementBox);
    expect(paint).toBeDefined();
    expect(paint!.type).toBe('linear-gradient');
  });

  it('returns undefined for url(#id) when id is not in defs', () => {
    expect(
      resolvePaintValue('url(#missing)', 1, '#000', emptyDefs, elementBox),
    ).toBeUndefined();
  });
});
