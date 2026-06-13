import { describe, it, expect } from 'vitest';
import { buildChromeState } from '../../src/render-core/ChromeStateBuilder';

describe('buildChromeState', () => {
  it('normalizes a marquee drag (start/current corners) into x,y,w,h', () => {
    // current is up-left of start → x,y take the min, w,h the absolute span.
    const state = buildChromeState({
      selection: null,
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
      selection: null,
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

  it('leaves selection/hover/labels/cursors empty when nothing is selected', () => {
    const state = buildChromeState({
      selection: null,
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

  it('forwards precomputed selection records and appends the size badge as a label', () => {
    const selRecord = {
      bbox: { x: 10, y: 20, w: 100, h: 50, rotation: 0 },
      isComponent: false,
      isPrimary: true,
      showHandles: true,
      isDropTarget: false,
      handleMask: 0xff,
    };
    const sizeBadge = {
      x: 10,
      y: 20,
      w: 100,
      h: 50,
      rotation: 0,
      fontSize: 11,
      color: 0xffffffff,
      selected: true,
      hovered: false,
      text: '100 × 50',
    };
    const state = buildChromeState({
      selection: { selection: [selRecord], sizeBadge },
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0x0d99ffff,
      primaryColor: 0x7b61ffff,
    });
    expect(state.selection).toEqual([selRecord]);
    expect(state.labels).toEqual([sizeBadge]);
  });

  it('forwards selection records without a size badge (badge null)', () => {
    const selRecord = {
      bbox: { x: 0, y: 0, w: 400, h: 400, rotation: 0 },
      isComponent: false,
      isPrimary: false,
      showHandles: false,
      isDropTarget: true,
      handleMask: 0,
    };
    const state = buildChromeState({
      selection: { selection: [selRecord], sizeBadge: null },
      marquee: null,
      snapLines: [],
      theme: 'light',
      selectionColor: 0,
      primaryColor: 0,
    });
    expect(state.selection).toEqual([selRecord]);
    expect(state.labels).toEqual([]);
  });
});
