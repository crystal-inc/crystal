import { describe, expect, it } from 'vitest';
import {
  createInstanceNode,
  createNode,
  type BaseNode,
} from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { detachInstanceInPlace } from '@repo/engine/operations';
import type { SceneGraph } from '@repo/engine/scene';
import { componentSourceConsumers } from '../../../src/systems/sceneGeometry/componentSourceConsumers';
import { canonicalDump, fullBulkDump } from '../../render-core/delta/_poolDump';
import { createStagingHarness, type StagingHarness } from './_stagingHarness';

/**
 * A component set that arrives with a landing stages with it: nothing shown
 * can draw from a set that did not exist, so the set and the instances that
 * draw from it reveal in the same step. A set something shown already draws
 * from, and anything arriving inside an existing set, stays on the ordinary
 * path.
 */
function harness(graph: SceneGraph, threshold = 10): StagingHarness {
  const components = createTestComponentIndex(graph);
  return createStagingHarness(graph, {
    threshold,
    host: {
      getComponentConsumers: (setIds) =>
        componentSourceConsumers({ pageId: 'page', graph, components }, setIds),
    },
  });
}

/** A set of one variant holding `count` rects; returns the set and variant ids. */
function addSet(graph: SceneGraph, count: number, id = 'set') {
  graph.addNode({
    ...createNode('frame', {
      transform: { x: 2000, y: 0, width: 400, height: 400 },
      componentSet: { defaultVariantId: `${id}-variant`, variantAxes: [] },
    }),
    id,
  });
  graph.addNode(
    {
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
        componentVariant: { coordinates: {} },
      }),
      id: `${id}-variant`,
    },
    id,
  );
  for (let i = 0; i < count; i += 1)
    graph.addNode(
      createNode('rect', { transform: { x: i, y: 0, width: 4, height: 4 } }),
      `${id}-variant`,
    );
  return { set: id, variant: `${id}-variant` };
}

function addPage(
  graph: SceneGraph,
  source: { set: string; variant: string },
  instances: number,
): string {
  const page = createNode('frame', {
    transform: { x: 0, y: 0, width: 1000, height: 1000 },
    children: { clipContent: false },
  });
  graph.addNode(page);
  for (let i = 0; i < instances; i += 1)
    graph.addNode(
      createInstanceNode({
        transform: { x: i * 10, y: 0, width: 300, height: 300, rotation: 0 },
        componentSetId: source.set,
        variantId: source.variant,
      }),
      page.id,
    );
  return page.id;
}

function onWire(h: StagingHarness, id: string): boolean {
  const interned = h.serializer.internedId(id);
  return interned !== undefined && h.pool.get(interned) !== undefined;
}

function visible(h: StagingHarness, id: string): boolean | undefined {
  const interned = h.serializer.internedId(id);
  return interned === undefined ? undefined : h.pool.get(interned)?.visible;
}

describe('staging component sets that arrive with a landing', () => {
  it('stages a new set with the instances drawing from it and reveals them together', () => {
    const graph = createStandaloneSceneGraph();
    const h = harness(graph);
    const source = addSet(graph, 30);
    const page = addPage(graph, source, 20);
    h.frame();
    expect(h.staging.isStaged(source.set)).toBe(true);
    expect(h.staging.isStaged(page)).toBe(true);
    const revealedTogether: string[][] = [];
    h.staging.onRevealed((roots) => revealedTogether.push([...roots]));
    h.settle();
    expect(revealedTogether).toHaveLength(1);
    expect(revealedTogether[0]!.sort()).toEqual([page, source.set].sort());
    expect(visible(h, source.set)).toBe(true);
    expect(visible(h, page)).toBe(true);
    expect(canonicalDump(h.pool, h.serializer, graph)).toEqual(
      fullBulkDump(graph),
    );
    h.dispose();
  });

  it('sends the set before the instances that draw from it', () => {
    const graph = createStandaloneSceneGraph();
    const h = harness(graph);
    const source = addSet(graph, 30);
    const page = addPage(graph, source, 20);
    const instances = graph.getChildIds(page);
    let setFirst = true;
    for (let i = 0; i < 400 && h.staging.hasLandings(); i += 1) {
      h.frame();
      if (instances.some((id) => onWire(h, id)) && !onWire(h, source.variant))
        setFirst = false;
    }
    expect(setFirst).toBe(true);
    h.dispose();
  });

  it('leaves a set something shown already draws from on the ordinary path', () => {
    const graph = createStandaloneSceneGraph();
    const shown = createInstanceNode({
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
      componentSetId: 'set',
      variantId: 'set-variant',
    });
    graph.addNode(shown);
    const h = harness(graph);
    h.frame();
    expect(onWire(h, shown.id)).toBe(true);
    // The set it names arrives (a redo of its deletion, say).
    const source = addSet(graph, 30);
    h.frame();
    expect(h.staging.isStaged(source.set)).toBe(false);
    expect(visible(h, source.set)).toBe(true);
    h.dispose();
  });

  it('leaves an arrival inside an existing set on the ordinary path', () => {
    const graph = createStandaloneSceneGraph();
    const source = addSet(graph, 1);
    const h = harness(graph);
    h.frame();
    const inner = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      children: { clipContent: false },
    });
    graph.addNode(inner, source.variant);
    for (let i = 0; i < 40; i += 1)
      graph.addNode(
        createNode('rect', { transform: { x: i, y: 0, width: 2, height: 2 } }),
        inner.id,
      );
    h.frame();
    expect(h.staging.isStaged(inner.id)).toBe(false);
    expect(visible(h, inner.id)).toBe(true);
    h.dispose();
  });

  it('shows a staged set at once when something shown starts drawing from it', () => {
    const graph = createStandaloneSceneGraph();
    const shown: BaseNode = createInstanceNode({
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
      componentSetId: 'elsewhere',
      variantId: 'elsewhere-variant',
    });
    graph.addNode(shown);
    const h = harness(graph);
    h.frame();
    const source = addSet(graph, 30);
    h.frame();
    expect(h.staging.isStaged(source.set)).toBe(true);
    graph.updateComponent(shown.id, 'instance', {
      componentSetId: source.set,
      variantId: source.variant,
    });
    h.frame();
    expect(h.staging.isStaged(source.set)).toBe(false);
    h.frame();
    expect(visible(h, source.set)).toBe(true);
    h.dispose();
  });
  it('never stages the children of an instance detached in place', () => {
    const graph = createStandaloneSceneGraph();
    const source = addSet(graph, 30);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
      componentSetId: source.set,
      variantId: source.variant,
    });
    graph.addNode(instance);
    const h = harness(graph);
    h.frame();
    expect(
      detachInstanceInPlace({
        instancePageId: 'page',
        instanceGraph: graph,
        components: createTestComponentIndex(graph, 'page'),
        instanceId: instance.id,
      }),
    ).toBeNull();
    h.frame();
    expect(h.staging.hasLandings()).toBe(false);
    expect(canonicalDump(h.pool, h.serializer, graph)).toEqual(
      fullBulkDump(graph),
    );
    h.dispose();
  });

  it('never stages new children of a parent that lost its instance in the same frame', () => {
    const graph = createStandaloneSceneGraph();
    const source = addSet(graph, 1);
    const instance = createInstanceNode({
      transform: { x: 0, y: 0, width: 300, height: 300, rotation: 0 },
      componentSetId: source.set,
      variantId: source.variant,
    });
    graph.addNode(instance);
    const h = harness(graph);
    h.frame();
    graph.batchUpdate(() => {
      graph.removeComponent(instance.id, 'instance');
      for (let i = 0; i < 40; i += 1)
        graph.addNode(
          createNode('rect', {
            transform: { x: i, y: 0, width: 2, height: 2 },
          }),
          instance.id,
        );
    });
    h.frame();
    expect(h.staging.hasLandings()).toBe(false);
    expect(canonicalDump(h.pool, h.serializer, graph)).toEqual(
      fullBulkDump(graph),
    );
    h.dispose();
  });
});
