import { expect, it, vi } from 'vitest';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { componentLayerId } from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import { targetSelection } from '../../_sceneSelection';
import { makeHarness } from '../../interactions/_selectionHarness';
import { AutoLayoutSpacingInteraction } from '../../../src/interactions/gestures/AutoLayoutSpacingInteraction';
import { resolveAutoLayoutCanvasState } from '../../../src/render-core/chrome/autoLayoutCanvasState';
import { AutoLayoutCanvasPreviewStore } from '../../../src/systems/AutoLayoutCanvasPreviewStore';

it('blocks all shared spacing paths independently and recovers when the child diverges', () => {
  const graph = createStandaloneSceneGraph();
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
    transform: { width: 240, height: 120 },
  });
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: variant.id, variantAxes: [] },
  });
  graph.addNode(set);
  graph.addNode(variant, set.id);
  const parentId = componentLayerId('parent');
  const layoutId = componentLayerId('layout');
  function addBranch() {
    const parent = createTestNode('frame', {
      componentLayer: { id: parentId },
    });
    const layout = createTestNode('frame', {
      transform: { width: 240, height: 120 },
      componentLayer: { id: layoutId },
      layoutChild: {
        ...DEFAULT_FLEX_ITEM_LAYOUT,
        bounds: { horizontal: { min: 40 }, vertical: {} },
      },
      children: {
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          padding: { top: 12, right: 12, bottom: 12, left: 12 },
        },
      },
    });
    graph.addNode(parent, variant.id);
    graph.addNode(layout, parent.id);
    return { parent, layout };
  }
  addBranch();
  const other = addBranch();
  const instance = createTestNode('frame', {
    transform: { width: 240, height: 120 },
    instance: { componentSetId: set.id, variantId: variant.id },
  });
  graph.addNode(instance);
  const { ctx } = makeHarness(graph);
  const components = createTestComponentIndex(graph);
  ctx.state.getComponentIndex = () => components;
  const target = {
    kind: 'instance-layer' as const,
    instanceId: instance.id,
    layerPath: [parentId, layoutId],
  };
  ctx.state.getSelection = () => targetSelection([target]);
  const point = { x: 120, y: 6 };
  const preview = new AutoLayoutCanvasPreviewStore(ctx);
  preview.setPreview({ target, kind: 'bounds' });

  for (const [level, state] of [
    ['parent', 'locked'],
    ['parent', 'hidden'],
    ['layout', 'locked'],
    ['layout', 'hidden'],
  ] as const) {
    const blockedNode = other[level];
    const { locked, visible } = blockedNode.components.appearance;
    expect(resolveAutoLayoutCanvasState(ctx, point)?.editHit?.handle.id).toBe(
      'padding:top',
    );
    expect(preview.resolve()).toHaveLength(1);
    graph.updateComponent(
      blockedNode.id,
      'appearance',
      state === 'locked' ? { locked: true } : { visible: false },
    );
    expect(
      resolveAutoLayoutCanvasState(ctx, point),
      `${level} ${state}`,
    ).toBeNull();
    expect(preview.resolve()).toEqual([]);
    const spacing = new AutoLayoutSpacingInteraction(ctx, vi.fn());
    expect(
      spacing.onPointerDown(
        new PointerEvent('pointerdown'),
        point,
        new DOMRect(),
      ),
    ).toBe(false);
    expect(spacing.activeHit).toBeNull();

    // The same parent path alone does not make an edit affect a different child.
    graph.updateComponent(other.layout.id, 'componentLayer', {
      id: componentLayerId('other-layout'),
    });
    expect(resolveAutoLayoutCanvasState(ctx, point)?.editHit?.handle.id).toBe(
      'padding:top',
    );
    expect(preview.resolve()).toHaveLength(1);
    graph.updateComponent(blockedNode.id, 'appearance', { locked, visible });
    graph.updateComponent(other.layout.id, 'componentLayer', { id: layoutId });
  }
});
