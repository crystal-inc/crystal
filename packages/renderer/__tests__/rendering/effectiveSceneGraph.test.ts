import { describe, expect, it } from 'vitest';
import {
  createStandaloneSceneGraph,
  createTestNode,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import { ComponentRegistry } from '@repo/workspace';
import {
  LocalScene,
  componentLayerId,
  resolveInstanceLayer,
  nodeSceneTarget,
  resolveSceneTarget,
} from '@repo/engine/scene';
import { drawnSceneRead } from '../../src/interactions/helpers/drawnSceneRead';
import { makeHarness } from '../interactions/_selectionHarness';
import { effectiveSceneGraph } from '../../src/rendering/helpers/effectiveSceneGraph';
import { projectedComponentIndex } from '../../src/rendering/helpers/projectedComponentIndex';

describe('effectiveSceneGraph enumeration', () => {
  it('uses the visible shared layer and its projected geometry when the preferred source is hidden', () => {
    const graph = createStandaloneSceneGraph();
    const components = new ComponentRegistry();
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    });
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    const id = componentLayerId('shared');
    const visible = createTestNode('rect', { componentLayer: { id } });
    const hidden = createTestNode('rect', { componentLayer: { id } });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(visible, variant.id);
    graph.addNode(hidden, variant.id);
    graph.addNode(instance);
    const pageId = 'page';
    components.rebuildPage(pageId, graph);
    const local = new LocalScene(graph);
    const owner = local.forOwner(Symbol('preview'));
    owner.setHidden(hidden.id, true);
    owner.overrideNode(visible.id, { transform: { x: 37 } });
    const view = effectiveSceneGraph(graph, local);
    const read = {
      pageId,
      graph: view,
      components: projectedComponentIndex(pageId, view, components),
    };
    const target = resolveInstanceLayer({
      ...read,
      instanceId: instance.id,
      layerPath: [id],
    });
    expect(target?.sourceNode.id).toBe(visible.id);
    expect(target?.worldAffine.tx).toBe(37);
    graph.destroy();
  });

  it('uses the same effective values as point reads, including previews and ghosts', () => {
    const graph = createStandaloneSceneGraph();
    const original = createNode('frame');
    const hidden = createNode('rect');
    const parent = createNode('frame');
    graph.addNode(original);
    graph.addNode(hidden);
    graph.addNode(parent);
    const local = new LocalScene(graph);
    const owner = local.forOwner(Symbol('preview'));
    owner.overrideNode(original.id, { appearance: { visible: false } });
    owner.setHidden(hidden.id, true);
    owner.reparent(original.id, parent.id);
    const ghost = createNode('frame');
    owner.addGhost(ghost, null);
    const view = effectiveSceneGraph(
      graph,
      local,
      new Map([[original.id, { x: 41 }]]),
    );
    const all = view.getAllNodes();
    expect([...all.keys()]).toEqual([original.id, parent.id, ghost.id]);
    for (const [id, node] of all) expect(node).toEqual(view.getNode(id));
    expect(all.get(original.id)?.parentId).toBe(parent.id);
    expect(all.get(original.id)?.components.transform.x).toBe(41);
    expect(all.get(original.id)?.components.appearance.visible).toBe(false);
    owner.clear();
    expect([...view.getAllNodes().keys()]).toEqual([
      original.id,
      hidden.id,
      parent.id,
    ]);
    expect(all.has(ghost.id)).toBe(true);
  });
  it('enumerates a ghost shadowing a committed ID once with owner precedence', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('frame');
    graph.addNode(node);
    const local = new LocalScene(graph);
    const a = local.forOwner('a');
    const b = local.forOwner('b');
    a.addGhost({ ...node, name: 'first' }, null);
    b.addGhost({ ...node, name: 'second' }, null);
    const view = effectiveSceneGraph(graph, local);
    expect([...view.getAllNodes().values()]).toEqual([view.getNode(node.id)]);
    expect(view.getAllNodes().get(node.id)?.name).toBe(
      view.getNode(node.id)?.name,
    );
    b.clear();
    expect(view.getAllNodes().get(node.id)?.name).toBe('first');
  });
});

describe('drawnSceneRead component and geometry identity', () => {
  it('retains the committed read when nothing is previewed', () => {
    const graph = createStandaloneSceneGraph();
    const h = makeHarness(graph);
    const components = h.ctx.state.getComponentIndex();
    const read = drawnSceneRead(h.ctx);
    expect(read.graph).toBe(graph);
    expect(read.components).toBe(components);
    graph.destroy();
  });

  it('resolves instances through their same-page previewed source, then restores the committed read', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'drawn-variant', variantAxes: [] },
    });
    const variant = {
      ...createTestNode('frame', {
        transform: { width: 100, height: 60 },
        componentVariant: { coordinates: {} },
      }),
      id: 'drawn-variant',
    };
    const instance = createTestNode('frame', {
      transform: { width: 100, height: 60 },
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
    const h = makeHarness(graph);
    const components = createTestComponentIndex(graph, 'page');
    h.ctx.state.getComponentIndex = () => components;
    const owner = h.ctx.localScene.forOwner(Symbol('source'));
    owner.overrideNode(variant.id, { transform: { width: 330 } });
    const resolved = resolveSceneTarget({
      ...drawnSceneRead(h.ctx),
      target: nodeSceneTarget(instance.id),
    });
    expect(resolved?.node.components.transform.width).toBe(330);
    expect(graph.getNode(variant.id)?.components.transform.width).toBe(100);
    owner.clear();
    expect(
      resolveSceneTarget({
        ...drawnSceneRead(h.ctx),
        target: nodeSceneTarget(instance.id),
      })?.node.components.transform.width,
    ).toBe(100);
    graph.destroy();
  });
});
