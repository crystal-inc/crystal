import { describe, expect, it } from 'vitest';
import { DEFAULT_FLEX_LAYOUT } from '../../src/layout/defaults';
import { canonicalizeFlexState } from '../../src/layout/flex/canonicalizeFlexState';
import { resolveFlexLayout } from '../../src/layout/flex/resolveFlexLayout';
import type { AuthoredFlexState } from '../../src/layout/flex/types';

function state(equal = true): AuthoredFlexState {
  return {
    provenance: { surface: 'test', revision: 'current' },
    container: {
      ...DEFAULT_FLEX_LAYOUT,
      geometry: { x: 0, y: 0, width: 600, height: 100 },
      sizing: { horizontal: 'fixed', vertical: 'hug' },
      wrap: true,
      ...(equal ? { wrapTrackSizing: 'equal' as const } : {}),
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      distribution: { mode: 'packed', gap: 20 },
    },
    items: [0, 1, 2].map((index) => ({
      id: `card-${index}`,
      participation: 'flow',
      sizing: { horizontal: 'fill', vertical: 'fixed' },
      geometry: { x: 0, y: 0, width: 220, height: 80 },
      wrapBasis: 220,
    })),
  };
}

describe('equal wrapped Fill tracks', () => {
  it('keeps the final centered row on the shared tracks across repeated allocation', () => {
    const authored = state();
    authored.container.alignment = { horizontal: 'center', vertical: 'start' };
    const canonical = canonicalizeFlexState(authored);
    expect(canonical.diagnostics).toEqual([]);
    expect(canonical.state.container.wrapTrackSizing).toBe('equal');
    const first = resolveFlexLayout(canonical.state);
    expect(first.items.get('card-0')).toMatchObject({ x: 0, y: 0, width: 290 });
    expect(first.items.get('card-1')).toMatchObject({
      x: 310,
      y: 0,
      width: 290,
    });
    expect(first.items.get('card-2')).toMatchObject({
      x: 0,
      y: 100,
      width: 290,
    });
    expect(first.container.height).toBe(180);
    const again = resolveFlexLayout(
      canonicalizeFlexState({
        ...authored,
        container: { ...authored.container, geometry: first.container },
        items: authored.items.map((item) => ({
          ...item,
          geometry: first.items.get(item.id)!,
        })),
      }).state,
    );
    expect(again.items).toEqual(first.items);
  });

  it('retains per-line Fill and its source wrap basis when no track policy is authored', () => {
    const authored = state(false);
    authored.container.geometry.width = 160;
    authored.container.distribution.gap = 10;
    authored.container.counterAxis = { mode: 'auto', gap: 10 };
    for (const item of authored.items) {
      item.geometry.width = 30;
      item.geometry.height = 30;
      item.wrapBasis = 60;
    }

    const first = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect(first.items.get('card-0')).toMatchObject({ width: 75, y: 0 });
    expect(first.items.get('card-2')).toMatchObject({ width: 160, y: 40 });
    const again = resolveFlexLayout(
      canonicalizeFlexState({
        ...authored,
        container: { ...authored.container, geometry: first.container },
        items: authored.items.map((item) => ({
          ...item,
          geometry: first.items.get(item.id)!,
        })),
      }).state,
    );
    expect(again.items).toEqual(first.items);
    expect(again.container).toEqual(first.container);
  });

  it('resolves equal outer tracks independently from per-card content insets', () => {
    const authored = state();
    authored.items[0]!.nonContentInsets = { horizontal: 20, vertical: 0 };
    authored.items[1]!.nonContentInsets = { horizontal: 60, vertical: 0 };
    const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
    expect([...result.items.values()].map((item) => item.width)).toEqual([
      290, 290, 290,
    ]);
  });
});

it('roundtrips the optional equal-track policy through the native scene boundary', async () => {
  const { createStandaloneSceneGraph } = await import('../../src/testing');
  const { createNode } = await import('../../src/nodes/factory');
  const { encodeNativeSceneSnapshot, decodeNativeSceneSnapshot } =
    await import('../../src/serialization');
  const { createRuntimeFlexState } =
    await import('../../src/layout/flex/createAuthoredFlexState');
  const graph = createStandaloneSceneGraph();
  const root = createNode('frame', {
    children: {
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        sizing: { horizontal: 'fixed', vertical: 'hug' },
        wrap: true,
        wrapTrackSizing: 'equal',
      },
    },
  });
  graph.addNode(root);
  const snapshot = encodeNativeSceneSnapshot(graph, [root.id]);
  expect(
    decodeNativeSceneSnapshot(snapshot).getNode(root.id)!.components.children
      ?.flexLayout?.wrapTrackSizing,
  ).toBe('equal');
  expect(
    createRuntimeFlexState(root, [], { surface: 'test', revision: 'current' })
      ?.container.wrapTrackSizing,
  ).toBe('equal');
  const malformed = JSON.parse(JSON.stringify(snapshot));
  malformed.nodes[0].components.children.flexLayout.wrapTrackSizing =
    'surprise';
  expect(() => decodeNativeSceneSnapshot(malformed)).toThrow(/wrapTrackSizing/);
});

it('retains a track slot when a card is capped below the common track width', () => {
  const authored = state();
  authored.items[0]!.bounds = { horizontal: { max: 240 }, vertical: {} };
  const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
  expect(result.items.get('card-0')?.width).toBe(240);
  expect(result.items.get('card-1')?.x).toBe(310);
});

it('uses the authored track minimum independently from child maximum widths', () => {
  const authored = state();
  for (const item of authored.items)
    item.bounds = { horizontal: { max: 100 }, vertical: {} };
  const result = resolveFlexLayout(canonicalizeFlexState(authored).state);
  expect(result.items.get('card-0')).toMatchObject({ x: 0, y: 0, width: 100 });
  expect(result.items.get('card-1')).toMatchObject({
    x: 310,
    y: 0,
    width: 100,
  });
  expect(result.items.get('card-2')).toMatchObject({
    x: 0,
    y: 100,
    width: 100,
  });
  authored.container.wrapTrackSizing = undefined;
  const ordinary = resolveFlexLayout(canonicalizeFlexState(authored).state);
  expect(ordinary.items.get('card-2')?.y).toBe(0);
});
