import { describe, it, expect } from 'vitest';
import { buildChromeState } from '../../src/render-core/ChromeStateBuilder';

describe('buildChromeState', () => {
  it('normalizes a marquee drag (start/current corners) into x,y,w,h', () => {
    // current is up-left of start → x,y take the min, w,h the absolute span.
    const state = buildChromeState({
      marquee: { startX: 100, startY: 80, currentX: 40, currentY: 30 },
      snapLines: [],
      theme: 'light',
      selectionColor: 0x0d99ffff,
      primaryColor: 0x7b61ffff,
    });
    expect(state.marquee).toEqual({ x: 40, y: 30, w: 60, h: 50 });
  });

  it('maps engine snap-line axes (x/y) to wire axes (0/1)', () => {
    const state = buildChromeState({
      marquee: null,
      snapLines: [
        { axis: 'x', value: 12.5, sourceId: 'a' },
        { axis: 'y', value: 42, sourceId: 'b' },
      ],
      theme: 'dark',
      selectionColor: 0,
      primaryColor: 0,
    });
    expect(state.snapLines).toEqual([
      { axis: 0, value: 12.5 },
      { axis: 1, value: 42 },
    ]);
    expect(state.theme).toBe('dark');
  });

  it('leaves selection/hover/labels/cursors empty in 7a', () => {
    const state = buildChromeState({
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      primaryColor: 0,
    });
    expect(state.selection).toEqual([]);
    expect(state.hover).toBeNull();
    expect(state.labels).toEqual([]);
    expect(state.cursors).toEqual([]);
    expect(state.marquee).toBeNull();
  });
});
