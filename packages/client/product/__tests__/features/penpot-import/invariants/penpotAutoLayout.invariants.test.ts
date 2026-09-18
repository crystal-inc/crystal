import { fc, it } from '@fast-check/vitest';
import { expect } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { normalizePenpotAutoLayout } from '@/features/penpot-import/normalizeAutoLayout';

const finiteLength = fc.double({
  min: -1_000_000,
  max: 1_000_000,
  noNaN: true,
  noDefaultInfinity: true,
});

const positiveZero = (value: number): number =>
  Object.is(value, -0) ? 0 : value;

it.prop(
  [
    fc.constantFrom('row', 'column'),
    finiteLength,
    finiteLength,
    finiteLength,
    finiteLength,
    finiteLength,
    finiteLength,
  ],
  { numRuns: 200 },
)(
  '[AL-IMPORT-018] preserves every finite signed padding/gap value and is idempotent',
  (direction, rowGap, columnGap, top, right, bottom, left) => {
    const container = createNode('frame');
    const first = normalizePenpotAutoLayout({
      kind: 'penpot-source',
      container,
      source: {
        bounds: { x: 0, y: 0, width: 100, height: 100 },
        direction,
        wrap: 'nowrap',
        justifyContent: 'start',
        alignItems: 'start',
        alignContent: 'start',
        horizontalSizing: 'fix',
        verticalSizing: 'fix',
        padding: { top, right, bottom, left },
        gap: { row: rowGap, column: columnGap },
      },
      order: [],
      children: [],
    });
    expect(first.status).toBe('normalized');
    if (first.status !== 'normalized') return;
    expect(first.container.components.children?.flexLayout).toMatchObject({
      padding: {
        top: positiveZero(top),
        right: positiveZero(right),
        bottom: positiveZero(bottom),
        left: positiveZero(left),
      },
      distribution: {
        gap: positiveZero(direction === 'row' ? columnGap : rowGap),
      },
      strokesIncludedInLayout: false,
    });
    expect(
      [
        first.container.components.children?.flexLayout?.padding.top,
        first.container.components.children?.flexLayout?.padding.right,
        first.container.components.children?.flexLayout?.padding.bottom,
        first.container.components.children?.flexLayout?.padding.left,
        first.container.components.children?.flexLayout?.distribution.gap,
        first.container.components.children?.flexLayout?.counterAxis?.gap,
      ].every((value) => !Object.is(value, -0)),
    ).toBe(true);
    const second = normalizePenpotAutoLayout({
      kind: 'current-authored',
      normalized: first,
    });
    expect(second).toMatchObject({
      status: 'normalized',
      container: first.container,
      children: first.children,
      diagnostics: [],
      truncatedDiagnostics: 0,
    });
  },
);

it.prop(
  [
    fc.uniqueArray(fc.string({ minLength: 1, maxLength: 12 }), {
      minLength: 0,
      maxLength: 40,
    }),
  ],
  { numRuns: 150 },
)('reverses every identity exactly once without changing membership', (ids) => {
  const children = ids.map((id, index) => {
    const node = createNode('rect');
    node.id = id;
    return {
      node,
      bounds: { x: index, y: 0, width: 1, height: 1 },
      horizontalSizing: 'fix' as const,
      verticalSizing: 'fix' as const,
      alignSelf: 'auto' as const,
      absolute: false,
      hidden: false,
      margin: { top: 0, right: 0, bottom: 0, left: 0 },
    };
  });
  const result = normalizePenpotAutoLayout({
    kind: 'penpot-source',
    container: createNode('frame'),
    source: {
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      direction: 'row-reverse',
      wrap: 'nowrap',
      justifyContent: 'start',
      alignItems: 'start',
      alignContent: 'start',
      horizontalSizing: 'fix',
      verticalSizing: 'fix',
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      gap: { row: 0, column: 0 },
    },
    order: ids,
    children,
  });
  expect(result.status).toBe('normalized');
  if (result.status !== 'normalized') return;
  expect(result.children.map((entry) => entry.id)).toEqual([...ids].reverse());
  expect(new Set(result.children.map((entry) => entry.id))).toEqual(
    new Set(ids),
  );
});
