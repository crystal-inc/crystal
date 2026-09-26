import { describe, expect, it } from 'vitest';
import { IDENTITY_AFFINE } from '@repo/engine/geometry';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { createTestNode } from '@repo/engine/testing';
import { createDefaultStroke } from '@repo/paint';
import { perSideValue } from '@repo/shared';
import {
  insertionSegment,
  projectAutoLayoutCanvas,
} from '../../../src/render-core/chrome/autoLayoutCanvasGeometry';
import {
  resolveAutoLayoutInsertionIndex,
  resolveAutoLayoutInsertionSlot,
} from '../../../src/interactions/gestures/NodeDragInteraction/autoLayoutInsertion';

const item = (id: string, x: number, y: number, width = 40, height = 20) => ({
  id,
  x,
  y,
  width,
  height,
});
function fixture(
  layout: Partial<FlexLayout> = {},
  items = [item('a', 10, 10), item('b', 70, 10)],
) {
  return {
    node: createTestNode('frame', {
      transform: { width: 200, height: 120 },
      children: {
        clipContent: false,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          padding: { top: 10, right: 20, bottom: 30, left: 10 },
          distribution: { mode: 'packed', gap: 20 },
          ...layout,
        },
      },
    }),
    worldAffine: IDENTITY_AFFINE,
    items,
  };
}

describe('Auto Layout canvas geometry', () => {
  it('adds participating stroke to asymmetric padding once', () => {
    const input = fixture({
      padding: { top: 10, right: 20, bottom: 30, left: 40 },
      strokesIncludedInLayout: true,
    });
    const stroke = {
      ...createDefaultStroke(),
      position: 'inside' as const,
      weight: perSideValue({ top: 1, right: 2, bottom: 3, left: 4 }),
    };
    input.node.components.strokes = { strokes: [stroke, { ...stroke }] };
    const geometry = projectAutoLayoutCanvas(input);
    expect(geometry?.contentQuad).toEqual([
      { x: 44, y: 11 },
      { x: 178, y: 11 },
      { x: 178, y: 87 },
      { x: 44, y: 87 },
    ]);
    expect(
      geometry?.paddingHandles.find((handle) => handle.side === 'left'),
    ).toMatchObject({ value: 40, position: { x: 24, y: 49 } });
  });

  it('partitions padding areas inside the participating stroke without corner overlap', () => {
    const input = fixture({
      padding: { top: 10, right: 20, bottom: 30, left: 40 },
      strokesIncludedInLayout: true,
    });
    input.node.components.strokes = {
      strokes: [
        {
          ...createDefaultStroke(),
          position: 'inside',
          weight: perSideValue({ top: 1, right: 2, bottom: 3, left: 4 }),
        },
      ],
    };
    expect(projectAutoLayoutCanvas(input)?.paddingBands).toEqual([
      {
        id: 'padding:top',
        side: 'top',
        quad: [
          { x: 4, y: 1 },
          { x: 198, y: 1 },
          { x: 198, y: 11 },
          { x: 4, y: 11 },
        ],
      },
      {
        id: 'padding:right',
        side: 'right',
        quad: [
          { x: 178, y: 11 },
          { x: 198, y: 11 },
          { x: 198, y: 87 },
          { x: 178, y: 87 },
        ],
      },
      {
        id: 'padding:bottom',
        side: 'bottom',
        quad: [
          { x: 4, y: 87 },
          { x: 198, y: 87 },
          { x: 198, y: 117 },
          { x: 4, y: 117 },
        ],
      },
      {
        id: 'padding:left',
        side: 'left',
        quad: [
          { x: 4, y: 11 },
          { x: 44, y: 11 },
          { x: 44, y: 87 },
          { x: 4, y: 87 },
        ],
      },
    ]);
  });

  it('omits empty padding areas and clips overconstrained padding to the frame', () => {
    expect(
      projectAutoLayoutCanvas(
        fixture({
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
        }),
      )?.paddingBands,
    ).toEqual([]);
    expect(
      projectAutoLayoutCanvas(
        fixture({
          padding: { top: 200, right: 20, bottom: 30, left: 10 },
        }),
      )?.paddingBands,
    ).toEqual([
      {
        id: 'padding:top',
        side: 'top',
        quad: [
          { x: 0, y: 0 },
          { x: 200, y: 0 },
          { x: 200, y: 120 },
          { x: 0, y: 120 },
        ],
      },
    ]);
  });

  it('uses resolved horizontal spacing instead of recomputing authored gap', () => {
    const geometry = projectAutoLayoutCanvas(
      fixture({ distribution: { mode: 'between', gap: 7 } }),
    );
    expect(geometry?.gapBands).toEqual([
      {
        id: 'gap:main:0:1',
        axis: 'main',
        row: 0,
        slot: 1,
        quad: [
          { x: 50, y: 10 },
          { x: 70, y: 10 },
          { x: 70, y: 30 },
          { x: 50, y: 30 },
        ],
      },
    ]);
    expect(geometry?.gapHandles[0]).toMatchObject({
      value: 'Auto',
      position: { x: 60, y: 20 },
    });
  });

  it('projects vertical gap and insertion on physical axes', () => {
    const input = fixture({ direction: 'vertical' }, [
      item('a', 10, 10),
      item('b', 10, 50),
    ]);
    expect(projectAutoLayoutCanvas(input)?.gapBands[0]?.quad).toEqual([
      { x: 10, y: 30 },
      { x: 50, y: 30 },
      { x: 50, y: 50 },
      { x: 10, y: 50 },
    ]);
    expect(insertionSegment(input, 1)).toEqual([
      { x: 10, y: 40 },
      { x: 50, y: 40 },
    ]);
  });

  it('shares visual Wrap rows and slot indices with insertion', () => {
    const input = fixture(
      { wrap: true, counterAxis: { mode: 'auto', gap: 30 } },
      [
        item('a', 10, 10),
        item('b', 70, 10),
        item('c', 10, 60),
        item('d', 70, 60),
      ],
    );
    const geometry = projectAutoLayoutCanvas(input);
    expect(
      geometry?.gapHandles.map(({ axis, row, slot, value }) => ({
        axis,
        row,
        slot,
        value,
      })),
    ).toEqual([
      { axis: 'main', row: 0, slot: 1, value: 20 },
      { axis: 'main', row: 1, slot: 3, value: 20 },
      { axis: 'counter', row: 0, slot: 2, value: 30 },
    ]);
    expect(geometry?.gapBands).toHaveLength(3);
    const slot = resolveAutoLayoutInsertionIndex(
      input.items,
      60,
      70,
      'horizontal',
      true,
    );
    expect(slot).toBe(3);
    expect(insertionSegment(input, slot)).toEqual([
      { x: 60, y: 60 },
      { x: 60, y: 80 },
    ]);
    expect(insertionSegment(input, 2)).toEqual([
      { x: 10, y: 60 },
      { x: 10, y: 80 },
    ]);
  });

  it('draws a Wrap row end after that row, not at the next row start', () => {
    const input = fixture(
      { wrap: true, counterAxis: { mode: 'auto', gap: 30 } },
      [
        item('a', 10, 10),
        item('b', 70, 10),
        item('c', 10, 60),
        item('d', 70, 60),
      ],
    );
    const rowEnd = resolveAutoLayoutInsertionSlot(
      input.items,
      150,
      20,
      'horizontal',
      true,
    );
    const nextRowStart = resolveAutoLayoutInsertionSlot(
      input.items,
      15,
      70,
      'horizontal',
      true,
    );
    expect(rowEnd.index).toBe(nextRowStart.index);
    expect(insertionSegment(input, rowEnd)).toEqual([
      { x: 110, y: 10 },
      { x: 110, y: 30 },
    ]);
    expect(insertionSegment(input, nextRowStart)).toEqual([
      { x: 10, y: 60 },
      { x: 10, y: 80 },
    ]);
    expect(projectAutoLayoutCanvas(input)?.lineInsertionSegments).toHaveLength(
      2,
    );
  });

  it.each([0, 1])(
    'retains all four padding handles with %i children',
    (count) => {
      const geometry = projectAutoLayoutCanvas(
        fixture({}, [item('a', 10, 10)].slice(0, count)),
      );
      expect(geometry?.paddingHandles.map((handle) => handle.side)).toEqual([
        'top',
        'right',
        'bottom',
        'left',
      ]);
      expect(geometry?.gapHandles).toEqual([]);
      expect(geometry?.gapBands).toEqual([]);
    },
  );

  it.each([0, -10])(
    'keeps a handle at the signed main-gap seam (%i) without a band',
    (gap) => {
      const input = fixture({ distribution: { mode: 'packed', gap } }, [
        item('a', 10, 10),
        item('b', 50 + gap, 10),
      ]);
      const geometry = projectAutoLayoutCanvas(input);
      expect(geometry?.gapBands).toEqual([]);
      expect(geometry?.gapHandles[0]).toMatchObject({
        value: gap,
        position: { x: 50 + gap / 2, y: 20 },
      });
      expect(insertionSegment(input, 1)).toEqual([
        { x: 50 + gap / 2, y: 10 },
        { x: 50 + gap / 2, y: 30 },
      ]);
    },
  );

  it.each([0, -10])(
    'keeps the counter-gap seam for touching/overlapping Wrap rows (%i)',
    (gap) => {
      const input = fixture(
        { wrap: true, counterAxis: { mode: 'auto', gap } },
        [item('a', 10, 10), item('b', 10, 30 + gap)],
      );
      const geometry = projectAutoLayoutCanvas(input);
      expect(geometry?.gapBands).toEqual([]);
      expect(geometry?.gapHandles[0]).toMatchObject({
        axis: 'counter',
        row: 0,
        slot: 1,
        value: gap,
        position: { x: 30, y: 30 + gap / 2 },
      });
    },
  );

  it('applies the entire affine, including rotation, skew and reflection, to every primitive', () => {
    const input = {
      ...fixture(),
      worldAffine: { a: 0, b: -2, c: -1, d: 1, tx: 300, ty: 400 },
    };
    const geometry = projectAutoLayoutCanvas(input);
    expect(geometry?.contentQuad).toEqual([
      { x: 290, y: 390 },
      { x: 290, y: 50 },
      { x: 210, y: 130 },
      { x: 210, y: 470 },
    ]);
    expect(geometry?.gapHandles[0]?.position).toEqual({ x: 280, y: 300 });
    expect(geometry?.gapBands[0]?.quad).toEqual([
      { x: 290, y: 310 },
      { x: 290, y: 270 },
      { x: 270, y: 290 },
      { x: 270, y: 330 },
    ]);
    expect(geometry?.paddingBands[0]?.quad).toEqual([
      { x: 300, y: 400 },
      { x: 300, y: 0 },
      { x: 290, y: 10 },
      { x: 290, y: 410 },
    ]);
    expect(geometry?.paddingHandles[0]?.position).toEqual({ x: 295, y: 215 });
    expect(insertionSegment(input, 1)).toEqual([
      { x: 290, y: 290 },
      { x: 270, y: 310 },
    ]);
  });

  it('projects an empty insertion slot along the content start edge', () => {
    expect(insertionSegment(fixture({}, []), 0)).toEqual([
      { x: 10, y: 10 },
      { x: 10, y: 90 },
    ]);
  });

  it('places before and after slots at the resolved first and last child edges', () => {
    const input = fixture();
    expect(insertionSegment(input, 0)).toEqual([
      { x: 10, y: 10 },
      { x: 10, y: 30 },
    ]);
    expect(insertionSegment(input, 2)).toEqual([
      { x: 110, y: 10 },
      { x: 110, y: 30 },
    ]);
  });

  it('uses solver row counts when negative counter gap makes rows coincide', () => {
    const input = {
      ...fixture({ wrap: true, counterAxis: { mode: 'auto', gap: -20 } }, [
        item('a', 10, 10),
        item('b', 10, 10),
      ]),
      lineItemCounts: [1, 1],
    };
    expect(projectAutoLayoutCanvas(input)?.gapHandles).toMatchObject([
      {
        axis: 'counter',
        row: 0,
        slot: 1,
        value: -20,
        position: { x: 30, y: 20 },
      },
    ]);
    expect(insertionSegment(input, 1)).toEqual([
      { x: 10, y: 10 },
      { x: 10, y: 30 },
    ]);
  });

  it('does not project ordinary frames', () => {
    const input = { ...fixture(), node: createTestNode('frame') };
    expect(projectAutoLayoutCanvas(input)).toBeNull();
    expect(insertionSegment(input, 0)).toBeNull();
  });
});
