import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { planEditIntents } from '@repo/engine/operations';
import {
  nodeSceneTarget,
  resolveSceneTarget,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import { createAutoLayoutEditIntents } from '@/features/editor/core/operations/createAutoLayoutEditIntents';

const layout: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  distribution: { mode: 'packed', gap: 8 },
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
};

const emptyComponents: ComponentIndexReader = {
  resolveComponentSet: () => undefined,
  getComponentSet: () => undefined,
  getVariant: () => undefined,
  getVariantLayer: () => undefined,
  getInstances: () => [],
};

describe('Auto Layout multi-selection preflight', () => {
  it('resets baseline atomically when horizontal Flex switches to vertical', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: {
        flexLayout: {
          ...layout,
          direction: 'horizontal',
          alignment: { horizontal: 'start', vertical: 'baseline' },
          wrap: false,
        },
      },
    });
    frame.id = 'frame';
    graph.addNode(frame);
    const target = resolveSceneTarget({
      pageId: 'page',
      graph,
      components: emptyComponents,
      target: nodeSceneTarget(frame.id),
    })!;

    const intents = createAutoLayoutEditIntents(
      [target],
      { direction: 'vertical' },
      () => [],
    );

    expect(intents).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'direction'],
          },
          value: 'vertical',
        }),
        expect.objectContaining({
          property: {
            kind: 'component-field',
            component: 'children',
            path: ['flexLayout', 'alignment', 'vertical'],
          },
          value: 'center',
        }),
      ]),
    );
  });

  it('[AL-PROBE-045] a direct counter-axis gap edit detaches only that source', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: {
        clipContent: true,
        flexLayout: {
          ...layout,
          wrap: true,
          counterAxis: { mode: 'auto', gap: 6 },
        },
      },
    });
    frame.id = 'frame';
    graph.addNode(frame);
    const target = resolveSceneTarget({
      pageId: 'page',
      graph,
      components: emptyComponents,
      target: nodeSceneTarget(frame.id),
    })!;

    const intents = createAutoLayoutEditIntents(
      [target],
      { counterAxis: { gap: 12 } },
      () => [],
    );

    expect(intents).toContainEqual({
      kind: 'clear-binding',
      target: nodeSceneTarget(frame.id),
      binding: { kind: 'layout', field: 'counterAxisSpacing' },
    });
    expect(intents).not.toContainEqual(
      expect.objectContaining({
        kind: 'clear-binding',
        binding: { kind: 'layout', field: 'gap' },
      }),
    );
  });

  it('returns no plans for the whole batch when any selected target rejects the field', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      children: {
        clipContent: true,
        flexLayout: layout,
      },
    });
    frame.id = 'frame';
    const text = createTestNode('text');
    text.id = 'text';
    graph.addNode(frame);
    graph.addNode(text);
    const before = graph.getNode(frame.id)?.components.children?.flexLayout
      ?.distribution.gap;

    const intents = createAutoLayoutEditIntents(
      [
        resolveSceneTarget({
          pageId: 'page',
          graph,
          components: emptyComponents,
          target: nodeSceneTarget(frame.id),
        })!,
        resolveSceneTarget({
          pageId: 'page',
          graph,
          components: emptyComponents,
          target: nodeSceneTarget(text.id),
        })!,
      ],
      { distribution: { gap: 24 } },
      () => [],
    );
    const result = planEditIntents(
      { pageId: 'page', graph, components: emptyComponents },
      intents,
    );

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error('expected batch preflight rejection');
    expect('plans' in result).toBe(false);
    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
        .gap,
    ).toBe(before);
  });

  it('rejects a source-owned layout change on an instance root before any write', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    graph.addNode(set);
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      children: {
        clipContent: false,
        flexLayout: layout,
      },
    });
    variant.id = 'variant';
    graph.addNode(variant, set.id);
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    graph.addNode(instance);
    const components: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: graph }
          : undefined,
      getComponentSet: ({ pageId, nodeId }) =>
        pageId === 'page' && nodeId === set.id
          ? graph.getNode(set.id)
          : undefined,
      getVariant: ({ pageId, componentSetId, variantId }) =>
        pageId === 'page' &&
        componentSetId === set.id &&
        variantId === variant.id
          ? graph.getNode(variant.id)
          : undefined,
      getVariantLayer: () => undefined,
      getInstances: () => [],
    };
    const target = resolveSceneTarget({
      pageId: 'page',
      graph,
      components,
      target: nodeSceneTarget(instance.id),
    })!;

    const result = planEditIntents(
      { pageId: 'page', graph, components },
      createAutoLayoutEditIntents(
        [target],
        { direction: 'vertical' },
        () => [],
      ),
    );

    expect(result).toMatchObject({
      ok: false,
      decision: { enabled: false, reason: 'restricted-by-instance' },
    });
    expect(graph.getNode(instance.id)?.components.instanceOverrides).toEqual({
      properties: [],
    });
  });
});
