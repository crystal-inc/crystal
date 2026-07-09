import { describe, it, expect } from 'vitest';
import {
  computeLayout,
  computeHugSize,
  type LayoutChildInput,
} from '../../src/layout/computeLayout';
import type { LayoutConfig, LayoutChildConfig } from '../../src/layout/types';
import type { TransformComponent } from '../../src/nodes/types';

function makeLayout(overrides: Partial<LayoutConfig> = {}): LayoutConfig {
  return {
    mode: 'horizontal',
    primaryAxisAlign: 'min',
    crossAxisAlign: 'min',
    paddingTop: 0,
    paddingRight: 0,
    paddingBottom: 0,
    paddingLeft: 0,
    gap: 0,
    itemReverseZIndex: false,
    widthSizing: 'hug',
    heightSizing: 'hug',
    ...overrides,
  };
}

function makeChild(
  overrides: Partial<LayoutChildConfig> = {},
): LayoutChildConfig {
  return {
    sizingAlongPrimary: 'fixed',
    sizingAlongCross: 'fixed',
    isAbsolute: false,
    ...overrides,
  };
}

function makeTransform(
  overrides: Partial<TransformComponent> = {},
): TransformComponent {
  return {
    x: 0,
    y: 0,
    width: 50,
    height: 30,
    rotation: 0,
    ...overrides,
  };
}

interface ChildEntry {
  id: string;
  transform: TransformComponent;
  layoutChild: LayoutChildConfig;
}

describe('computeLayout', () => {
  it('positions fixed children horizontally with gap', () => {
    const parentTransform = makeTransform({ width: 400, height: 200 });
    const layout = makeLayout({ mode: 'horizontal', gap: 10 });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 30 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 80, height: 30 }), layoutChild: makeChild() },
      { id: 'c', transform: makeTransform({ width: 40, height: 30 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 50, height: 30 });
    expect(result.get('b')).toEqual({ x: 60, y: 0, width: 80, height: 30 });
    expect(result.get('c')).toEqual({ x: 150, y: 0, width: 40, height: 30 });
  });

  it('positions fixed children vertically with gap', () => {
    const parentTransform = makeTransform({ width: 400, height: 400 });
    const layout = makeLayout({ mode: 'vertical', gap: 5 });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 20 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 50, height: 40 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 50, height: 20 });
    expect(result.get('b')).toEqual({ x: 0, y: 25, width: 50, height: 40 });
  });

  it('applies padding to all sides', () => {
    const parentTransform = makeTransform({ width: 300, height: 200 });
    const layout = makeLayout({
      mode: 'horizontal',
      paddingTop: 10,
      paddingRight: 20,
      paddingBottom: 15,
      paddingLeft: 25,
    });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 30 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // Child starts at paddingLeft, paddingTop
    expect(result.get('a')).toEqual({ x: 25, y: 10, width: 50, height: 30 });
  });

  it('centers children on primary axis', () => {
    const parentTransform = makeTransform({ width: 200, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', primaryAxisAlign: 'center' });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 40, height: 20 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 60, height: 20 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // totalContent = 40 + 60 = 100, available = 200, offset = (200 - 100) / 2 = 50
    expect(result.get('a')).toEqual({ x: 50, y: 0, width: 40, height: 20 });
    expect(result.get('b')).toEqual({ x: 90, y: 0, width: 60, height: 20 });
  });

  it('centers children on cross axis', () => {
    const parentTransform = makeTransform({ width: 300, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', crossAxisAlign: 'center' });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 40, height: 20 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // crossAvailable = 100, childHeight = 20, offset = (100 - 20) / 2 = 40
    expect(result.get('a')).toEqual({ x: 0, y: 40, width: 40, height: 20 });
  });

  it('distributes space-between on primary axis', () => {
    const parentTransform = makeTransform({ width: 200, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', primaryAxisAlign: 'space-between' });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
      { id: 'c', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // totalSizes = 90, remaining = 200 - 90 = 110, spacing = 110 / 2 = 55
    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 30, height: 20 });
    expect(result.get('b')).toEqual({ x: 85, y: 0, width: 30, height: 20 });
    expect(result.get('c')).toEqual({ x: 170, y: 0, width: 30, height: 20 });
  });

  it('distributes space-evenly on primary axis (equal gaps incl. ends)', () => {
    const parentTransform = makeTransform({ width: 210, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', primaryAxisAlign: 'space-evenly' });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
      { id: 'c', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // sizes = 90, free = 210 - 90 = 120, gap = 120 / (3 + 1) = 30, leading pad = 30
    expect(result.get('a')).toEqual({ x: 30, y: 0, width: 30, height: 20 });
    expect(result.get('b')).toEqual({ x: 90, y: 0, width: 30, height: 20 });
    expect(result.get('c')).toEqual({ x: 150, y: 0, width: 30, height: 20 });
    // trailing pad also 30: last child ends at 180, parent inner end = 210
  });

  it('distributes space-around on primary axis (half-pad at the ends)', () => {
    const parentTransform = makeTransform({ width: 210, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', primaryAxisAlign: 'space-around' });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
      { id: 'c', transform: makeTransform({ width: 30, height: 20 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // sizes = 90, free = 120, gap = 120 / 3 = 40, leading pad = gap / 2 = 20
    expect(result.get('a')).toEqual({ x: 20, y: 0, width: 30, height: 20 });
    expect(result.get('b')).toEqual({ x: 90, y: 0, width: 30, height: 20 });
    expect(result.get('c')).toEqual({ x: 160, y: 0, width: 30, height: 20 });
    // trailing pad also 20: last child ends at 190, parent inner end = 210
  });

  it('centers a single child under space-evenly and space-around', () => {
    const parentTransform = makeTransform({ width: 200, height: 100 });
    const child: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 40, height: 20 }), layoutChild: makeChild() },
    ];

    // free = 200 - 40 = 160 → both modes place the lone child centered (x = 80)
    const evenly = computeLayout(parentTransform, makeLayout({ primaryAxisAlign: 'space-evenly' }), child);
    expect(evenly.get('a')).toEqual({ x: 80, y: 0, width: 40, height: 20 });

    const around = computeLayout(parentTransform, makeLayout({ primaryAxisAlign: 'space-around' }), child);
    expect(around.get('a')).toEqual({ x: 80, y: 0, width: 40, height: 20 });
  });

  it('fills children along primary axis', () => {
    const parentTransform = makeTransform({ width: 300, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', gap: 10 });
    const children: ChildEntry[] = [
      {
        id: 'a',
        transform: makeTransform({ width: 50, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fixed' }),
      },
      {
        id: 'b',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill' }),
      },
      {
        id: 'c',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill' }),
      },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // available = 300, totalFixed = 50, totalGap = 2 * 10 = 20
    // remaining = 300 - 50 - 20 = 230, fillSize = 230 / 2 = 115
    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 50, height: 30 });
    expect(result.get('b')).toEqual({ x: 60, y: 0, width: 115, height: 30 });
    expect(result.get('c')).toEqual({ x: 185, y: 0, width: 115, height: 30 });
  });

  it('splits fill space by primaryGrow weight (1:3)', () => {
    const parentTransform = makeTransform({ width: 400, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', gap: 0 });
    const children: ChildEntry[] = [
      {
        id: 'a',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill', primaryGrow: 1 }),
      },
      {
        id: 'b',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill', primaryGrow: 3 }),
      },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // available = 400, no fixed, no gap → remaining = 400, Σgrow = 4
    // a = 400 * 1/4 = 100, b = 400 * 3/4 = 300
    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 100, height: 30 });
    expect(result.get('b')).toEqual({ x: 100, y: 0, width: 300, height: 30 });
  });

  it('defaults primaryGrow to 1 → equal split (regression, no weight set)', () => {
    const parentTransform = makeTransform({ width: 300, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', gap: 0 });
    const children: ChildEntry[] = [
      {
        id: 'a',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill' }),
      },
      {
        id: 'b',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill' }),
      },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // no weights → each defaults to 1 → equal split (150 / 150)
    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 150, height: 30 });
    expect(result.get('b')).toEqual({ x: 150, y: 0, width: 150, height: 30 });
  });

  it('mixes a weighted fill with a fixed child', () => {
    const parentTransform = makeTransform({ width: 300, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', gap: 0 });
    const children: ChildEntry[] = [
      {
        id: 'fixed',
        transform: makeTransform({ width: 60, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fixed' }),
      },
      {
        id: 'a',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill', primaryGrow: 1 }),
      },
      {
        id: 'b',
        transform: makeTransform({ width: 0, height: 30 }),
        layoutChild: makeChild({ sizingAlongPrimary: 'fill', primaryGrow: 2 }),
      },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // remaining = 300 - 60 = 240, Σgrow = 3 → a = 80, b = 160
    expect(result.get('fixed')).toEqual({ x: 0, y: 0, width: 60, height: 30 });
    expect(result.get('a')).toEqual({ x: 60, y: 0, width: 80, height: 30 });
    expect(result.get('b')).toEqual({ x: 140, y: 0, width: 160, height: 30 });
  });

  it('fills children along cross axis', () => {
    const parentTransform = makeTransform({ width: 300, height: 100 });
    const layout = makeLayout({
      mode: 'horizontal',
      paddingTop: 10,
      paddingBottom: 20,
    });
    const children: ChildEntry[] = [
      {
        id: 'a',
        transform: makeTransform({ width: 40, height: 20 }),
        layoutChild: makeChild({ sizingAlongCross: 'fill' }),
      },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // crossAvailable = 100 - 10 - 20 = 70
    expect(result.get('a')).toEqual({ x: 0, y: 10, width: 40, height: 70 });
  });

  it('skips absolute children in flow', () => {
    const parentTransform = makeTransform({ width: 300, height: 100 });
    const layout = makeLayout({ mode: 'horizontal', gap: 10 });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 30 }), layoutChild: makeChild() },
      {
        id: 'abs',
        transform: makeTransform({ x: 200, y: 50, width: 60, height: 40 }),
        layoutChild: makeChild({ isAbsolute: true }),
      },
      { id: 'b', transform: makeTransform({ width: 80, height: 30 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // Absolute child keeps its existing position and size
    expect(result.get('abs')).toEqual({ x: 200, y: 50, width: 60, height: 40 });
    // Flow children ignore absolute — b is positioned after a with gap
    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 50, height: 30 });
    expect(result.get('b')).toEqual({ x: 60, y: 0, width: 80, height: 30 });
  });
});

describe('computeHugSize', () => {
  it('computes hug size for horizontal layout', () => {
    const layout = makeLayout({
      mode: 'horizontal',
      gap: 10,
      paddingTop: 5,
      paddingRight: 15,
      paddingBottom: 5,
      paddingLeft: 10,
    });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 30 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 80, height: 50 }), layoutChild: makeChild() },
    ];

    const result = computeHugSize(layout, children);

    // width = paddingLeft + 50 + gap + 80 + paddingRight = 10 + 50 + 10 + 80 + 15 = 165
    // height = paddingTop + max(30, 50) + paddingBottom = 5 + 50 + 5 = 60
    expect(result).toEqual({ width: 165, height: 60 });
  });

  it('computes hug size for vertical layout', () => {
    const layout = makeLayout({
      mode: 'vertical',
      gap: 8,
      paddingTop: 10,
      paddingRight: 10,
      paddingBottom: 10,
      paddingLeft: 10,
    });
    const children: ChildEntry[] = [
      { id: 'a', transform: makeTransform({ width: 60, height: 25 }), layoutChild: makeChild() },
      { id: 'b', transform: makeTransform({ width: 100, height: 40 }), layoutChild: makeChild() },
      { id: 'c', transform: makeTransform({ width: 80, height: 30 }), layoutChild: makeChild() },
    ];

    const result = computeHugSize(layout, children);

    // width = paddingLeft + max(60, 100, 80) + paddingRight = 10 + 100 + 10 = 120
    // height = paddingTop + 25 + gap + 40 + gap + 30 + paddingBottom = 10 + 25 + 8 + 40 + 8 + 30 + 10 = 131
    expect(result).toEqual({ width: 120, height: 131 });
  });
});

// ---------------------------------------------------------------------------
// L3-baseline — cross-axis baseline alignment (horizontal only)
// ---------------------------------------------------------------------------

describe('computeLayout — baseline cross-align', () => {
  it('aligns children on their text baseline at max(offsets)', () => {
    const parentTransform = makeTransform({ width: 400, height: 100 });
    const layout = makeLayout({
      mode: 'horizontal',
      crossAxisAlign: 'baseline',
      widthSizing: 'fixed',
      heightSizing: 'fixed',
    });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 30 }), layoutChild: makeChild(), baselineOffset: 10 },
      { id: 'b', transform: makeTransform({ width: 60, height: 40 }), layoutChild: makeChild(), baselineOffset: 20 },
      { id: 'c', transform: makeTransform({ width: 40, height: 25 }), layoutChild: makeChild(), baselineOffset: 15 },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // maxBaseline = 20 → crossOffset = 20 - baselineOffset.
    expect(result.get('a')).toEqual({ x: 0, y: 10, width: 50, height: 30 });
    expect(result.get('b')).toEqual({ x: 50, y: 0, width: 60, height: 40 });
    expect(result.get('c')).toEqual({ x: 110, y: 5, width: 40, height: 25 });

    // Every child's baseline (y + baselineOffset) lands on the same line.
    expect(result.get('a')!.y + 10).toBe(20);
    expect(result.get('b')!.y + 20).toBe(20);
    expect(result.get('c')!.y + 15).toBe(20);
  });

  it('bottom-aligns a non-text child (no baselineOffset) to the baseline', () => {
    const parentTransform = makeTransform({ width: 400, height: 100 });
    const layout = makeLayout({
      mode: 'horizontal',
      crossAxisAlign: 'baseline',
      widthSizing: 'fixed',
      heightSizing: 'fixed',
    });
    const children: LayoutChildInput[] = [
      { id: 'text', transform: makeTransform({ width: 50, height: 30 }), layoutChild: makeChild(), baselineOffset: 10 },
      // No baselineOffset → effective baseline = crossSize (bottom-align).
      { id: 'rect', transform: makeTransform({ width: 60, height: 50 }), layoutChild: makeChild() },
    ];

    const result = computeLayout(parentTransform, layout, children);

    // maxBaseline = max(10, 50) = 50. rect hangs from the top, its bottom edge
    // (0 + 50) on the baseline; text's baseline (40 + 10) also on 50.
    expect(result.get('rect')).toEqual({ x: 50, y: 0, width: 60, height: 50 });
    expect(result.get('text')).toEqual({ x: 0, y: 40, width: 50, height: 30 });
    expect(result.get('rect')!.y + 50).toBe(50);
    expect(result.get('text')!.y + 10).toBe(50);
  });

  it('falls back to top-align for baseline in a VERTICAL layout (no baseline meaning)', () => {
    const parentTransform = makeTransform({ width: 200, height: 400 });
    const layout = makeLayout({
      mode: 'vertical',
      crossAxisAlign: 'baseline',
      widthSizing: 'fixed',
      heightSizing: 'fixed',
    });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 40, height: 20 }), layoutChild: makeChild(), baselineOffset: 8 },
    ];
    const result = computeLayout(parentTransform, layout, children);
    // Vertical → baseline degrades to min (cross offset 0).
    expect(result.get('a')).toEqual({ x: 0, y: 0, width: 40, height: 20 });
  });

  it('computeHugSize accounts for baseline (maxBaseline + maxDescent)', () => {
    const layout = makeLayout({
      mode: 'horizontal',
      crossAxisAlign: 'baseline',
      widthSizing: 'hug',
      heightSizing: 'hug',
    });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 30 }), layoutChild: makeChild(), baselineOffset: 25 },
      { id: 'b', transform: makeTransform({ width: 60, height: 40 }), layoutChild: makeChild(), baselineOffset: 10 },
    ];
    const hug = computeHugSize(layout, children);
    // maxBaseline = max(25, 10) = 25; maxDescent = max(30-25, 40-10) = 30.
    // crossExtent (height) = 25 + 30 = 55 (> plain maxCross 40).
    expect(hug.height).toBe(55);
    expect(hug.width).toBe(110);
  });
});

// ---------------------------------------------------------------------------
// L3-minmax — per-child min/max width/height (freeze-redistribute solver)
// ---------------------------------------------------------------------------

describe('computeLayout — per-child min/max sizing', () => {
  it('freeze-redistribute: a maxWidth-capped fill child frees space to its sibling', () => {
    const parentTransform = makeTransform({ width: 300, height: 50 });
    const layout = makeLayout({ mode: 'horizontal', widthSizing: 'fixed', heightSizing: 'fixed' });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 10, height: 30 }), layoutChild: makeChild({ sizingAlongPrimary: 'fill', maxWidth: 100 }) },
      { id: 'b', transform: makeTransform({ width: 10, height: 30 }), layoutChild: makeChild({ sizingAlongPrimary: 'fill' }) },
    ];
    const result = computeLayout(parentTransform, layout, children);
    // Equal split would be 150 each; a caps at 100, freeing 50 → b absorbs to 200.
    expect(result.get('a')!.width).toBe(100);
    expect(result.get('b')!.width).toBe(200);
    expect(result.get('b')!.x).toBe(100);
  });

  it('minWidth floors a fill child on a shrinking row; the sibling shrinks', () => {
    const parentTransform = makeTransform({ width: 100, height: 50 });
    const layout = makeLayout({ mode: 'horizontal', widthSizing: 'fixed', heightSizing: 'fixed' });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 10, height: 30 }), layoutChild: makeChild({ sizingAlongPrimary: 'fill', minWidth: 80 }) },
      { id: 'b', transform: makeTransform({ width: 10, height: 30 }), layoutChild: makeChild({ sizingAlongPrimary: 'fill' }) },
    ];
    const result = computeLayout(parentTransform, layout, children);
    // Equal split 50 each; a floors to 80, leaving 20 for b.
    expect(result.get('a')!.width).toBe(80);
    expect(result.get('b')!.width).toBe(20);
  });

  it('clamps a FIXED child to its max on the primary axis', () => {
    const parentTransform = makeTransform({ width: 300, height: 50 });
    const layout = makeLayout({ mode: 'horizontal', widthSizing: 'fixed', heightSizing: 'fixed' });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 200, height: 30 }), layoutChild: makeChild({ maxWidth: 100 }) },
    ];
    const result = computeLayout(parentTransform, layout, children);
    expect(result.get('a')!.width).toBe(100);
  });

  it('clamps a cross-axis FILL child to its max on the cross axis', () => {
    const parentTransform = makeTransform({ width: 300, height: 200 });
    const layout = makeLayout({ mode: 'horizontal', widthSizing: 'fixed', heightSizing: 'fixed' });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 50, height: 10 }), layoutChild: makeChild({ sizingAlongCross: 'fill', maxHeight: 80 }) },
    ];
    const result = computeLayout(parentTransform, layout, children);
    // crossAvailable = 200, capped to maxHeight 80.
    expect(result.get('a')!.height).toBe(80);
  });

  it('a min-width child widens a hug frame', () => {
    const layout = makeLayout({ mode: 'horizontal', widthSizing: 'hug', heightSizing: 'hug' });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 20, height: 30 }), layoutChild: makeChild({ minWidth: 60 }) },
      { id: 'b', transform: makeTransform({ width: 30, height: 30 }), layoutChild: makeChild() },
    ];
    const hug = computeHugSize(layout, children);
    // primary width = clamp(20, 60, -) + 30 = 60 + 30 = 90.
    expect(hug.width).toBe(90);
  });

  it('three fill children, mixed clamps — freeze-redistribute converges', () => {
    const parentTransform = makeTransform({ width: 300, height: 50 });
    const layout = makeLayout({ mode: 'horizontal', widthSizing: 'fixed', heightSizing: 'fixed' });
    const children: LayoutChildInput[] = [
      { id: 'a', transform: makeTransform({ width: 10, height: 30 }), layoutChild: makeChild({ sizingAlongPrimary: 'fill', maxWidth: 50 }) },
      { id: 'b', transform: makeTransform({ width: 10, height: 30 }), layoutChild: makeChild({ sizingAlongPrimary: 'fill', minWidth: 120 }) },
      { id: 'c', transform: makeTransform({ width: 10, height: 30 }), layoutChild: makeChild({ sizingAlongPrimary: 'fill' }) },
    ];
    const result = computeLayout(parentTransform, layout, children);
    // Equal split 100 each → clamped a=50 (−50), b=120 (+20), c=100 (0).
    // CSS §9.7: total violation = −30 < 0, so freeze only the MAX violator (a);
    // b is a MIN violator and stays flexible. Remaining pool 300 − 50 = 250
    // splits 1:1 between b and c → 125 each. b's floor 120 is satisfied (a min
    // is a floor, not a pin), so b grows past it. c gets its equal share, not
    // the whole surplus.
    expect(result.get('a')!.width).toBe(50);
    expect(result.get('b')!.width).toBe(125);
    expect(result.get('c')!.width).toBe(125);
    const sum = result.get('a')!.width + result.get('b')!.width + result.get('c')!.width;
    expect(sum).toBe(300);
  });
});
