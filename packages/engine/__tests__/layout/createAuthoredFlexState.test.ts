import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
  canonicalizeFlexState,
  createAuthoredFlexState,
  createRuntimeFlexState,
  resolveFlexLayout,
  type FlexLayout,
} from '../../src/layout';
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

  it('uses the parent snapshot when every flow child fills a non-wrapped Hug cross axis', () => {
    const frame = parent(layout());
    const item = child({ vertical: 'fill' });

    expect(createAuthoredFlexState(frame, [item], PROVENANCE)).toBeNull();
    const runtime = createRuntimeFlexState(frame, [item], PROVENANCE)!;
    expect(runtime.container.sizing.vertical).toBe('fixed');
    expect(runtime.items[0]?.sizing.vertical).toBe('fill');
    expect(
      resolveFlexLayout(canonicalizeFlexState(runtime).state).diagnostics,
    ).toEqual([]);
  });

  it('keeps a Hug cross axis when another flow child supplies intrinsic size', () => {
    const frame = parent(layout());
    const fill = child({ vertical: 'fill' });
    const intrinsic = child({ vertical: 'fixed' });

    const strict = createAuthoredFlexState(
      frame,
      [fill, intrinsic],
      PROVENANCE,
    );
    expect(strict?.container.sizing.vertical).toBe('hug');
    expect(strict?.items[0]?.sizing.vertical).toBe('fill');
  });
});
