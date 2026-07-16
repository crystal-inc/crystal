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

  it('keeps a `;` inside url(...) intact instead of splitting on it', () => {
    // A data URL carries its own `;` (`data:image/png;base64,…`). The old
    // `raw.split(';')` mangled it into two broken pieces; css-tree tokenises
    // the `url(...)` as one token so both declarations survive whole.
    expect(
      parseDeclarations('background:url(data:image/png;base64,AAA);fill:red'),
    ).toEqual({ background: 'url(data:image/png;base64,AAA)', fill: 'red' });
  });

  it('ignores declarations without a colon', () => {
    expect(parseDeclarations('fill:red; broken; stroke:blue')).toEqual({ fill: 'red', stroke: 'blue' });
  });

  it('parses a function value with internal colons/commas as one value', () => {
    // Pseudo-functions like rgba() contain commas; css-tree tokenises the
    // whole function as one value. It normalises inter-token whitespace
    // (`rgba(0, 0, 0, 0.5)` → `rgba(0,0,0,0.5)`), which stays a valid CSS
    // colour the downstream resolver accepts.
    expect(parseDeclarations('color: rgba(0, 0, 0, 0.5)')).toEqual({ color: 'rgba(0,0,0,0.5)' });
  });
});
