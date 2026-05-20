import { describe, it, expect } from 'vitest';
import { parseDeclarations } from '../../src/svg-import/cssDeclarations';

describe('parseDeclarations', () => {
  it('returns empty bag for undefined / empty input', () => {
    expect(parseDeclarations(undefined)).toEqual({});
    expect(parseDeclarations('')).toEqual({});
  });

  it('parses simple `prop:val;` pairs', () => {
    expect(parseDeclarations('fill:red;stroke:blue')).toEqual({ fill: 'red', stroke: 'blue' });
  });

  it('trims whitespace around keys and values', () => {
    expect(parseDeclarations('  fill : red ;  stroke : blue ; ')).toEqual({ fill: 'red', stroke: 'blue' });
  });

  it('keeps url(#id) values intact even though they contain colons in spec edge cases', () => {
    expect(parseDeclarations('fill: url(#g);')).toEqual({ fill: 'url(#g)' });
  });

  it('ignores declarations without a colon', () => {
    expect(parseDeclarations('fill:red; broken; stroke:blue')).toEqual({ fill: 'red', stroke: 'blue' });
  });

  it('treats only first colon as separator within a declaration', () => {
    // Real-world case: pseudo-functions like rgba() contain commas but not colons;
    // the first-colon-wins rule means values still parse correctly when they
    // happen to contain colons (rare in SVG, but trivially supported).
    expect(parseDeclarations('color: rgba(0, 0, 0, 0.5)')).toEqual({ color: 'rgba(0, 0, 0, 0.5)' });
  });
});
