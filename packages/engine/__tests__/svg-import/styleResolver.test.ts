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

  it('inherits from parent context', () => {
    const s = resolveStyle({}, { fill: 'green', opacity: 0.5 });
    expect(s.fill).toBe('green');
    expect(s.opacity).toBe(0.5);
  });

  it('inherits fill-rule from parent', () => {
    expect(resolveStyle({}, { fillRule: 'evenodd' }).fillRule).toBe('evenodd');
  });
});
