import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_FLEX_LAYOUT,
  DEFAULT_FLEX_ITEM_LAYOUT,
} from '@repo/engine/layout';
import {
  componentLayerId,
  type ComponentIndexReader,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import { targetSelection } from '../../_sceneSelection';
import { makeHarness } from '../../interactions/_selectionHarness';
import { resolveAutoLayoutCanvasState } from '../../../src/render-core/chrome/autoLayoutCanvasState';

describe('Auto Layout hovered child boundaries', () => {
  it('does not read children of a plain frame on selection or hover', () => {
    const graph = createStandaloneSceneGraph();
    const frame = createTestNode('frame', {
      transform: { x: 100, y: 50, width: 240, height: 120 },
    });
    graph.batchUpdate(() => {
      graph.addNode(frame);
      for (let index = 0; index < 1_000; index++)
        graph.addNode(createTestNode('rect'), frame.id);
    });
    const { ctx } = makeHarness(graph);
    const target = { kind: 'node' as const, nodeId: frame.id };
    const childReads = vi.spyOn(graph, 'getChildIds');

    ctx.state.select([target]);
    expect(resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })).toBeNull();
    expect(childReads).not.toHaveBeenCalledWith(frame.id);

    ctx.state.select([]);
    ctx.state.setHovered(target);
    expect(resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })).toBeNull();
    expect(childReads).not.toHaveBeenCalledWith(frame.id);
  });

  it('outlines each visible direct child, including transformed and absolute children', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      transform: { x: 100, y: 50, width: 240, height: 120 },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    graph.addNode(parent);
    const rotated = createTestNode('rect', {
      transform: { x: 10, y: 20, width: 40, height: 20, rotation: 90 },
    });
    const absolute = createTestNode('rect', {
      transform: { x: 80, y: 30, width: 20, height: 10 },
      layoutChild: { ...DEFAULT_FLEX_ITEM_LAYOUT, participation: 'absolute' },
    });
    const hidden = createTestNode('rect', {
      appearance: { visible: false },
      transform: { x: 120, y: 20, width: 20, height: 10 },
    });
    graph.addNode(rotated, parent.id);
    graph.addNode(absolute, parent.id);
    graph.addNode(hidden, parent.id);
    const { ctx } = makeHarness(graph);
    ctx.state.setHovered({ kind: 'node', nodeId: parent.id });

    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })?.childQuads,
    ).toEqual([
      [
        { x: 140, y: 60 },
        { x: 140, y: 100 },
        { x: 120, y: 100 },
        { x: 120, y: 60 },
      ],
      [
        { x: 180, y: 80 },
        { x: 200, y: 80 },
        { x: 200, y: 90 },
        { x: 180, y: 90 },
      ],
    ]);
    ctx.state.select([{ kind: 'node', nodeId: parent.id }]);
    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })?.childQuads,
    ).toEqual([]);
  });

  it('follows child and parent geometry from LocalScene previews', () => {
    const graph = createStandaloneSceneGraph();
    const parent = createTestNode('frame', {
      transform: { x: 10, y: 20, width: 200, height: 100 },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    const child = createTestNode('rect', {
      transform: { x: 10, y: 10, width: 30, height: 20 },
    });
    graph.addNode(parent);
    graph.addNode(child, parent.id);
    const { ctx } = makeHarness(graph);
    ctx.state.setHovered({ kind: 'node', nodeId: parent.id });
    const preview = ctx.localScene.forOwner('child-boundary-test');
    preview.overrideNode(parent.id, { transform: { x: 50 } });
    preview.overrideNode(child.id, { transform: { x: 70, width: 40 } });

    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 100, y: 40 })?.childQuads,
    ).toEqual([
      [
        { x: 120, y: 30 },
        { x: 160, y: 30 },
        { x: 160, y: 50 },
        { x: 120, y: 50 },
      ],
    ]);
  });

  it('uses exact resolved child layers of an Auto Layout instance', () => {
    const graph = createStandaloneSceneGraph();
    const source = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = createTestNode('frame', {
      transform: { width: 200, height: 100 },
      componentVariant: { coordinates: {} },
      children: { flexLayout: DEFAULT_FLEX_LAYOUT },
    });
    variant.id = 'variant';
    const child = createTestNode('rect', {
      transform: { x: 20, y: 30, width: 50, height: 40 },
      componentLayer: { id: componentLayerId('child') },
    });
    source.addNode(set);
    source.addNode(variant, set.id);
    source.addNode(child, variant.id);
    const instance = createTestNode('frame', {
      transform: { x: 100, y: 50, width: 200, height: 100 },
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    graph.addNode(instance);
    const { ctx } = makeHarness(graph);
    const index: ComponentIndexReader = {
      resolveComponentSet: ({ pageId, nodeId }) =>
        nodeId === set.id
          ? { address: { pageId, nodeId }, node: set, scene: source }
          : undefined,
      getComponentSet: () => set,
      getVariant: () => variant,
      getVariantLayer: () => child,
      getInstances: () => [],
    };
    ctx.state.getComponentIndex = () => index;
    ctx.state.getSelection = () =>
      targetSelection([], { kind: 'node', nodeId: instance.id });

    expect(
      resolveAutoLayoutCanvasState(ctx, { x: 150, y: 80 })?.childQuads,
    ).toEqual([
      [
        { x: 110, y: 60 },
        { x: 160, y: 60 },
        { x: 160, y: 100 },
        { x: 110, y: 100 },
      ],
    ]);
  });
});
