import { describe, it, expect } from 'vitest';
import { convertSolidPaint } from '../../src/svg-import/convertPaint';

describe('convertSolidPaint', () => {
  it('returns undefined for "none"', () => {
    expect(convertSolidPaint('none', 1, '#000')).toBeUndefined();
  });

  it('parses hex colors', () => {
    const fill = convertSolidPaint('#ff0000', 1, '#000');
    expect(fill).toBeDefined();
    expect(fill!.paint.type).toBe('solid');
    expect((fill!.paint as any).color.r).toBeCloseTo(1, 2);
    expect((fill!.paint as any).color.g).toBeCloseTo(0, 2);
  });

  it('resolves currentColor', () => {
    const fill = convertSolidPaint('currentColor', 1, '#00ff00');
    expect(fill).toBeDefined();
    expect((fill!.paint as any).color.g).toBeCloseTo(1, 2);
  });

  it('multiplies fill-opacity into alpha', () => {
    const fill = convertSolidPaint('#000', 0.5, '#000');
    expect((fill!.paint as any).color.a).toBeCloseTo(0.5, 2);
  });

  it('returns undefined for url(#id) — defs lookups handled separately', () => {
    expect(convertSolidPaint('url(#grad)', 1, '#000')).toBeUndefined();
  });
});
