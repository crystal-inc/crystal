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
    widthSizing: 'fixed',
    heightSizing: 'fixed',
    ...overrides,
  };
}

function child(
  id: string,
  width: number,
  height: number,
  config: Partial<LayoutChildConfig> = {},
  baselineOffset?: number,
): LayoutChildInput {
  return {
    id,
    transform: { x: 0, y: 0, width, height, rotation: 0 },
    layoutChild: {
      sizingAlongPrimary: 'fixed',
      sizingAlongCross: 'fixed',
      isAbsolute: false,
      ...config,
    },
    baselineOffset,
  };
}

const frame = (width: number, height: number): TransformComponent => ({
  x: 0,
  y: 0,
  width,
  height,
  rotation: 0,
});

describe('per-child cross-axis alignSelf', () => {
  it('overrides the parent cross alignment for one child only', () => {
    // Row 100 tall, children 20 tall. Parent aligns to `min` (top).
    const results = computeLayout(frame(200, 100), makeLayout(), [
      child('inherit', 40, 20),
      child('centered', 40, 20, { alignSelf: 'center' }),
      child('bottom', 40, 20, { alignSelf: 'max' }),
    ]);

    expect(results.get('inherit')!.y).toBe(0);
    expect(results.get('centered')!.y).toBe(40);
    expect(results.get('bottom')!.y).toBe(80);
  });

  it('inherits the parent alignment when alignSelf is absent', () => {
    const results = computeLayout(
      frame(200, 100),
      makeLayout({ crossAxisAlign: 'center' }),
      [child('a', 40, 20), child('b', 40, 20, { alignSelf: 'min' })],
    );

    expect(results.get('a')!.y).toBe(40);
    expect(results.get('b')!.y).toBe(0);
  });

  it('applies on the horizontal axis in a vertical stack', () => {
    const results = computeLayout(
      frame(100, 200),
      makeLayout({ mode: 'vertical' }),
      [child('a', 20, 40), child('b', 20, 40, { alignSelf: 'max' })],
    );

    expect(results.get('a')!.x).toBe(0);
    expect(results.get('b')!.x).toBe(80);
  });

  it('is measured from the padded content box, not the frame box', () => {
    const results = computeLayout(
      frame(200, 100),
      makeLayout({ paddingTop: 10, paddingBottom: 30 }),
      [child('a', 40, 20, { alignSelf: 'max' })],
    );

    // Content box is 100 - 10 - 30 = 60 tall, starting at y = 10.
    expect(results.get('a')!.y).toBe(10 + (60 - 20));
  });

  it('lets a child opt out of a baseline row', () => {
    // Parent is baseline-aligned; `pinned` overrides to top and must NOT shift.
    const results = computeLayout(
      frame(300, 100),
      makeLayout({ crossAxisAlign: 'baseline' }),
      [
        child('tall', 40, 40, {}, 30),
        child('short', 40, 20, {}, 10),
        child('pinned', 40, 20, { alignSelf: 'min' }, 5),
      ],
    );

    // Shared baseline sits at max(30, 10) = 30 — `pinned` is excluded from it.
    expect(results.get('tall')!.y).toBe(0);
    expect(results.get('short')!.y).toBe(20);
    expect(results.get('pinned')!.y).toBe(0);
  });

  it('leaves a cross-filling child unmoved, since it has no slack to align in', () => {
    const results = computeLayout(frame(200, 100), makeLayout(), [
      child('stretched', 40, 20, {
        sizingAlongCross: 'fill',
        alignSelf: 'max',
      }),
    ]);

    expect(results.get('stretched')).toMatchObject({ y: 0, height: 100 });
  });

  it('does not change the hug size', () => {
    // alignSelf only positions within existing cross extent; it never grows the frame.
    const children = [
      child('a', 40, 20),
      child('b', 40, 50, { alignSelf: 'center' }),
    ];
    expect(computeHugSize(makeLayout(), children)).toEqual(
      computeHugSize(makeLayout(), [child('a', 40, 20), child('b', 40, 50)]),
    );
  });
});
