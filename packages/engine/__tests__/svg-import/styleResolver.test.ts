import { describe, it, expect } from 'vitest';
import { resolveStyle } from '../../src/svg-import/styleResolver';

describe('resolveStyle', () => {
  it('reads presentation attributes', () => {
    const s = resolveStyle({ fill: 'red', stroke: 'blue', 'stroke-width': '2' }, {});
    expect(s.fill).toBe('red');
    expect(s.stroke).toBe('blue');
    expect(s.strokeWidth).toBe(2);
  });

  it('inline style overrides presentation attrs', () => {
    const s = resolveStyle({ fill: 'red', style: 'fill: blue' }, {});
    expect(s.fill).toBe('blue');
  });

  it('opacity, fill-opacity, stroke-opacity default to 1', () => {
    const s = resolveStyle({}, {});
    expect(s.opacity).toBe(1);
    expect(s.fillOpacity).toBe(1);
    expect(s.strokeOpacity).toBe(1);
  });

  it('fill-rule defaults to nonzero', () => {
    expect(resolveStyle({}, {}).fillRule).toBe('nonzero');
    expect(resolveStyle({ 'fill-rule': 'evenodd' }, {}).fillRule).toBe('evenodd');
  });

  it('unknown fill-rule values fall back to nonzero (not propagated as garbage)', () => {
    // Without validation the raw string would be cast straight through into
    // PathComponent.fillRule and break the `'nonzero' | 'evenodd'` union.
    expect(resolveStyle({ 'fill-rule': 'bogus' }, {}).fillRule).toBe('nonzero');
    expect(resolveStyle({ 'fill-rule': '' }, {}).fillRule).toBe('nonzero');
  });

  it('fill-rule keyword matching is case-insensitive (per CSS keyword rules)', () => {
    // CSS keywords are case-insensitive and browsers honour that for SVG
    // presentation attributes — `fill-rule="EVENODD"` renders correctly.
    expect(resolveStyle({ 'fill-rule': 'EVENODD' }, {}).fillRule).toBe('evenodd');
    expect(resolveStyle({ 'fill-rule': 'EvenOdd' }, {}).fillRule).toBe('evenodd');
    expect(resolveStyle({ 'fill-rule': 'NonZero' }, {}).fillRule).toBe('nonzero');
  });

  it('text-anchor keyword matching is case-insensitive', () => {
    expect(resolveStyle({ 'text-anchor': 'MIDDLE' }, {}).textAnchor).toBe('middle');
    expect(resolveStyle({ 'text-anchor': 'End' }, {}).textAnchor).toBe('end');
    expect(resolveStyle({ 'text-anchor': 'START' }, {}).textAnchor).toBe('start');
  });

  it('inherits from parent context', () => {
    const s = resolveStyle({}, { fill: 'green', opacity: 0.5 });
    expect(s.fill).toBe('green');
    expect(s.opacity).toBe(0.5);
  });

  it('inherits fill-rule from parent', () => {
    expect(resolveStyle({}, { fillRule: 'evenodd' }).fillRule).toBe('evenodd');
  });

  it('stylesheet declarations sit between inherited and presentation attrs', () => {
    // class rule says stroke=red; presentation attr says stroke=blue → blue wins.
    const s = resolveStyle(
      { stroke: 'blue' },
      { stroke: 'gray' },
      { stroke: 'red' },
    );
    expect(s.stroke).toBe('blue');

    // No presentation attr → stylesheet wins over inherited.
    const s2 = resolveStyle({}, { stroke: 'gray' }, { stroke: 'red' });
    expect(s2.stroke).toBe('red');
  });

  it('font-family / font-size inherit through the parent chain', () => {
    const s = resolveStyle({}, { fontFamily: 'Roboto', fontSize: 24 });
    expect(s.fontFamily).toBe('Roboto');
    expect(s.fontSize).toBe(24);
  });

  it('font props default to Inter / 16 / start', () => {
    const s = resolveStyle({}, {});
    expect(s.fontFamily).toBe('Inter');
    expect(s.fontSize).toBe(16);
    expect(s.textAnchor).toBe('start');
  });

  it('canonicalizes an imported font-size before text layout uses it', () => {
    expect(resolveStyle({ 'font-size': '0' }, {}).fontSize).toBe(1);
    expect(resolveStyle({ 'font-size': '200000' }, {}).fontSize).toBe(100_000);
    expect(resolveStyle({ 'font-size': 'not-a-size' }, {}).fontSize).toBe(16);
  });

  it('text-anchor inherits and rejects unknown values', () => {
    expect(resolveStyle({}, { textAnchor: 'middle' }).textAnchor).toBe('middle');
    expect(resolveStyle({ 'text-anchor': 'end' }, {}).textAnchor).toBe('end');
    expect(resolveStyle({ 'text-anchor': 'bogus' }, {}).textAnchor).toBe('start');
  });

  it('font-family strips quotes from the primary entry', () => {
    expect(resolveStyle({ 'font-family': '"Bebas Neue"' }, {}).fontFamily).toBe('Bebas Neue');
    expect(resolveStyle({ style: 'font-family: \'Bebas Neue\'' }, {}).fontFamily).toBe('Bebas Neue');
  });

  it('font-family picks the primary real family from a fallback chain', () => {
    expect(resolveStyle({ 'font-family': '"Bebas Neue", Arial, sans-serif' }, {}).fontFamily).toBe('Bebas Neue');
    expect(resolveStyle({ 'font-family': 'sans-serif, "Bebas Neue"' }, {}).fontFamily).toBe('Bebas Neue');
  });

  it('font-family preserves generic when nothing else is declared', () => {
    expect(resolveStyle({ 'font-family': 'serif' }, {}).fontFamily).toBe('serif');
  });

  it('currentColor follows the full cascade (inline > attr > stylesheet > inherited > default)', () => {
    // The presentation attribute path was already supported.
    expect(resolveStyle({ color: 'red' }, {}).currentColor).toBe('red');
    // Stylesheet-set `color` now also feeds currentColor.
    expect(resolveStyle({}, {}, { color: 'blue' }).currentColor).toBe('blue');
    // Inline `style="color: …"` wins over the stylesheet rule.
    expect(resolveStyle({ style: 'color: green' }, {}, { color: 'blue' }).currentColor).toBe('green');
    // Inherited from the parent chain — children seed `inherited.currentColor`.
    expect(resolveStyle({}, { currentColor: 'magenta' }).currentColor).toBe('magenta');
  });
});
