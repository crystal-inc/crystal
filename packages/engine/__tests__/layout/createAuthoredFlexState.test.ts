import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  canonicalizeFlexState,
  createAuthoredFlexState,
  createRuntimeFlexState,
  followsParentFlexMode,
  resolveFlexLayout,
  type FlexLayout,
} from '../../src/layout';
import { createDefaultStroke } from '@repo/paint';
import { uniformValue } from '@repo/shared';
import { createTestNode } from '../../src/testing';

const PROVENANCE = {
  surface: 'native-scene',
  revision: 'crystal-flex-1',
} as const;

function parent(layout: FlexLayout) {
  return createTestNode('frame', {
    transform: { width: 200, height: 100 },
    children: { clipContent: false, flexLayout: layout },
  });
}

function child(
  sizing: Partial<typeof DEFAULT_FLEX_ITEM_LAYOUT.sizing>,
  visible = true,
) {
  return createTestNode('rect', {
    transform: { width: 50, height: 30 },
    appearance: { visible },
    layoutChild: {
      ...DEFAULT_FLEX_ITEM_LAYOUT,
      sizing: { ...DEFAULT_FLEX_ITEM_LAYOUT.sizing, ...sizing },
    },
  });
}

function layout(overrides: Partial<FlexLayout> = {}): FlexLayout {
  return {
    ...DEFAULT_FLEX_LAYOUT,
    ...overrides,
    sizing: { ...DEFAULT_FLEX_LAYOUT.sizing, ...overrides.sizing },
    distribution: {
      ...DEFAULT_FLEX_LAYOUT.distribution,
      ...overrides.distribution,
    },
  };
}

describe('scene-node Flex decoding', () => {
  it.each(['horizontal', 'vertical'] as const)(
    'uses an enclosing Fill allocation for the container %s axis',
    (axis) => {
      const frame = parent(
        layout({
          direction: axis === 'horizontal' ? 'vertical' : 'horizontal',
        }),
      );
      frame.components.layoutChild = {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { ...DEFAULT_FLEX_ITEM_LAYOUT.sizing, [axis]: 'fill' },
      };
      const fill = child({ [axis]: 'fill' });
      const intrinsic = child({});
      const authored = createAuthoredFlexState(
        frame,
        [fill, intrinsic],
        PROVENANCE,
      );
      expect(authored?.container.sizing[axis]).toBe('hug');

      const runtime = createRuntimeFlexState(
        frame,
        [fill, intrinsic],
        PROVENANCE,
        undefined,
        undefined,
        layout(),
      )!;
      const resolved = resolveFlexLayout(canonicalizeFlexState(runtime).state);
      const dimension = axis === 'horizontal' ? 'width' : 'height';
      expect(resolved.diagnostics).toEqual([]);
      expect(resolved.container[dimension]).toBe(
        axis === 'horizontal' ? 200 : 100,
      );
      expect(resolved.items.get(fill.id)?.[dimension]).toBe(
        axis === 'horizontal' ? 180 : 80,
      );
      expect(frame.components.children?.flexLayout?.sizing[axis]).toBe('hug');
    },
  );

  it('preserves authored Hug when parent allocation is absent, inactive or wrapped', () => {
    const frame = parent(layout({ direction: 'vertical' }));
    const children = [child({ horizontal: 'fill' }), child({})];
    for (const reason of [
      'root',
      'absolute',
      'hidden',
      'wrapped cross axis',
    ] as const) {
      frame.components.layoutChild = {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        sizing: { horizontal: 'fill', vertical: 'fixed' },
        participation: reason === 'absolute' ? 'absolute' : 'flow',
      };
      frame.components.appearance.visible = reason !== 'hidden';
      const runtime = createRuntimeFlexState(
        frame,
        children,
        PROVENANCE,
        undefined,
        undefined,
        reason === 'root'
          ? null
          : layout({
              direction:
                reason === 'wrapped cross axis' ? 'vertical' : 'horizontal',
              wrap: reason === 'wrapped cross axis',
            }),
      )!;
      expect(runtime.container.sizing.horizontal, reason).toBe('hug');
    }
  });

  it('tells a container whose layout its parent may change without giving it another box', () => {
    const card = (own: Partial<FlexLayout>, item = {}) =>
      createTestNode('frame', {
        children: { clipContent: false, flexLayout: layout(own) },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { horizontal: 'fixed', vertical: 'fill' },
          ...item,
        },
      });
    const hug = { sizing: { horizontal: 'fixed', vertical: 'hug' } } as const;
    const row = layout({ direction: 'horizontal' });
    const wrapping = layout({ direction: 'horizontal', wrap: true });
    // The wrapping row leaves the height to the card's content.
    expect(followsParentFlexMode(card(hug), wrapping)).toBe(true);
    expect(followsParentFlexMode(card(hug), row)).toBe(false);
    // Filled or hugged, a card that wraps breaks its lines differently.
    expect(followsParentFlexMode(card({ ...hug, wrap: true }), row)).toBe(true);
    // A size of its own, or a place outside the flow, needs no parent.
    const fixed = {
      sizing: { horizontal: 'fixed', vertical: 'fixed' },
    } as const;
    expect(followsParentFlexMode(card(fixed), wrapping)).toBe(false);
    expect(
      followsParentFlexMode(card(hug, { participation: 'absolute' }), wrapping),
    ).toBe(false);
    expect(followsParentFlexMode(child({ vertical: 'fill' }), wrapping)).toBe(
      false,
    );
  });

  it('keeps dormant hidden Fill authored, then projects a definite parent when it becomes visible', () => {
    const frame = parent(layout());
    const item = child({ horizontal: 'fill' }, false);

    const dormant = createAuthoredFlexState(frame, [item], PROVENANCE);
    expect(dormant?.container.sizing.horizontal).toBe('hug');
    expect(dormant?.items[0]).toMatchObject({
      participation: 'excluded-hidden',
      sizing: { horizontal: 'fill' },
    });

    item.components.appearance.visible = true;
    expect(createAuthoredFlexState(frame, [item], PROVENANCE)).toBeNull();

    const runtime = createRuntimeFlexState(frame, [item], PROVENANCE)!;
    expect(runtime.container.sizing.horizontal).toBe('fixed');
    expect(runtime.items[0]?.sizing.horizontal).toBe('fill');
    const resolved = resolveFlexLayout(canonicalizeFlexState(runtime).state);
    expect(resolved.diagnostics).toEqual([]);
    expect(resolved.container.width).toBe(200);
    expect(resolved.items.get(item.id)?.width).toBe(180);
  });

  it('uses the parent snapshot when effective flow activates automatic distribution under Hug', () => {
    const frame = parent(
      layout({ distribution: { mode: 'between', gap: 10 } }),
    );
    const item = child({});

    expect(createAuthoredFlexState(frame, [item], PROVENANCE)).toBeNull();
    const runtime = createRuntimeFlexState(frame, [item], PROVENANCE)!;
    expect(runtime.container.sizing.horizontal).toBe('fixed');
    expect(
      resolveFlexLayout(canonicalizeFlexState(runtime).state).diagnostics,
    ).toEqual([]);
  });

  it('projects wrapped cross-axis Fill as Fixed without changing the authored item', () => {
    const frame = parent(
      layout({
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        wrap: true,
      }),
    );
    const item = child({ vertical: 'fill' });

    expect(createAuthoredFlexState(frame, [item], PROVENANCE)).toBeNull();
    const runtime = createRuntimeFlexState(frame, [item], PROVENANCE)!;
    expect(runtime.items[0]?.sizing.vertical).toBe('fixed');
    expect(runtime.container.sizing.vertical).toBe('hug');
    expect(item.components.layoutChild?.sizing.vertical).toBe('fill');
  });

  it('uses the snapshot for all-Fill Hug and keeps Hug after an intrinsic child joins', () => {
    const frame = parent(layout());
    const item = child({ vertical: 'fill' });

    expect(createAuthoredFlexState(frame, [item], PROVENANCE)).toBeNull();
    const runtime = createRuntimeFlexState(frame, [item], PROVENANCE)!;
    expect(runtime.container.sizing.vertical).toBe('fixed');
    expect(runtime.items[0]?.sizing.vertical).toBe('fill');
    expect(
      resolveFlexLayout(canonicalizeFlexState(runtime).state).diagnostics,
    ).toEqual([]);

    const intrinsic = child({ vertical: 'fixed' });

    const strict = createAuthoredFlexState(
      frame,
      [item, intrinsic],
      PROVENANCE,
    );
    expect(strict?.container.sizing.vertical).toBe('hug');
    expect(strict?.items[0]?.sizing.vertical).toBe('fill');
  });

  it('gives a Fill card with an Inside stroke the same outer size as its unstroked sibling', () => {
    const row = parent(
      layout({
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        distribution: { mode: 'packed', gap: 8 },
      }),
    );
    row.components.transform.width = 308;
    const card = (stroked: boolean) =>
      createTestNode('frame', {
        transform: { width: 50, height: 94 },
        layoutChild: {
          ...DEFAULT_FLEX_ITEM_LAYOUT,
          sizing: { ...DEFAULT_FLEX_ITEM_LAYOUT.sizing, horizontal: 'fill' },
        },
        children: {
          clipContent: false,
          flexLayout: layout({
            direction: 'vertical',
            padding: { top: 10, right: 10, bottom: 10, left: 10 },
          }),
        },
        ...(stroked
          ? {
              strokes: {
                strokes: [
                  {
                    ...createDefaultStroke(),
                    position: 'inside' as const,
                    weight: uniformValue(1),
                  },
                ],
              },
            }
          : {}),
      });
    const cards = [card(true), card(false), card(true)];

    const authored = createAuthoredFlexState(row, cards, PROVENANCE)!;
    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);

    const widths = cards.map(({ id }) => result.items.get(id)?.width);
    expect(widths[1]).toBeDefined();
    expect(widths).toEqual([widths[1], widths[1], widths[1]]);
  });
});
