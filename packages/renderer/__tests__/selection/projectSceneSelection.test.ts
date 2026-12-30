import { describe, expect, it, vi } from 'vitest';
import {
  componentLayerId,
  resolveSceneTarget,
  sceneTargetKey,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestNode,
} from '@repo/engine/testing';
import {
  hoveredNodeId,
  instanceAwareNodeBounds,
  instanceEffectiveHitBox,
  projectSelectedTargets,
  projectSelectionEligibility,
  resolveSelectedInstanceTargets,
  resolveSelectionEditDecision,
  selectedNodeIds,
} from '../../src/selection/projectSceneSelection';
import {
  beginInteractionOps,
  drainInteractionOps,
  setInteractionCostRecording,
} from '../../src/interactions/interactionCost';

const nodeTarget = (nodeId: string): SceneTarget => ({ kind: 'node', nodeId });

describe('renderer scene selection projection', () => {
  it('rejects an ineligible mixed selection while its concrete-only view omits the layer', () => {
    const node = nodeTarget('node-a');
    const layer: SceneTarget = {
      kind: 'instance-layer',
      instanceId: 'instance-a',
      layerPath: [componentLayerId('layer-a')],
    };

    const targets = new Map<ReturnType<typeof sceneTargetKey>, SceneTarget>([
      [sceneTargetKey(node), node],
      [sceneTargetKey(layer), layer],
    ]);
    expect(
      projectSelectionEligibility(
        {
          targets,
        },
        (target) => (target.kind === 'node' ? target.nodeId : undefined),
      ),
    ).toEqual({ eligible: false, unsupportedTarget: layer });

    const sceneSelection = {
      targets,
      hoveredTarget: layer,
      dropTargetFrameId: null,
    };
    expect(selectedNodeIds(sceneSelection)).toEqual(new Set(['node-a']));
    const concreteOnly = {
      ...sceneSelection,
      targets: new Map([[sceneTargetKey(node), node]]),
    };
    expect(hoveredNodeId(concreteOnly)).toBeNull();
  });

  it('reuses unchanged selection ids and invalidates when the target map changes', () => {
    const first = nodeTarget('node-a');
    const targets = new Map([[sceneTargetKey(first), first]]);
    const selection = {
      targets,
      hoveredTarget: null,
      dropTargetFrameId: null,
    };
    const ids = selectedNodeIds(selection);
    const hovered = { ...selection, hoveredTarget: first };
    expect(hoveredNodeId(hovered)).toBe('node-a');
    expect(selectedNodeIds(hovered)).toBe(ids);

    const second = nodeTarget('node-b');
    const changed = new Map(targets);
    changed.set(sceneTargetKey(second), second);
    expect(selectedNodeIds({ ...selection, targets: changed })).toEqual(
      new Set(['node-a', 'node-b']),
    );
    expect(selectedNodeIds(selection)).toBe(ids);
  });

  it('projects ordinary properties directly and keeps effective instance geometry', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('rect'), id: 'ordinary' });
    const set = {
      ...createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      }),
      id: 'set',
    };
    const variant = {
      ...createTestNode('frame', {
        componentVariant: { coordinates: {} },
        transform: { width: 240, height: 120 },
      }),
      id: 'variant',
    };
    const instance = {
      ...createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
        transform: { width: 100, height: 60 },
      }),
      id: 'instance',
    };
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
    const components = createTestComponentIndex(graph, 'page');
    const read = { pageId: 'page', graph, components };
    const ordinary = nodeTarget('ordinary');
    const root = nodeTarget('instance');
    const missing = nodeTarget('missing');
    const selection = {
      targets: new Map(
        [ordinary, root, missing].map((target) => [
          sceneTargetKey(target),
          target,
        ]),
      ),
      hoveredTarget: null,
      dropTargetFrameId: null,
    };
    const getNode = vi.spyOn(graph, 'getNode');
    const onlyOrdinary = projectSelectedTargets(
      {
        ...selection,
        targets: new Map([[sceneTargetKey(ordinary), ordinary]]),
      },
      read,
    );
    expect(onlyOrdinary.resolvedInstances).toEqual([]);
    expect(onlyOrdinary.contexts.map(({ node }) => node.id)).toEqual([
      'ordinary',
    ]);
    expect(getNode).toHaveBeenCalledTimes(1);
    getNode.mockRestore();

    const hitBox = instanceEffectiveHitBox(read);
    setInteractionCostRecording(true);
    try {
      beginInteractionOps();
      expect(hitBox('ordinary')).toBeNull();
      expect(drainInteractionOps().resolveSceneTarget ?? 0).toBe(0);

      beginInteractionOps();
      expect(hitBox('instance')?.node.components.transform.width).toBe(240);
      expect(drainInteractionOps().resolveSceneTarget).toBe(1);
    } finally {
      setInteractionCostRecording(false);
    }

    const projected = projectSelectedTargets(selection, read);
    const expectedRoot = resolveSceneTarget({ ...read, target: root });
    expect(projected.contexts.map(({ target }) => target)).toEqual([
      ordinary,
      root,
    ]);
    expect(projected.contexts[1]?.node).toEqual(expectedRoot?.node);
    expect(projected.contexts[1]?.node.components.transform.width).toBe(240);
    expect(projected.resolvedInstances).toEqual([expectedRoot]);
    expect(resolveSelectedInstanceTargets(selection, read)).toEqual([
      expectedRoot,
    ]);
  });
});

describe('resolveSelectionEditDecision', () => {
  it('refuses a command on a layer inside a locked frame unless it edits only the lock', () => {
    const graph = createStandaloneSceneGraph();
    graph.addNode({ ...createTestNode('frame'), id: 'frame' });
    graph.addNode({ ...createTestNode('rect'), id: 'child' }, 'frame');
    const read = {
      pageId: 'page',
      graph,
      components: createTestComponentIndex(graph),
    };
    const target = nodeTarget('child');
    const selection = { targets: new Map([[sceneTargetKey(target), target]]) };

    expect(resolveSelectionEditDecision(selection, read)).toEqual({
      enabled: true,
    });
    graph.updateComponent('frame', 'appearance', { locked: true });
    // A nudge, a delete: any command from the canvas leaves it alone.
    expect(resolveSelectionEditDecision(selection, read)).toEqual({
      enabled: false,
      reason: 'locked',
    });
    expect(resolveSelectionEditDecision(selection, read, false, true)).toEqual({
      enabled: true,
    });
  });
});

it('reuses the instance check row only for an unmodified native reader', () => {
  const graph = createStandaloneSceneGraph();
  const node = createTestNode('rect');
  graph.addNode(node);
  const input = {
    pageId: 'page',
    graph,
    components: createTestComponentIndex(graph),
  };
  const measure = vi.fn(() => ({ x: 0, y: 0, width: 1, height: 1 }));
  instanceAwareNodeBounds(input, measure)(node.id);
  expect(measure).toHaveBeenLastCalledWith(node.id, graph.getNode(node.id));
  const read = vi.spyOn(graph, 'getNode');
  try {
    instanceAwareNodeBounds(input, measure)(node.id);
    expect(measure).toHaveBeenLastCalledWith(node.id, undefined);
  } finally {
    read.mockRestore();
    graph.destroy();
  }
});
