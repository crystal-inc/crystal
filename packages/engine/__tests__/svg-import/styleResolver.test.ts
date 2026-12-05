import { describe, it, expect } from 'vitest';
import { resolveStyle } from '../../src/svg-import/styleResolver';

describe('resolveStyle', () => {
  it('starts fresh elements with exact paint and font defaults', () => {
    expect(resolveStyle({}, {})).toMatchObject({
      opacity: 1,
      fillOpacity: 1,
      strokeOpacity: 1,
      fillRule: 'nonzero',
      fontFamily: 'Inter',
      fontSize: 16,
      textAnchor: 'start',
    });
  });

  it('inherits paint, opacity and font fields without adding local declarations', () => {
    expect(
      resolveStyle(
        {},
        {
          fill: 'green',
          opacity: 0.5,
          fillRule: 'evenodd',
          currentColor: 'magenta',
          fontFamily: 'Roboto',
          fontSize: 24,
          textAnchor: 'middle',
        },
      ),
    ).toMatchObject({
      fill: 'green',
      opacity: 0.5,
      fillRule: 'evenodd',
      currentColor: 'magenta',
      fontFamily: 'Roboto',
      fontSize: 24,
      textAnchor: 'middle',
    });
  });

  it('resolves inherited, stylesheet, presentation and inline precedence field by field', () => {
    expect(resolveStyle({ color: 'red' }, {}).currentColor).toBe('red');
    expect(resolveStyle({}, {}, { color: 'blue' }).currentColor).toBe('blue');

    const inherited = { stroke: 'gray' };
    const stylesheet = { stroke: 'red', color: 'blue' };
    expect(resolveStyle({}, inherited, stylesheet)).toMatchObject({
      stroke: 'red',
      currentColor: 'blue',
    });
    expect(
      resolveStyle(
        { fill: 'red', stroke: 'blue', 'stroke-width': '2', color: 'red' },
        inherited,
        stylesheet,
      ),
    ).toMatchObject({
      fill: 'red',
      stroke: 'blue',
      strokeWidth: 2,
      currentColor: 'red',
    });
    expect(
      resolveStyle(
        { fill: 'red', style: 'fill: blue; color: green' },
        {},
        stylesheet,
      ),
    ).toMatchObject({ fill: 'blue', currentColor: 'green' });
  });

  it('normalizes known fill-rule keywords and rejects unsupported values', () => {
    const inputs = ['evenodd', 'EVENODD', 'EvenOdd', 'NonZero', 'bogus', ''];
    expect(
      inputs.map((rule) => resolveStyle({ 'fill-rule': rule }, {}).fillRule),
    ).toEqual([
      'evenodd',
      'evenodd',
      'evenodd',
      'nonzero',
      'nonzero',
      'nonzero',
    ]);
  });

  it('normalizes known text anchors and falls back on an invalid value', () => {
    const inputs = ['MIDDLE', 'End', 'START', 'end', 'bogus'];
    expect(
      inputs.map(
        (anchor) => resolveStyle({ 'text-anchor': anchor }, {}).textAnchor,
      ),
    ).toEqual(['middle', 'end', 'start', 'end', 'start']);
  });

  it('canonicalizes an imported font-size before text layout uses it', () => {
    expect(resolveStyle({ 'font-size': '0' }, {}).fontSize).toBe(1);
    expect(resolveStyle({ 'font-size': '200000' }, {}).fontSize).toBe(100_000);
    expect(resolveStyle({ 'font-size': 'not-a-size' }, {}).fontSize).toBe(16);
  });

  it('resolves the named font from attributes and inline styles, with a generic-only fallback', () => {
    expect([
      resolveStyle({ 'font-family': '"Bebas Neue"' }, {}).fontFamily,
      resolveStyle({ style: "font-family: 'Bebas Neue'" }, {}).fontFamily,
      resolveStyle({ 'font-family': '"Bebas Neue", Arial, sans-serif' }, {})
        .fontFamily,
      resolveStyle({ 'font-family': 'sans-serif, "Bebas Neue"' }, {})
        .fontFamily,
      resolveStyle({ 'font-family': 'serif' }, {}).fontFamily,
    ]).toEqual([
      'Bebas Neue',
      'Bebas Neue',
      'Bebas Neue',
      'Bebas Neue',
      'serif',
    ]);
  });
});
