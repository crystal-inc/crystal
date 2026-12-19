import { describe, expect, it } from 'vitest';
import {
  MAX_FLEX_DIAGNOSTICS,
  MAX_FLEX_ITEMS,
  MAX_FLEX_MAGNITUDE,
  canonicalizeFlexState,
  inferCurrentLayoutFromBounds,
  resolveTransformedFlowReservation,
  resolveFlexLayout,
  type AuthoredFlexState,
} from '../../src/layout';

function adjacentFloat(value: number, direction: -1 | 1): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const bits = view.getBigUint64(0);
  view.setBigUint64(0, bits + BigInt(direction));
  return view.getFloat64(0);
}

function basicState(): AuthoredFlexState {
  return {
    container: {
      mode: 'flex',
      direction: 'horizontal',
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      alignment: { horizontal: 'start', vertical: 'start' },
      distribution: { mode: 'packed', gap: 8 },
      wrap: false,
      counterAxis: { mode: 'auto' },
      stacking: 'last-on-top',
      padding: { top: 4, right: 6, bottom: 4, left: 6 },
      strokesIncludedInLayout: true,
      geometry: { x: 100, y: 200, width: 120, height: 40 },
    },
    items: [
      {
        id: 'first',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 99, y: 99, width: 10, height: 12 },
      },
      {
        id: 'absolute',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'absolute',
        geometry: { x: 70, y: 80, width: 5, height: 5 },
      },
      {
        id: 'second',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 88, y: 88, width: 20, height: 14 },
      },
    ],
    provenance: { surface: 'native', revision: 'crystal-flex-1' },
  };
}

describe('current Flex contract', () => {
  it.each([
    ['horizontal', 0],
    ['horizontal', 30],
    ['horizontal', 90],
    ['vertical', 0],
    ['vertical', 30],
    ['vertical', 90],
  ] as const)(
    'measures %s cross-axis Hug from intrinsic siblings, independently of a %d degree Fill snapshot',
    (direction, rotation) => {
      const horizontal = direction === 'horizontal';
      const authored = basicState();
      authored.container.direction = direction;
      authored.container.sizing = horizontal
        ? { horizontal: 'fixed', vertical: 'hug' }
        : { horizontal: 'hug', vertical: 'fixed' };
      authored.container.padding = { top: 10, right: 10, bottom: 10, left: 10 };
      authored.items = [
        {
          id: 'fill',
          sizing: horizontal
            ? { horizontal: 'fixed', vertical: 'fill' }
            : { horizontal: 'fill', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 120, height: 120, rotation },
        },
        {
          id: 'intrinsic',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 20, height: 20 },
        },
      ];
      const first = resolveFlexLayout(canonicalizeFlexState(authored).state);
      expect(first.diagnostics).toEqual([]);
      expect(horizontal ? first.container.height : first.container.width).toBe(
        40,
      );
      const fill = first.items.get('fill')!;
      expect(horizontal ? fill.height : fill.width).toBe(20);
      expect(horizontal ? fill.width : fill.height).toBe(120);
      const second = resolveFlexLayout(
        canonicalizeFlexState({
          ...authored,
          container: { ...authored.container, geometry: first.container },
          items: authored.items.map((item) => ({
            ...item,
            geometry: first.items.get(item.id)!,
          })),
        }).state,
      );
      expect(second).toEqual(first);
    },
  );

  it.each([
    ['0°', [[0, 60, 140]]],
    ['1°', [[1, 62.09, 140.68]]],
    ['30°', [[30, 114.64, 143.92]]],
    [
      '89° and 90°',
      [
        [89, 140.68, 62.09],
        [90, 140, 60],
      ],
    ],
    ['135°', [[135, 133.14, 133.14]]],
    ['180°', [[180, 60, 140]]],
  ] as const)(
    'reserves the transformed border box once at %s',
    (_angles, projections) => {
      const authored = basicState();
      authored.container.sizing = { horizontal: 'hug', vertical: 'hug' };
      authored.container.padding = {
        top: 10,
        right: 10,
        bottom: 10,
        left: 10,
      };
      authored.container.distribution.gap = 0;
      for (const [rotation, expectedWidth, expectedHeight] of projections) {
        authored.items = [
          {
            id: 'turned',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            participation: 'flow',
            geometry: { x: 0, y: 0, width: 40, height: 120, rotation },
          },
        ];
        const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
        const child = result.items.get('turned')!;
        const reservation = resolveTransformedFlowReservation(child);

        expect(result.container.width).toBeCloseTo(expectedWidth, 2);
        expect(result.container.height).toBeCloseTo(expectedHeight, 2);
        expect(reservation.x).toBeCloseTo(10, 10);
        expect(reservation.y).toBeCloseTo(10, 10);
        expect(reservation.width).toBeCloseTo(expectedWidth - 20, 2);
        expect(reservation.height).toBeCloseTo(expectedHeight - 20, 2);
        expect(child.rotation).toBe(rotation);
      }
    },
  );

  it('keeps mirrors in the border reservation and projects skew before sibling advance', () => {
    expect(
      resolveTransformedFlowReservation({
        x: 0,
        y: 0,
        width: 40,
        height: 120,
        rotation: 0,
        flipHorizontal: true,
      }),
    ).toMatchObject({ x: 0, y: 0, width: 40, height: 120 });

    const authored = basicState();
    authored.container.sizing = { horizontal: 'hug', vertical: 'hug' };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 10;
    authored.items = [
      {
        id: 'skewed',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: {
          x: 0,
          y: 0,
          width: 40,
          height: 120,
          rotation: 0,
          skew: 30,
        },
      },
      {
        id: 'plain',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 40, height: 120 },
      },
    ];

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    const skewedReservation = resolveTransformedFlowReservation(
      result.items.get('skewed')!,
    );

    expect(result.items.get('plain')!.x).toBeCloseTo(
      skewedReservation.x + skewedReservation.width + 10,
      10,
    );
    expect(result.container.width).toBeCloseTo(150, 10);
    expect(skewedReservation.height).toBeCloseTo(
      120 * Math.cos(Math.PI / 6),
      10,
    );
    expect(result.container.height).toBe(120);
  });

  it('uses transformed reservations at the exact wrap threshold', () => {
    const solve = (width: number) => {
      const authored = basicState();
      authored.container.geometry = { x: 0, y: 0, width, height: 10 };
      authored.container.sizing = { horizontal: 'fixed', vertical: 'hug' };
      authored.container.padding = { top: 10, right: 10, bottom: 10, left: 10 };
      authored.container.distribution.gap = 10;
      authored.container.wrap = true;
      authored.items = [
        {
          id: 'turned',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 40, height: 120, rotation: 45 },
        },
        {
          id: 'plain',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 40, height: 120 },
        },
      ];
      return resolveFlexLayout(canonicalizeFlexState(authored).state);
    };

    const exact = solve(183.14);
    const below = solve(183.13);

    expect(exact.stats.lines).toHaveLength(1);
    expect(exact.container.height).toBe(140);
    expect(below.stats.lines).toHaveLength(2);
    expect(below.container.height).toBeCloseTo(263.14, 2);
  });

  it('applies item minimums before projecting the transformed reservation', () => {
    const authored = basicState();
    authored.container.sizing = { horizontal: 'hug', vertical: 'hug' };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 0;
    authored.items = [
      {
        id: 'bounded',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 45 },
        bounds: { horizontal: { min: 150 }, vertical: {} },
      },
    ];

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect(result.items.get('bounded')?.width).toBe(150);
    expect(result.container.width).toBeCloseTo(162.63455967290594, 10);
    expect(result.container.height).toBeCloseTo(162.63455967290594, 10);
  });

  it('allocates Fill after transformed fixed reservations are removed', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 300, height: 200 };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 0;
    authored.items = [
      {
        id: 'turned-fixed',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 100, height: 80, rotation: 45 },
      },
      {
        id: 'fill',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 10, height: 20 },
      },
    ];

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    const turned = resolveTransformedFlowReservation(
      result.items.get('turned-fixed')!,
    );
    const fill = resolveTransformedFlowReservation(result.items.get('fill')!);

    expect(fill.width).toBeCloseTo(300 - turned.width, 10);
    expect(fill.x + fill.width).toBeCloseTo(300, 10);
  });

  it('aligns a current horizontal line from first-line metrics and a synthetic non-text baseline', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 120, height: 1 };
    authored.container.sizing = { horizontal: 'fixed', vertical: 'hug' };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.alignment = {
      horizontal: 'start',
      vertical: 'baseline',
    };
    authored.items = [
      {
        id: 'small-text',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 20, height: 12 },
        baselineOffset: 9,
      },
      {
        id: 'large-text',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 20, height: 24 },
        baselineOffset: 20,
      },
      {
        id: 'rect',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 20, height: 19 },
      },
    ];

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect(result.diagnostics).toEqual([]);
    expect(result.container.height).toBe(24);
    expect(result.items.get('small-text')?.y).toBe(11);
    expect(result.items.get('large-text')?.y).toBe(0);
    expect(result.items.get('rect')?.y).toBeCloseTo(4.8, 10);
  });

  it('uses empty-frame defaults and infers a zero-padding row of tall selected items', () => {
    expect(inferCurrentLayoutFromBounds([])).toMatchObject({
      direction: 'horizontal',
      distribution: { mode: 'packed', gap: 10 },
      padding: { top: 10, right: 10, bottom: 10, left: 10 },
      sizing: { horizontal: 'hug', vertical: 'hug' },
    });
    expect(
      inferCurrentLayoutFromBounds([
        { x: 40, y: 30, width: 20, height: 500 },
        { x: 80, y: 30, width: 20, height: 500 },
      ]),
    ).toMatchObject({
      direction: 'horizontal',
      distribution: { mode: 'between', gap: 20 },
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      sizing: { horizontal: 'fixed', vertical: 'hug' },
    });
  });

  it('uses the single-child defaults regardless of its aspect ratio', () => {
    expect(
      inferCurrentLayoutFromBounds([{ x: 0, y: 0, width: 10, height: 300 }]),
    ).toMatchObject({
      direction: 'horizontal',
      distribution: { mode: 'packed', gap: 10 },
    });
  });

  it('recognizes a column of wide children and retains its exact fractional gap', () => {
    const inferred = inferCurrentLayoutFromBounds([
      { x: 17.25, y: 20, width: 500, height: 20 },
      { x: 7.25, y: 47.375, width: 520, height: 30 },
    ]);
    expect(inferred.direction).toBe('vertical');
    expect(inferred.alignment.horizontal).toBe('center');
    expect(inferred.distribution.gap).toBe(7.375);
  });

  it('infers padding per side from the real insets, clamping each side on its own', () => {
    expect(
      inferCurrentLayoutFromBounds(
        [
          { x: 10, y: 110, width: 100, height: 80 },
          { x: 160, y: 110, width: 100, height: 80 },
          { x: 280, y: 110, width: 110, height: 80 },
        ],
        { x: 0, y: 0, width: 300, height: 300 },
      ),
    ).toMatchObject({
      direction: 'horizontal',
      // The right child overflows: that side clamps to 0 without zeroing
      // the left inset.
      padding: { top: 110, right: 0, bottom: 110, left: 10 },
      distribution: { gap: 35 },
    });
  });

  it('canonicalizes authored state deterministically with bounded diagnostics', () => {
    const authored = basicState();
    authored.container.distribution.gap = Number.POSITIVE_INFINITY;
    authored.container.padding.left = -4;
    authored.container.padding.top = Number.NaN;
    authored.container.layoutStroke = { top: 1, right: 2, bottom: 3, left: -4 };
    authored.container.geometry.width = Number.NaN;
    const invalidItems = [];
    for (let index = 0; index < MAX_FLEX_DIAGNOSTICS + 20; index += 1) {
      invalidItems.push({
        id: `bad-${index}`,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
        participation: 'flow' as const,
        geometry: { x: Number.NaN, y: 0, width: 1, height: 1 },
      });
    }
    authored.items = [...authored.items, ...invalidItems];

    const first = canonicalizeFlexState(authored);
    const second = canonicalizeFlexState(authored);

    expect(second).toEqual(first);
    expect(first.diagnostics).toHaveLength(MAX_FLEX_DIAGNOSTICS);
    expect(first.truncatedDiagnosticCount).toBeGreaterThan(0);
    expect(first.state.container.distribution.gap).toBe(0);
    expect(first.state.container.padding.left).toBe(-4);
    expect(first.state.container.padding.top).toBe(0);
    expect(first.state.container.layoutStroke).toEqual({
      top: 1,
      right: 2,
      bottom: 3,
      left: 0,
    });
    expect(first.state.container.geometry.width).toBe(0);
    expect(first.state.provenance).toEqual({
      surface: 'native',
      revision: 'crystal-flex-1',
    });
  });

  it('solves the horizontal Fixed/Start tracer without delegating item semantics', () => {
    const canonical = canonicalizeFlexState(basicState()).state;

    const result = resolveFlexLayout(canonical);

    expect(result.diagnostics).toEqual([]);
    expect(result.container).toEqual({
      x: 100,
      y: 200,
      width: 120,
      height: 40,
    });
    expect([...result.items]).toEqual([
      ['first', { x: 6, y: 4, width: 10, height: 12 }],
      ['second', { x: 24, y: 4, width: 20, height: 14 }],
    ]);
  });

  it('keeps a row with inferred uneven gaps intact until it is really narrowed, then centers each line', () => {
    const authored = basicState();
    const boxes = [10, 80, 150, 221].map((x) => ({
      x,
      y: 10,
      width: 60,
      height: 40,
    }));
    const geometry = { x: 0, y: 0, width: 291, height: 120 };
    const layout = inferCurrentLayoutFromBounds(boxes, geometry);
    expect(layout.distribution.gap).toBeCloseTo(10.33333333);
    authored.container = {
      ...layout,
      geometry,
      wrap: true,
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
      alignment: { horizontal: 'center', vertical: 'center' },
      counterAxis: { mode: 'auto', gap: 12 },
    };
    authored.items = boxes.map((box, index) => ({
      id: String(index),
      geometry: box,
      participation: 'flow' as const,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
    }));
    const solve = () => [
      ...resolveFlexLayout(
        canonicalizeFlexState(authored).state,
      ).items.values(),
    ];
    expect(solve().map((item) => item.y)).toEqual([40, 40, 40, 40]);
    geometry.width = 290;
    expect(solve().map((item) => item.y)).toEqual([14, 14, 14, 66]);
    expect(solve()[3]?.x).toBe(115);
    geometry.width = 291;
    expect(solve().map((item) => item.y)).toEqual([40, 40, 40, 40]);
  });

  it('forms stable horizontal lines at exact-fit and oversized boundaries', () => {
    const solve = (width: number, itemWidths: readonly number[], gap = 10) => {
      const authored = basicState();
      authored.container.geometry = { x: 0, y: 0, width, height: 400 };
      authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
      authored.container.distribution = { mode: 'packed', gap };
      authored.container.wrap = true;
      authored.items = itemWidths.map((itemWidth, index) => ({
        id: `item-${index}`,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
        participation: 'flow' as const,
        geometry: { x: 0, y: 0, width: itemWidth, height: 20 },
      }));
      return resolveFlexLayout(canonicalizeFlexState(authored).state);
    };

    expect(
      [...solve(260, [150, 100]).items.values()].map(({ y }) => y),
    ).toEqual([0, 0]);
    expect(
      [...solve(259, [150, 100]).items.values()].map(({ y }) => y),
    ).toEqual([0, 30]);
    expect(
      [...solve(0.3, [0.1, 0.2], 0).items.values()].map(({ y }) => y),
    ).toEqual([0, 0]);
    expect(
      [...solve(adjacentFloat(0.3, -1), [0.1, 0.2], 0).items.values()].map(
        ({ y }) => y,
      ),
    ).toEqual([0, 20]);
    expect(
      [...solve(adjacentFloat(0.3, 1), [0.1, 0.2], 0).items.values()].map(
        ({ y }) => y,
      ),
    ).toEqual([0, 0]);
    const oversized = solve(100, [30, 500, 30]);
    expect([...oversized.items.keys()]).toEqual(['item-0', 'item-1', 'item-2']);
    expect([...oversized.items.values()].map(({ y }) => y)).toEqual([
      0, 30, 60,
    ]);
    expect(oversized.stats.lines.map(({ itemCount }) => itemCount)).toEqual([
      1, 1, 1,
    ]);
  });

  it('keeps exact-boundary accumulation linear at the maximum item count', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 0, height: 20 };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution = { mode: 'packed', gap: 0 };
    authored.container.wrap = true;
    authored.items = Array.from({ length: MAX_FLEX_ITEMS }, (_, index) => ({
      id: `zero-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: 0, height: 0 },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect(result.stats.lines).toEqual([
      {
        itemCount: MAX_FLEX_ITEMS,
        flexibleItemCount: 0,
        allocationPasses: 0,
      },
    ]);

    authored.container.geometry.width = 1_000;
    authored.items = authored.items.map((item) => ({
      ...item,
      geometry: { ...item.geometry, width: 0.1 },
    }));
    const decimalResult = resolveFlexLayout(
      canonicalizeFlexState(authored).state,
    );
    expect(decimalResult.stats.lines).toEqual([
      {
        itemCount: MAX_FLEX_ITEMS,
        flexibleItemCount: 0,
        allocationPasses: 0,
      },
    ]);
  });

  it('filters non-flow items before wrapping and cross-aligns within each line', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 260, height: 300 };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.alignment.vertical = 'center';
    authored.container.distribution = { mode: 'packed', gap: 10 };
    authored.container.wrap = true;
    authored.items = [
      {
        id: 'short',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 150, height: 80 },
      },
      {
        id: 'hidden',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'excluded-hidden',
        geometry: { x: 0, y: 0, width: 999, height: 999 },
      },
      {
        id: 'tall',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 100, height: 100 },
      },
      {
        id: 'absolute',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'absolute',
        geometry: { x: 0, y: 0, width: 999, height: 999 },
      },
    ];

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect([...result.items.keys()]).toEqual(['short', 'tall']);
    expect(result.items.get('short')).toMatchObject({ x: 0, y: 110 });
    expect(result.items.get('tall')).toMatchObject({ x: 160, y: 100 });
    expect(result.stats.lines).toHaveLength(1);
  });

  it('rejects wrapped cross Fill instead of applying legacy line stretch', () => {
    const authored = basicState();
    authored.container.wrap = true;
    authored.items[0]!.sizing.vertical = 'fill';

    expect(
      resolveFlexLayout(canonicalizeFlexState(authored).state),
    ).toMatchObject({
      items: new Map(),
      diagnostics: [
        {
          code: 'unsupported-configuration',
          path: 'items.cross-fill-with-wrap',
        },
      ],
    });
  });

  it('resolves Fill independently after wrapped line membership is fixed', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 100, height: 100 };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution = { mode: 'packed', gap: 0 };
    authored.container.wrap = true;
    authored.items = [
      {
        id: 'fixed',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 40, height: 20 },
      },
      {
        id: 'fill',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 30, height: 20 },
      },
      {
        id: 'next',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 90, height: 20 },
      },
    ];

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect(result.items.get('fixed')).toMatchObject({ x: 0, y: 0, width: 40 });
    expect(result.items.get('fill')).toMatchObject({ x: 40, y: 0, width: 60 });
    expect(result.items.get('next')).toMatchObject({ x: 0, y: 20, width: 100 });
    expect(result.stats.lines).toEqual([
      { itemCount: 2, flexibleItemCount: 1, allocationPasses: 1 },
      { itemCount: 1, flexibleItemCount: 1, allocationPasses: 1 },
    ]);
  });

  it.each([
    ['start', 'start', 10, 10, 10, 60],
    ['center', 'start', 50, 10, 10, 60],
    ['end', 'start', 90, 10, 10, 60],
    ['start', 'center', 10, 40, 50, 90],
    ['center', 'center', 50, 40, 50, 90],
    ['end', 'center', 90, 40, 50, 90],
    ['start', 'end', 10, 70, 90, 120],
    ['center', 'end', 50, 70, 90, 120],
    ['end', 'end', 90, 70, 90, 120],
  ] as const)(
    'aligns the short final row and mixed heights at %s / %s',
    (horizontal, vertical, lastX, firstY, secondY, lastY) => {
      const authored = basicState();
      authored.container = {
        ...authored.container,
        geometry: { x: 0, y: 0, width: 160, height: 160 },
        alignment: { horizontal, vertical },
        wrap: true,
        padding: { left: 10, right: 10, top: 10, bottom: 10 },
        distribution: { mode: 'packed', gap: 20 },
        counterAxis: { mode: 'auto', gap: 10 },
      };
      authored.items = [40, 20, 30].map((height, index) => ({
        id: String(index),
        geometry: { x: 0, y: 0, width: 60, height },
        participation: 'flow' as const,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      }));
      const positions = () =>
        [
          ...resolveFlexLayout(
            canonicalizeFlexState(authored).state,
          ).items.values(),
        ].map(({ x, y }) => [x, y]);
      expect(positions()).toEqual([
        [10, firstY],
        [90, secondY],
        [lastX, lastY],
      ]);
      authored.container.counterAxis.mode = 'space-between';
      expect(positions()).toEqual([
        [10, 10],
        [90, 10 + secondY - firstY],
        [lastX, 120],
      ]);
    },
  );

  it('keeps linked and explicit counter gaps distinct and distributes tracks independently', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 200, height: 300 };
    authored.container.padding = { top: 10, right: 10, bottom: 10, left: 10 };
    authored.container.alignment.vertical = 'center';
    authored.container.distribution = { mode: 'packed', gap: 10 };
    authored.container.wrap = true;
    authored.items = [0, 1].map((index) => ({
      id: `row-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: 100, height: 80 },
    }));

    const linked = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect([...linked.items.values()].map(({ y }) => y)).toEqual([65, 155]);

    authored.container.counterAxis = { mode: 'auto', gap: 20 };
    const explicit = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect([...explicit.items.values()].map(({ y }) => y)).toEqual([60, 160]);

    authored.container.counterAxis = { mode: 'space-between', gap: 20 };
    const automatic = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect([...automatic.items.values()].map(({ y }) => y)).toEqual([10, 210]);

    authored.container.geometry.height = 100;
    const overflow = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect([...overflow.items.values()].map(({ y }) => y)).toEqual([-30, 50]);
  });

  it('uses one line when wrapped primary sizing is Hug', () => {
    const authored = basicState();
    authored.container.sizing.horizontal = 'hug';
    authored.container.wrap = true;
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution = { mode: 'packed', gap: 10 };
    authored.items = [60, 60].map((width, index) => ({
      id: `item-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width, height: 20 },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect(result.container.width).toBe(130);
    expect([...result.items.values()].map(({ y }) => y)).toEqual([0, 0]);
    expect(result.stats.lines).toHaveLength(1);
  });

  it('rewrites undersized Fixed geometry to the hard inset minimum even when max is lower', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 50, height: 20 };
    authored.container.padding = { top: 8, right: 40, bottom: 12, left: 40 };
    Object.assign(authored.container, {
      bounds: {
        horizontal: { max: 60 },
        vertical: { max: 10 },
      },
      layoutStroke: { top: 2, right: 10, bottom: 3, left: 10 },
    });

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect(result.diagnostics).toEqual([]);
    expect(result.container).toEqual({
      x: 0,
      y: 0,
      width: 100,
      height: 25,
    });
    expect(result.items.get('first')).toMatchObject({ x: 50, y: 10 });
  });

  it.each([
    ['max shrink', 400, { max: 200 }, 200, 100],
    ['min growth', 100, { min: 300 }, 300, 150],
  ] as const)(
    'allocates Fixed-container Fill after %s resolves the available width',
    (_, authoredWidth, horizontalBounds, expectedWidth, expectedItemWidth) => {
      const authored = basicState();
      authored.container.geometry.width = authoredWidth;
      authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
      authored.container.distribution.gap = 0;
      authored.container.bounds = {
        horizontal: horizontalBounds,
        vertical: {},
      };
      authored.items = ['first', 'second'].map((id) => ({
        id,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 10, height: 10 },
      }));

      const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

      expect(result.container.width).toBe(expectedWidth);
      expect([...result.items.values()].map(({ width }) => width)).toEqual([
        expectedItemWidth,
        expectedItemWidth,
      ]);
    },
  );

  it('uses the canonical bounded hard minimum and suppresses excluded stroke input', () => {
    const authored = basicState();
    authored.container.geometry.width = 1;
    authored.container.padding = {
      top: 0,
      right: MAX_FLEX_MAGNITUDE,
      bottom: 0,
      left: MAX_FLEX_MAGNITUDE,
    };
    authored.container.layoutStroke = {
      top: 0,
      right: MAX_FLEX_MAGNITUDE,
      bottom: 0,
      left: MAX_FLEX_MAGNITUDE,
    };
    authored.container.strokesIncludedInLayout = false;

    const canonical = canonicalizeFlexState(authored).state;
    const result = resolveFlexLayout(canonical);

    expect(canonical.container.layoutStroke).toEqual({
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
    });
    expect(canonical.container.layoutBox.hardMinimum.width).toBe(
      2 * MAX_FLEX_MAGNITUDE,
    );
    expect(result.container.width).toBe(2 * MAX_FLEX_MAGNITUDE);
  });

  it('preserves signed padding while applying a non-negative hard-minimum floor', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 1, height: 1 };
    authored.container.padding = { top: -20, right: 5, bottom: 10, left: -5 };

    const canonical = canonicalizeFlexState(authored);
    const result = resolveFlexLayout(canonical.state);

    expect(canonical.state.container.padding).toEqual({
      top: -20,
      right: 5,
      bottom: 10,
      left: -5,
    });
    expect(result.container.width).toBe(1);
    expect(result.container.height).toBe(1);
    expect(Object.values(result.container).every(Number.isFinite)).toBe(true);
  });

  it('equalizes Fill content areas and freezes clamped items before redistribution', () => {
    const authored = basicState();
    authored.container.geometry.width = 400;
    authored.container.padding = { top: 0, right: 10, bottom: 0, left: 10 };
    authored.container.distribution.gap = 10;
    authored.items = [
      {
        id: 'padded',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 40, height: 10 },
        nonContentInsets: { horizontal: 40, vertical: 0 },
      },
      {
        id: 'capped',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 40, height: 10 },
        bounds: { horizontal: { max: 120 }, vertical: {} },
      },
    ];

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect(result.items.get('padded')?.width).toBe(250);
    expect(result.items.get('capped')?.width).toBe(120);
    expect(result.stats.lines).toEqual([
      { itemCount: 2, flexibleItemCount: 2, allocationPasses: 2 },
    ]);
  });

  it('preserves signed child insets while keeping resolved geometry non-negative', () => {
    const authored = basicState();
    authored.container.geometry.width = 200;
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 0;
    authored.items = [
      {
        id: 'negative-inset',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 10, height: 10 },
        nonContentInsets: { horizontal: -20, vertical: 0 },
      },
      {
        id: 'plain',
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 10, height: 10 },
      },
    ];

    const canonical = canonicalizeFlexState(authored).state;
    const result = resolveFlexLayout(canonical);

    expect(canonical.items[0]?.nonContentInsets.horizontal).toBe(-20);
    expect(result.items.get('negative-inset')?.width).toBe(90);
    expect(result.items.get('plain')?.width).toBe(110);
    expect([...result.items.values()].every(({ width }) => width >= 0)).toBe(
      true,
    );
  });

  it('uses only unavoidable overflow when Fill minima exceed the available line', () => {
    const authored = basicState();
    authored.container.geometry.width = 200;
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 10;
    authored.items = [150, 100].map((min, index) => ({
      id: `minimum-${index}`,
      sizing: { horizontal: 'fill' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: 1, height: 10 },
      bounds: { horizontal: { min }, vertical: {} },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    const geometries = [...result.items.values()];

    expect(geometries.map(({ width }) => width)).toEqual([150, 100]);
    expect(geometries[1]!.x + geometries[1]!.width).toBe(260);
  });

  it('preserves an explicitly authored signed packed gap', () => {
    const authored = basicState();
    authored.container.distribution.gap = -8;

    const canonical = canonicalizeFlexState(authored).state;
    const result = resolveFlexLayout(canonical);

    expect(canonical.container.distribution.gap).toBe(-8);
    expect(result.items.get('second')?.x).toBe(8);
  });

  it.each([
    ['start', [10, 60]],
    ['center', [-15, 35]],
    ['end', [-40, 10]],
  ] as const)(
    'keeps signed overflow for vertical packed %s alignment',
    (alignment, positions) => {
      const authored = basicState();
      authored.container.direction = 'vertical';
      authored.container.geometry = { x: 0, y: 0, width: 100, height: 100 };
      authored.container.padding = { top: 10, right: 0, bottom: 10, left: 0 };
      authored.container.alignment.vertical = alignment;
      authored.container.distribution = { mode: 'packed', gap: 10 };
      authored.items = authored.items
        .filter((item) => item.participation === 'flow')
        .map((item, index) => ({
          ...item,
          geometry: { x: 0, y: 0, width: 20, height: index === 0 ? 40 : 80 },
        }));

      const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

      expect(result.diagnostics).toEqual([]);
      expect([...result.items.values()].map(({ y }) => y)).toEqual(positions);
    },
  );

  it.each([
    ['start', [0, 75]],
    ['center', [-12.5, 62.5]],
    ['end', [-25, 50]],
  ] as const)(
    'preserves explicit negative gap under packed %s',
    (alignment, positions) => {
      const authored = basicState();
      authored.container.geometry = { x: 0, y: 0, width: 150, height: 20 };
      authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
      authored.container.alignment.horizontal = alignment;
      authored.container.distribution = { mode: 'packed', gap: -25 };
      authored.items = [100, 100].map((width, index) => ({
        id: `item-${index}`,
        sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
        participation: 'flow' as const,
        geometry: { x: 0, y: 0, width, height: 10 },
      }));

      const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

      expect([...result.items.values()].map(({ x }) => x)).toEqual(positions);
    },
  );

  it.each([
    ['between', [], []],
    ['between', [10], [0]],
    ['around', [10], [45]],
    ['evenly', [10], [45]],
    ['between', [10, 10, 10], [0, 45, 90]],
    ['around', [10, 10, 10], [70 / 6, 45, 235 / 3]],
    ['evenly', [10, 10, 10], [17.5, 45, 72.5]],
  ] as const)(
    'solves automatic %s for %s flow children',
    (mode, widths, positions) => {
      const authored = basicState();
      authored.container.geometry = { x: 0, y: 0, width: 100, height: 20 };
      authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
      authored.container.distribution = { mode, gap: -25 };
      authored.items = widths.map((width, index) => ({
        id: `item-${index}`,
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width, height: 10 },
      }));

      const canonical = canonicalizeFlexState(authored).state;
      const result = resolveFlexLayout(canonical);

      expect(result.diagnostics).toEqual([]);
      expect([...result.items.values()].map(({ x }) => x)).toEqual(positions);
      expect(canonical.container.distribution).toEqual({ mode, gap: -25 });
    },
  );

  it('uses subpixel automatic spacing without overwriting the authored numeric gap', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 501, height: 20 };
    authored.container.padding = { top: 0, right: 10, bottom: 0, left: 10 };
    authored.container.distribution = { mode: 'evenly', gap: 12 };
    authored.items = [150, 120, 120].map((width, index) => ({
      id: `item-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width, height: 10 },
    }));

    const canonical = canonicalizeFlexState(authored).state;
    const result = resolveFlexLayout(canonical);

    expect([...result.items.values()].map(({ x }) => x)).toEqual([
      32.75, 205.5, 348.25,
    ]);
    expect(canonical.container.distribution).toEqual({
      mode: 'evenly',
      gap: 12,
    });
  });

  it('clamps automatic spacing to zero when fixed items overflow', () => {
    const authored = basicState();
    authored.container.geometry = { x: 0, y: 0, width: 150, height: 20 };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution = { mode: 'around', gap: -25 };
    authored.items = [100, 100].map((width, index) => ({
      id: `item-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width, height: 10 },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect([...result.items.values()].map(({ x }) => x)).toEqual([0, 100]);
  });

  it.each([
    ['start', 10],
    ['center', 30],
    ['end', 50],
  ] as const)(
    'aligns each child independently on the cross-axis at %s',
    (alignment, x) => {
      const authored = basicState();
      authored.container.direction = 'vertical';
      authored.container.geometry = { x: 0, y: 0, width: 120, height: 200 };
      authored.container.padding = { top: 0, right: 10, bottom: 0, left: 10 };
      authored.container.alignment.horizontal = alignment;
      authored.items = [
        {
          id: 'narrow',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 60, height: 20 },
        },
        {
          id: 'wide',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 100, height: 20 },
        },
      ];

      const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

      expect(result.items.get('narrow')?.x).toBe(x);
      expect(result.items.get('wide')?.x).toBe(10);
    },
  );

  it.each([
    ['horizontal', 'vertical', 'height', 60, 40, 'width', 60],
    ['vertical', 'horizontal', 'width', 100, 70, 'height', 50],
  ] as const)(
    'resolves unwrapped %s cross-axis Fill and clamps the fixed primary size',
    (
      direction,
      crossAxis,
      sizeField,
      crossExtent,
      boundedExtent,
      fixedField,
      fixedMax,
    ) => {
      const authored = basicState();
      authored.container.direction = direction;
      authored.container.geometry = { x: 0, y: 0, width: 120, height: 80 };
      authored.container.padding = {
        top: 10,
        right: 10,
        bottom: 10,
        left: 10,
      };
      authored.container.wrap = false;
      authored.items = [
        {
          id: 'unbounded',
          sizing: {
            horizontal: crossAxis === 'horizontal' ? 'fill' : 'fixed',
            vertical: crossAxis === 'vertical' ? 'fill' : 'fixed',
          },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 20, height: 20 },
        },
        {
          id: 'bounded',
          sizing: {
            horizontal: crossAxis === 'horizontal' ? 'fill' : 'fixed',
            vertical: crossAxis === 'vertical' ? 'fill' : 'fixed',
          },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 20, height: 20 },
          bounds: {
            horizontal:
              crossAxis === 'horizontal' ? { max: boundedExtent } : {},
            vertical: crossAxis === 'vertical' ? { max: boundedExtent } : {},
          },
        },
        {
          id: 'fixed-size',
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width: 100, height: 90 },
          bounds: {
            horizontal: fixedField === 'width' ? { max: fixedMax } : {},
            vertical: fixedField === 'height' ? { max: fixedMax } : {},
          },
        },
      ];

      const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

      expect(result.items.get('unbounded')?.[sizeField]).toBe(crossExtent);
      expect(result.items.get('bounded')?.[sizeField]).toBe(boundedExtent);
      expect(result.items.get('fixed-size')?.[fixedField]).toBe(fixedMax);
    },
  );

  it('switches direction without transposing authored physical sizing or padding', () => {
    const authored = basicState();
    authored.container.direction = 'vertical';
    authored.container.sizing = { horizontal: 'hug', vertical: 'fixed' };
    authored.container.padding = { top: 7, right: 11, bottom: 13, left: 17 };

    const canonical = canonicalizeFlexState(authored).state;
    const result = resolveFlexLayout(canonical);

    expect(result.diagnostics).toEqual([]);
    expect(result.container).toEqual({
      x: 100,
      y: 200,
      width: 48,
      height: 40,
    });
    expect([...result.items]).toEqual([
      ['first', { x: 17, y: 7, width: 10, height: 12 }],
      ['second', { x: 17, y: 27, width: 20, height: 14 }],
    ]);
    expect(canonical.container.sizing).toEqual({
      horizontal: 'hug',
      vertical: 'fixed',
    });
    expect(canonical.container.padding).toEqual({
      top: 7,
      right: 11,
      bottom: 13,
      left: 17,
    });
  });

  it.each([
    ['hug', 'fixed', 50, 40],
    ['fixed', 'hug', 120, 22],
    ['hug', 'hug', 50, 22],
  ] as const)(
    'solves horizontal %s/%s sizing independently',
    (horizontal, vertical, width, height) => {
      const authored = basicState();
      authored.container.sizing = { horizontal, vertical };

      const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

      expect(result.diagnostics).toEqual([]);
      expect(result.container).toMatchObject({ width, height });
    },
  );

  it('keeps the last resolved geometry for an empty Hug container and resumes intrinsic sizing when flow content returns', () => {
    const authored = basicState();
    authored.container.sizing = { horizontal: 'hug', vertical: 'hug' };
    authored.container.geometry = { x: 100, y: 200, width: 150, height: 80 };
    authored.items = authored.items.map((item) => ({
      ...item,
      participation: 'excluded-hidden',
    }));

    const empty = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect(empty.container).toEqual({ x: 100, y: 200, width: 150, height: 80 });

    authored.items[0]!.participation = 'flow';
    const resumed = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect(resumed.container).toEqual({
      x: 100,
      y: 200,
      width: 22,
      height: 20,
    });
    expect(resumed.items.get('first')).toEqual({
      x: 6,
      y: 4,
      width: 10,
      height: 12,
    });
  });

  it('re-enters absolute children at their current structural-order placement', () => {
    const authored = basicState();
    authored.items = [
      authored.items[2]!,
      authored.items[1]!,
      authored.items[0]!,
    ];

    const excluded = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect(excluded.items.get('absolute')).toBeUndefined();
    expect(excluded.items.get('second')?.x).toBe(6);
    expect(excluded.items.get('first')?.x).toBe(34);

    authored.items[1]!.participation = 'flow';
    const rejoined = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect([...rejoined.items.keys()]).toEqual(['second', 'absolute', 'first']);
    expect(rejoined.items.get('second')?.x).toBe(6);
    expect(rejoined.items.get('absolute')?.x).toBe(34);
    expect(rejoined.items.get('first')?.x).toBe(47);
  });

  it('fails closed when finite operands overflow cursor arithmetic', () => {
    const canonical = canonicalizeFlexState(basicState()).state;
    const overflowing = {
      ...canonical,
      container: {
        ...canonical.container,
        layoutBox: {
          ...canonical.container.layoutBox,
          contentInsets: {
            ...canonical.container.layoutBox.contentInsets,
            left: Number.MAX_VALUE,
          },
        },
      },
      items: canonical.items.map((item, index) =>
        index === 0
          ? {
              ...item,
              geometry: { ...item.geometry, width: Number.MAX_VALUE },
            }
          : item,
      ),
    };

    const result = resolveFlexLayout(overflowing);

    expect(result.items.size).toBe(0);
    expect(result.diagnostics).toEqual([
      { code: 'numeric-overflow', path: 'items[0].cursor' },
    ]);
    expect(Object.values(result.container).every(Number.isFinite)).toBe(true);
  });
});
