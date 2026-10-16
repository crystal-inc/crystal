import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import {
  canonicalizeFlexState,
  resolveTransformedFlowReservation,
  resolveFlexLayout,
  type AuthoredFlexState,
} from '../../../src/layout';
import {
  boundsFromPoints,
  mapAffinePoint,
  transformAffine,
} from '../../../src/geometry';

const finiteNumber = fc.double({ noNaN: true, noDefaultInfinity: true });
const boundaryNumber = fc.oneof(
  finiteNumber,
  fc.constantFrom(
    Number.MAX_VALUE,
    -Number.MAX_VALUE,
    1e308,
    -1e308,
    Number.MIN_VALUE,
    -Number.MIN_VALUE,
  ),
);
const nonNegativeSubpixel = (maxHundredths: number) =>
  fc.oneof(
    fc.constantFrom(
      0,
      Number.MIN_VALUE,
      1 - Number.EPSILON / 2,
      1,
      1 + Number.EPSILON,
    ),
    fc.integer({ min: 0, max: maxHundredths }).map((value) => value / 100),
  );

const itemArbitrary = fc.record({
  id: fc.uuid(),
  width: finiteNumber,
  height: finiteNumber,
});

it.prop([
  fc.double({ min: -10_000, max: 10_000, noNaN: true }),
  fc.double({ min: -10_000, max: 10_000, noNaN: true }),
  fc.double({ min: 0, max: 10_000, noNaN: true }),
  fc.double({ min: 0, max: 10_000, noNaN: true }),
  fc.double({ min: -720, max: 720, noNaN: true }),
  fc.double({ min: -89, max: 89, noNaN: true }),
  fc.boolean(),
])(
  '[AL-PROPERTY-012] transformed flow reservation encloses every border-box corner',
  (x, y, width, height, rotation, skew, flipHorizontal) => {
    const geometry = { x, y, width, height, rotation, skew, flipHorizontal };
    const reservation = resolveTransformedFlowReservation(geometry);
    const matrix = transformAffine(geometry);
    const corners = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ].map((point) => mapAffinePoint(matrix, point));

    if (rotation % 180 !== 0 || skew !== 0) {
      const expected = boundsFromPoints(corners);
      expect(reservation).toEqual({
        x: Object.is(expected.x, -0) ? 0 : expected.x,
        y: Object.is(expected.y, -0) ? 0 : expected.y,
        width: Object.is(expected.width, -0) ? 0 : expected.width,
        height: Object.is(expected.height, -0) ? 0 : expected.height,
      });
    }

    for (const corner of corners) {
      expect(corner.x).toBeGreaterThanOrEqual(reservation.x - 1e-9);
      expect(corner.x).toBeLessThanOrEqual(
        reservation.x + reservation.width + 1e-9,
      );
      expect(corner.y).toBeGreaterThanOrEqual(reservation.y - 1e-9);
      expect(corner.y).toBeLessThanOrEqual(
        reservation.y + reservation.height + 1e-9,
      );
    }
  },
);

it('[AL-PROPERTY-001] current Flex canonicalization is idempotent and output is finite', () => {
  fc.assert(
    fc.property(
      fc.array(itemArbitrary, { maxLength: 32 }),
      finiteNumber,
      finiteNumber,
      finiteNumber,
      (items, gap, left, top) => {
        const authored: AuthoredFlexState = {
          container: {
            mode: 'flex',
            direction: 'horizontal',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            alignment: { horizontal: 'start', vertical: 'start' },
            distribution: { mode: 'packed', gap },
            wrap: false,
            counterAxis: { mode: 'auto' },
            stacking: 'last-on-top',
            padding: { top, right: 0, bottom: 0, left },
            strokesIncludedInLayout: true,
            geometry: { x: 0, y: 0, width: 500, height: 300 },
          },
          items: items.map((item) => ({
            id: item.id,
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            participation: 'flow',
            geometry: { x: 0, y: 0, width: item.width, height: item.height },
          })),
          provenance: { surface: 'native', revision: 'property-test' },
        };
        const canonical = canonicalizeFlexState(authored).state;
        const recanonical = canonicalizeFlexState(canonical);
        const first = resolveFlexLayout(canonical);
        const reapplied = {
          ...canonical,
          items: canonical.items.map((item) => ({
            ...item,
            geometry: first.items.get(item.id) ?? item.geometry,
          })),
        };
        const second = resolveFlexLayout(reapplied);

        expect(recanonical).toEqual({
          state: canonical,
          diagnostics: [],
          truncatedDiagnosticCount: 0,
        });
        expect(second).toEqual(first);
        for (const value of [
          ...Object.values(first.container),
          ...[...first.items.values()].flatMap(Object.values),
        ]) {
          expect(Number.isFinite(value)).toBe(true);
          expect(Object.is(value, -0)).toBe(false);
        }
      },
    ),
    { numRuns: 100 },
  );
});

it('[AL-PROPERTY-003] direct finite boundary operands never produce non-finite geometry', () => {
  fc.assert(
    fc.property(
      boundaryNumber,
      boundaryNumber,
      boundaryNumber,
      (left, width, gap) => {
        const authored: AuthoredFlexState = {
          container: {
            mode: 'flex',
            direction: 'horizontal',
            sizing: { horizontal: 'fixed', vertical: 'fixed' },
            alignment: { horizontal: 'start', vertical: 'start' },
            distribution: { mode: 'packed', gap: 0 },
            wrap: false,
            counterAxis: { mode: 'auto' },
            stacking: 'last-on-top',
            padding: { top: 0, right: 0, bottom: 0, left: 0 },
            strokesIncludedInLayout: true,
            geometry: { x: 0, y: 0, width: 500, height: 300 },
          },
          items: [
            {
              id: 'boundary',
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              participation: 'flow',
              geometry: { x: 0, y: 0, width: 1, height: 1 },
            },
          ],
          provenance: { surface: 'native', revision: 'boundary-property-test' },
        };
        const canonical = canonicalizeFlexState(authored).state;
        const directFiniteState = {
          ...canonical,
          container: {
            ...canonical.container,
            distribution: { ...canonical.container.distribution, gap },
            padding: { ...canonical.container.padding, left },
          },
          items: canonical.items.map((item) => ({
            ...item,
            geometry: { ...item.geometry, width: Math.abs(width) },
          })),
        };

        const result = resolveFlexLayout(directFiniteState);

        expect(Object.values(result.container).every(Number.isFinite)).toBe(
          true,
        );
        for (const geometry of result.items.values()) {
          expect(Object.values(geometry).every(Number.isFinite)).toBe(true);
        }
      },
    ),
    { numRuns: 100 },
  );
});

it('[AL-PROPERTY-004] direction changes preserve authored physical fields across the Fixed/Hug matrix', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('horizontal' as const, 'vertical' as const),
      fc.constantFrom('fixed' as const, 'hug' as const),
      fc.constantFrom('fixed' as const, 'hug' as const),
      fc.record({
        top: fc.integer({ min: 0, max: 100 }),
        right: fc.integer({ min: 0, max: 100 }),
        bottom: fc.integer({ min: 0, max: 100 }),
        left: fc.integer({ min: 0, max: 100 }),
      }),
      (direction, horizontalSizing, verticalSizing, padding) => {
        const authored = basicPropertyState();
        authored.container.direction = direction;
        authored.container.sizing = {
          horizontal: horizontalSizing,
          vertical: verticalSizing,
        };
        authored.container.padding = padding;

        const canonical = canonicalizeFlexState(authored).state;
        const result = resolveFlexLayout(canonical);
        const reapplied = resolveFlexLayout({
          ...canonical,
          container: { ...canonical.container, geometry: result.container },
          items: canonical.items.map((item) => ({
            ...item,
            geometry: result.items.get(item.id) ?? item.geometry,
          })),
        });

        expect(result.diagnostics).toEqual([]);
        expect(reapplied).toEqual(result);
        expect(canonical.container.sizing).toEqual({
          horizontal: horizontalSizing,
          vertical: verticalSizing,
        });
        expect(canonical.container.padding).toEqual(padding);
        expect(Object.values(result.container).every(Number.isFinite)).toBe(
          true,
        );
      },
    ),
    { numRuns: 100 },
  );
});

it('[AL-PROPERTY-007][AL-PROPERTY-021] automatic distribution never generates a negative gap and retains numeric memory', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('between' as const, 'around' as const, 'evenly' as const),
      fc.array(fc.double({ min: 0, max: 100, noNaN: true }), {
        maxLength: 16,
      }),
      fc.double({ min: 0, max: 500, noNaN: true }),
      finiteNumber,
      (mode, widths, containerWidth, authoredGap) => {
        const authored = basicPropertyState();
        authored.container.geometry.width = containerWidth;
        authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
        authored.container.distribution = { mode, gap: authoredGap };
        authored.items = widths.map((width, index) => ({
          id: `item-${index}`,
          sizing: { horizontal: 'fixed', vertical: 'fixed' },
          participation: 'flow',
          geometry: { x: 0, y: 0, width, height: 10 },
        }));

        const canonical = canonicalizeFlexState(authored).state;
        const result = resolveFlexLayout(canonical);
        const positions = [...result.items.values()];

        const retainedGap = Math.max(
          -1_000_000_000,
          Math.min(1_000_000_000, authoredGap),
        );
        expect(canonical.container.distribution.gap).toBe(
          Object.is(retainedGap, -0) ? 0 : retainedGap,
        );
        for (let index = 1; index < positions.length; index += 1) {
          const previous = positions[index - 1]!;
          const current = positions[index]!;
          expect(
            current.x - (previous.x + previous.width),
          ).toBeGreaterThanOrEqual(-Number.EPSILON * 500);
        }
      },
    ),
    { numRuns: 100 },
  );
});

it.prop(
  [
    fc.array(
      fc.record({
        min: nonNegativeSubpixel(50_000),
        max: nonNegativeSubpixel(50_000),
        inset: nonNegativeSubpixel(10_000),
      }),
      { minLength: 1, maxLength: 32 },
    ),
    fc.constantFrom('horizontal' as const, 'vertical' as const),
    nonNegativeSubpixel(400_000),
  ],
  { numRuns: 100 },
)(
  '[AL-PROPERTY-009] Fill freeze-and-redistribute terminates within N + 1 passes',
  (specs, direction, mainExtent) => {
    const authored = basicPropertyState();
    const mainAxis = direction;
    const sizeField = direction === 'horizontal' ? 'width' : 'height';
    authored.container.direction = direction;
    authored.container.geometry[sizeField] = mainExtent;
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 0;
    authored.items = specs.map((spec, index) => ({
      id: `fill-${index}`,
      sizing: {
        horizontal:
          mainAxis === 'horizontal' ? ('fill' as const) : ('fixed' as const),
        vertical:
          mainAxis === 'vertical' ? ('fill' as const) : ('fixed' as const),
      },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: 1, height: 10 },
      nonContentInsets: {
        horizontal: mainAxis === 'horizontal' ? spec.inset : 0,
        vertical: mainAxis === 'vertical' ? spec.inset : 0,
      },
      bounds: {
        horizontal:
          mainAxis === 'horizontal'
            ? {
                min: Math.min(spec.min, spec.max),
                max: Math.max(spec.min, spec.max),
              }
            : {},
        vertical:
          mainAxis === 'vertical'
            ? {
                min: Math.min(spec.min, spec.max),
                max: Math.max(spec.min, spec.max),
              }
            : {},
      },
    }));

    const canonical = canonicalizeFlexState(authored).state;
    const result = resolveFlexLayout(canonical);
    const line = result.stats.lines[0];

    expect(result.diagnostics).toEqual([]);
    expect(line?.flexibleItemCount).toBe(specs.length);
    expect(line?.allocationPasses).toBeLessThanOrEqual(specs.length + 1);
    expect(
      [...result.items.values()].every((geometry) =>
        Number.isFinite(geometry[sizeField]),
      ),
    ).toBe(true);
    for (const [index, item] of canonical.items.entries()) {
      const geometry = result.items.get(item.id)!;
      const effectiveMin = Math.max(
        0,
        item.nonContentInsets[mainAxis],
        item.bounds[mainAxis].min ?? 0,
      );
      const effectiveMax = Math.max(
        effectiveMin,
        item.bounds[mainAxis].max ?? Number.POSITIVE_INFINITY,
      );
      expect(geometry[sizeField]).toBeGreaterThanOrEqual(effectiveMin - 1e-9);
      expect(geometry[sizeField]).toBeLessThanOrEqual(effectiveMax + 1e-9);
      expect(geometry[sizeField]).toBeGreaterThanOrEqual(
        specs[index]!.inset - 1e-9,
      );
    }
  },
);

it.prop(
  [
    fc.array(nonNegativeSubpixel(50_000), { maxLength: 24 }),
    fc.array(
      fc.record({
        width: nonNegativeSubpixel(50_000),
        height: nonNegativeSubpixel(50_000),
        participation: fc.constantFrom(
          'absolute' as const,
          'excluded-hidden' as const,
        ),
      }),
      { maxLength: 24 },
    ),
    nonNegativeSubpixel(1_000),
  ],
  { numRuns: 100 },
)(
  '[AL-PROPERTY-006] excluded membership is local and cannot change flow geometry or Hug size',
  (flowWidths, excluded, gap) => {
    const withExcluded = basicPropertyState();
    withExcluded.container.sizing = { horizontal: 'hug', vertical: 'hug' };
    withExcluded.container.distribution = { mode: 'packed', gap };
    const flowItems = flowWidths.map((width, index) => ({
      id: `flow-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width, height: 10 },
    }));
    const excludedItems = excluded.map((item, index) => ({
      id: `excluded-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: item.participation,
      geometry: { x: -500, y: 900, width: item.width, height: item.height },
    }));
    withExcluded.items = Array.from(
      { length: Math.max(flowItems.length, excludedItems.length) },
      (_, index) => [excludedItems[index], flowItems[index]].filter(Boolean),
    ).flat() as typeof withExcluded.items;
    const withoutExcluded = {
      ...withExcluded,
      items: flowItems,
    };

    const full = resolveFlexLayout(canonicalizeFlexState(withExcluded).state);
    const flowOnly = resolveFlexLayout(
      canonicalizeFlexState(withoutExcluded).state,
    );

    expect(full.container).toEqual(flowOnly.container);
    expect(full.items).toEqual(flowOnly.items);
    expect(
      excluded.every((_, index) => !full.items.has(`excluded-${index}`)),
    ).toBe(true);
  },
);

it.prop(
  [
    fc.array(
      fc.record({
        width: fc.integer({ min: 1, max: 200 }),
        height: fc.integer({ min: 1, max: 60 }),
      }),
      { minLength: 1, maxLength: 16 },
    ),
    fc.integer({ min: 10, max: 400 }),
    fc.integer({ min: 0, max: 20 }),
    fc.integer({ min: 0, max: 15 }),
  ],
  { numRuns: 100 },
)(
  'wrapped flow stays in content-box order without line overlap',
  (items, containerWidth, gap, padding) => {
    const authored = basicPropertyState();
    authored.container.geometry = {
      x: 0,
      y: 0,
      width: containerWidth,
      height: 1_000,
    };
    authored.container.padding = {
      top: padding,
      right: padding,
      bottom: padding,
      left: padding,
    };
    authored.container.distribution = { mode: 'packed', gap };
    authored.container.wrap = true;
    authored.container.counterAxis = { mode: 'auto', gap };
    authored.items = items.map((item, index) => ({
      id: `wrapped-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: item.width, height: item.height },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    const contentLeft = padding;
    const contentRight = Math.max(contentLeft, containerWidth - padding);
    let previousY = -Infinity;
    let previousBottom = -Infinity;
    let previousRight = -Infinity;
    for (const item of authored.items) {
      const geometry = result.items.get(item.id)!;
      expect(geometry.x).toBeGreaterThanOrEqual(contentLeft - 1e-9);
      const startsLine = Math.abs(geometry.x - contentLeft) < 1e-9;
      if (!startsLine) {
        expect(geometry.x + geometry.width).toBeLessThanOrEqual(
          contentRight + 1e-9,
        );
      }
      expect(geometry.y).toBeGreaterThanOrEqual(previousY - 1e-9);
      if (Math.abs(geometry.y - previousY) < 1e-9) {
        expect(geometry.x).toBeGreaterThanOrEqual(previousRight + gap - 1e-9);
      } else if (previousY !== -Infinity) {
        expect(geometry.y).toBeGreaterThanOrEqual(previousBottom + gap - 1e-9);
      }
      previousY = geometry.y;
      previousRight = geometry.x + geometry.width;
      previousBottom = Math.max(previousBottom, geometry.y + geometry.height);
    }
  },
);

it.prop(
  [
    fc.array(nonNegativeSubpixel(50_000), {
      minLength: 1,
      maxLength: 32,
    }),
    nonNegativeSubpixel(100_000),
    nonNegativeSubpixel(1_000),
  ],
  { numRuns: 100 },
)(
  '[AL-PROPERTY-011] wrapped line topology preserves every flow child exactly once in stable order',
  (widths, containerWidth, gap) => {
    const authored = basicPropertyState();
    authored.container.geometry.width = containerWidth;
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution = { mode: 'packed', gap };
    authored.container.wrap = true;
    authored.items = widths.map((width, index) => ({
      id: `flow-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width, height: 10 },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    expect([...result.items.keys()]).toEqual(
      widths.map((_, index) => `flow-${index}`),
    );
    expect(result.stats.lines.every(({ itemCount }) => itemCount > 0)).toBe(
      true,
    );
    expect(
      result.stats.lines.reduce((sum, { itemCount }) => sum + itemCount, 0),
    ).toBe(widths.length);
  },
);

it.prop(
  [
    fc.array(nonNegativeSubpixel(10_000), {
      minLength: 1,
      maxLength: 32,
    }),
  ],
  { numRuns: 100 },
)(
  '[AL-PROPERTY-008] equal Fill siblings retain equal content areas for arbitrary insets',
  (insets) => {
    const authored = basicPropertyState();
    authored.container.geometry.width = 10_000;
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 0;
    authored.items = insets.map((inset, index) => ({
      id: `fill-${index}`,
      sizing: { horizontal: 'fill' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: 1, height: 10 },
      nonContentInsets: { horizontal: inset, vertical: 0 },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    const contentSizes = [...result.items.values()].map(
      ({ width }, index) => width - insets[index]!,
    );

    for (const contentSize of contentSizes) {
      expect(contentSize).toBeCloseTo(contentSizes[0]!, 10);
    }
  },
);

it.prop(
  [
    fc.array(nonNegativeSubpixel(50_000), {
      minLength: 1,
      maxLength: 32,
    }),
    nonNegativeSubpixel(400_000),
  ],
  { numRuns: 100 },
)(
  '[AL-PROPERTY-010] Fill minima cause exactly the mathematically unavoidable overflow',
  (minima, width) => {
    const authored = basicPropertyState();
    authored.container.geometry.width = width;
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 0;
    authored.items = minima.map((min, index) => ({
      id: `fill-${index}`,
      sizing: { horizontal: 'fill' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: 1, height: 10 },
      bounds: { horizontal: { min }, vertical: {} },
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    const used = [...result.items.values()].reduce(
      (sum, item) => sum + item.width,
      0,
    );

    expect(Math.max(0, used - width)).toBeCloseTo(
      Math.max(0, minima.reduce((sum, min) => sum + min, 0) - width),
      10,
    );
  },
);

it.prop(
  [
    fc.array(
      fc.record({
        height: fc.integer({ min: 1, max: 1_000 }),
        ratio: fc.double({ min: 0, max: 1, noNaN: true }),
        measured: fc.boolean(),
      }),
      { minLength: 1, maxLength: 32 },
    ),
  ],
  { numRuns: 100 },
)(
  'baseline lines share one baseline and Hug the exact ascent plus descent',
  (specs) => {
    const authored = basicPropertyState();
    authored.container.sizing = { horizontal: 'hug', vertical: 'hug' };
    authored.container.alignment = {
      horizontal: 'start',
      vertical: 'baseline',
    };
    authored.container.padding = { top: 0, right: 0, bottom: 0, left: 0 };
    authored.container.distribution.gap = 0;
    authored.items = specs.map(({ height, ratio, measured }, index) => ({
      id: `baseline-${index}`,
      sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
      participation: 'flow' as const,
      geometry: { x: 0, y: 0, width: 1, height },
      ...(measured ? { baselineOffset: height * ratio } : {}),
    }));

    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    const offsets = specs.map(({ height, ratio, measured }) =>
      measured ? height * ratio : height * 0.8,
    );
    const expectedAscent = Math.max(...offsets);
    const expectedDescent = Math.max(
      ...specs.map(({ height }, index) => height - offsets[index]!),
    );
    const baselines = specs.map((_, index) => {
      const geometry = result.items.get(`baseline-${index}`)!;
      return geometry.y + offsets[index]!;
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.container.height).toBeCloseTo(
      expectedAscent + expectedDescent,
      10,
    );
    for (const baseline of baselines) {
      expect(baseline).toBeCloseTo(expectedAscent, 10);
    }
  },
);

it.prop([
  fc.double({ min: -10_000, max: 10_000, noNaN: true }),
  fc.double({ min: -10_000, max: 10_000, noNaN: true }),
])(
  '[AL-PROPERTY-005] translating the layout island changes only the container translation',
  (x, y) => {
    const origin = canonicalizeFlexState(basicPropertyState()).state;
    const translated = {
      ...origin,
      container: {
        ...origin.container,
        geometry: { ...origin.container.geometry, x, y },
      },
    };

    const originResult = resolveFlexLayout(origin);
    const translatedResult = resolveFlexLayout(translated);

    expect(translatedResult.container).toEqual({
      ...originResult.container,
      x: Object.is(x, -0) ? 0 : x,
      y: Object.is(y, -0) ? 0 : y,
    });
    expect(translatedResult.items).toEqual(originResult.items);
    expect(translatedResult.diagnostics).toEqual(originResult.diagnostics);
  },
);

function basicPropertyState(): AuthoredFlexState {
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
      geometry: { x: 0, y: 0, width: 500, height: 300 },
    },
    items: [
      {
        id: 'item',
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'flow',
        geometry: { x: 0, y: 0, width: 40, height: 30 },
      },
    ],
    provenance: { surface: 'native', revision: 'property-test' },
  };
}
