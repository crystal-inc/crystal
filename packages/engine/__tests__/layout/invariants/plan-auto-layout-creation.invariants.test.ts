import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import {
  canonicalizeFlexState,
  createAuthoredFlexState,
  planAutoLayoutCreation,
  resolveFlexLayout,
  type FlexAlignment,
  type FlexDirection,
} from '@repo/engine/layout';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import type { Bounds } from '@repo/engine/geometry';

/**
 * Shift+A on a frame must not move anything that a packed Hug flow can keep
 * in place. Every expectation is checked against the REAL solver: the plan is
 * written onto detached nodes and laid out, then compared with the boxes the
 * children had before.
 */

const EXACT = 1e-6;

interface Arrangement {
  direction: FlexDirection;
  alignment: FlexAlignment;
  host: Bounds;
  boxes: Bounds[];
  gaps: number[];
}

/** Children laid along one axis with non-negative gaps, aligned on the other. */
const arrangementArb = (spacing: 'regular' | 'uneven') =>
  fc
    .record({
      direction: fc.constantFrom<FlexDirection>('horizontal', 'vertical'),
      alignment: fc.constantFrom<FlexAlignment>('start', 'center', 'end'),
      sizes: fc.array(
        fc.record({
          main: fc.integer({ min: 1, max: 120 }),
          cross: fc.integer({ min: 1, max: 120 }),
        }),
        { minLength: 1, maxLength: 5 },
      ),
      regularGap: fc.integer({ min: 0, max: 40 }),
      unevenGaps: fc.array(fc.integer({ min: 0, max: 40 }), {
        minLength: 4,
        maxLength: 4,
      }),
      insets: fc.record({
        mainStart: fc.integer({ min: 0, max: 60 }),
        mainEnd: fc.integer({ min: 0, max: 60 }),
        crossStart: fc.integer({ min: 0, max: 60 }),
        crossEnd: fc.integer({ min: 0, max: 60 }),
      }),
    })
    .map(
      ({
        direction,
        alignment,
        sizes,
        regularGap,
        unevenGaps,
        insets,
      }): Arrangement => {
        const gaps = sizes
          .slice(1)
          .map((_, i) => (spacing === 'regular' ? regularGap : unevenGaps[i]!));
        const lane = Math.max(...sizes.map((s) => s.cross));
        const fraction =
          alignment === 'start' ? 0 : alignment === 'center' ? 0.5 : 1;
        let cursor = insets.mainStart;
        const boxes = sizes.map((s, i) => {
          const mainStart = cursor;
          cursor += s.main + (gaps[i] ?? 0);
          const crossStart = insets.crossStart + (lane - s.cross) * fraction;
          return direction === 'horizontal'
            ? { x: mainStart, y: crossStart, width: s.main, height: s.cross }
            : { x: crossStart, y: mainStart, width: s.cross, height: s.main };
        });
        const mainExtent = cursor + insets.mainEnd;
        const crossExtent = insets.crossStart + lane + insets.crossEnd;
        const host =
          direction === 'horizontal'
            ? { x: 0, y: 0, width: mainExtent, height: crossExtent }
            : { x: 0, y: 0, width: crossExtent, height: mainExtent };
        return { direction, alignment, host, boxes, gaps };
      },
    );

function build(host: Bounds, boxes: readonly Bounds[], layerOrder: number[]) {
  const frame = { ...createNode('frame', { transform: host }), id: 'host' };
  const children = layerOrder.map((index) => {
    const node = createNode('rect');
    // Exact geometry: a centred child can sit on a half pixel.
    node.components.transform = {
      ...node.components.transform,
      ...boxes[index]!,
    };
    return { ...node, id: `c${index}`, parentId: 'host' };
  });
  return { frame, children };
}

/** Lay the plan out with the real solver. */
function solve(frame: BaseNode, children: readonly BaseNode[]) {
  const plan = planAutoLayoutCreation(frame, children);
  const byId = new Map(children.map((child) => [child.id, child]));
  const host = {
    ...frame,
    components: {
      ...frame.components,
      children: { ...frame.components.children!, flexLayout: plan.layout },
    },
  };
  const ordered = plan.childOrder.map((id) => byId.get(id)!);
  const authored = createAuthoredFlexState(host, ordered, {
    surface: 'test',
    revision: '1',
  });
  expect(authored).not.toBeNull();
  const resolved = resolveFlexLayout(canonicalizeFlexState(authored!).state);
  expect(resolved.diagnostics).toEqual([]);
  return { plan, resolved };
}

const layerOrderFor = (count: number) =>
  fc.shuffledSubarray(
    Array.from({ length: count }, (_, i) => i),
    { minLength: count, maxLength: count },
  );

const withLayerOrder = (spacing: 'regular' | 'uneven') =>
  arrangementArb(spacing).chain((arrangement) =>
    fc.tuple(fc.constant(arrangement), layerOrderFor(arrangement.boxes.length)),
  );

function expectBox(got: Bounds | undefined, want: Bounds) {
  expect(got).toBeDefined();
  for (const field of ['x', 'y', 'width', 'height'] as const)
    expect(Math.abs(got![field] - want[field])).toBeLessThanOrEqual(EXACT);
}

const mainStart = (b: Bounds, d: FlexDirection) =>
  d === 'horizontal' ? b.x : b.y;

describe('planAutoLayoutCreation: nothing visibly moves', () => {
  it.prop([withLayerOrder('regular')])(
    'regular spacing and a shared cross edge: every child and the frame stay exactly where they are, in any layer order',
    ([arrangement, layerOrder]) => {
      const { frame, children } = build(
        arrangement.host,
        arrangement.boxes,
        layerOrder,
      );
      const { plan, resolved } = solve(frame, children);

      if (arrangement.boxes.length > 1)
        expect(plan.layout.direction).toBe(arrangement.direction);
      expect(plan.layout.sizing).toEqual({
        horizontal: 'hug',
        vertical: 'hug',
      });
      expectBox(resolved.container, arrangement.host);
      arrangement.boxes.forEach((box, index) =>
        expectBox(resolved.items.get(`c${index}`), box),
      );
    },
  );

  it.prop([withLayerOrder('uneven')])(
    'uneven spacing: the frame, the first and the last child stay; the order on screen is kept',
    ([arrangement, layerOrder]) => {
      const { frame, children } = build(
        arrangement.host,
        arrangement.boxes,
        layerOrder,
      );
      const { plan, resolved } = solve(frame, children);
      const d = arrangement.direction;
      if (arrangement.boxes.length > 1) expect(plan.layout.direction).toBe(d);

      expectBox(resolved.container, arrangement.host);
      const last = arrangement.boxes.length - 1;
      expectBox(resolved.items.get('c0'), arrangement.boxes[0]!);
      expectBox(resolved.items.get(`c${last}`), arrangement.boxes[last]!);
      // On-screen order along the flow is the order before.
      const starts = arrangement.boxes.map((_, i) =>
        mainStart(resolved.items.get(`c${i}`)!, d),
      );
      for (let i = 1; i < starts.length; i++)
        expect(starts[i]!).toBeGreaterThanOrEqual(starts[i - 1]!);
      // Each child moves at most by how far the spacings before it drifted
      // from the inferred gap.
      const gap = plan.layout.distribution.gap;
      let drift = 0;
      arrangement.boxes.forEach((box, i) => {
        if (i > 0) drift += arrangement.gaps[i - 1]! - gap;
        expect(
          Math.abs(
            mainStart(resolved.items.get(`c${i}`)!, d) - mainStart(box, d),
          ),
        ).toBeLessThanOrEqual(Math.abs(drift) + EXACT);
      });
    },
  );

  it.prop([
    fc.constantFrom<FlexDirection>('horizontal', 'vertical'),
    fc.array(
      fc.record({
        offset: fc.integer({ min: 0, max: 30 }),
        cross: fc.integer({ min: 40, max: 200 }),
        main: fc.integer({ min: 1, max: 60 }),
        gap: fc.integer({ min: 0, max: 30 }),
      }),
      { minLength: 2, maxLength: 5 },
    ),
  ])(
    'direction follows the arrangement: boxes that never overlap along one axis but do along the other flow along the first',
    (direction, items) => {
      // Every cross extent covers [30, 40], so all boxes overlap across the
      // flow, without sharing any edge or centre in general.
      let cursor = 0;
      const boxes = items.map(({ offset, cross, main, gap }) => {
        const start = cursor;
        cursor += main + gap + 1;
        return direction === 'horizontal'
          ? { x: start, y: offset, width: main, height: cross }
          : { x: offset, y: start, width: cross, height: main };
      });
      const host = { x: 0, y: 0, width: 400, height: 400 };
      const { frame, children } = build(
        host,
        boxes,
        boxes.map((_, i) => i),
      );
      expect(planAutoLayoutCreation(frame, children).layout.direction).toBe(
        direction,
      );
    },
  );

  it.prop([
    fc.record({
      x: fc.integer({ min: -80, max: 300 }),
      y: fc.integer({ min: -80, max: 300 }),
      width: fc.integer({ min: 1, max: 200 }),
      height: fc.integer({ min: 1, max: 200 }),
    }),
    fc.record({
      width: fc.integer({ min: 1, max: 400 }),
      height: fc.integer({ min: 1, max: 400 }),
    }),
  ])(
    'a single child: padding is clamped per side, a child inside never moves and the frame only grows by an overflow',
    (box, size) => {
      const host = { x: 0, y: 0, ...size };
      const { frame, children } = build(host, [box], [0]);
      const { plan, resolved } = solve(frame, children);
      const padding = plan.layout.padding;
      for (const side of ['top', 'right', 'bottom', 'left'] as const)
        expect(padding[side]).toBeGreaterThanOrEqual(0);

      const inside =
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= size.width &&
        box.y + box.height <= size.height;
      if (inside) {
        expectBox(resolved.container, host);
        expectBox(resolved.items.get('c0'), box);
      }
      // The frame never moves, and grows only past an end overflow.
      expect(resolved.container.x).toBe(0);
      expect(resolved.container.y).toBe(0);
      expect(resolved.container.width).toBeCloseTo(
        Math.max(size.width, Math.max(0, box.x) + box.width),
        6,
      );
      expect(resolved.container.height).toBeCloseTo(
        Math.max(size.height, Math.max(0, box.y) + box.height),
        6,
      );
    },
  );
});
