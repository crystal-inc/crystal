import { afterEach, describe, expect, it } from 'vitest';
import { setIdGenerator } from '@repo/shared';
import { createStandaloneSceneGraph, createTestNode } from '../../src/testing';
import {
  insertionPointsAfter,
  prepareDuplicateForest,
  prepareDuplicateForestSteps,
  type DuplicateForestPlacement,
  type PreparedDuplicateForest,
} from '../../src/operations';
import type { SceneGraph } from '../../src/scene/SceneGraph';

let counter = 0;
function resetIds(prefix: string): void {
  counter = 0;
  setIdGenerator(() => `${prefix}${++counter}`);
}
afterEach(() => resetIds('x'));

/** Two frames of rects plus loose roots, all at the page root. */
function seed(): SceneGraph {
  const graph = createStandaloneSceneGraph();
  graph.batchUpdate(() => {
    for (let f = 0; f < 2; f++) {
      graph.addNode({ ...createTestNode('frame'), id: `f${f}` });
      for (let r = 0; r < 5; r++)
        graph.addNode({ ...createTestNode('rect'), id: `f${f}r${r}` }, `f${f}`);
    }
    for (let r = 0; r < 4; r++)
      graph.addNode({ ...createTestNode('ellipse'), id: `loose${r}` });
  });
  return graph;
}

function prepared(graph: SceneGraph, ids: readonly string[]) {
  resetIds('copy');
  const result = prepareDuplicateForest(graph, ids);
  if (!result.ok) throw new Error(result.error.kind);
  return result.prepared;
}

function afterOriginals(
  graph: SceneGraph,
  forest: PreparedDuplicateForest,
): DuplicateForestPlacement {
  const roots = forest.rootsInInsertionOrder;
  const points = insertionPointsAfter(
    graph,
    roots.map((root) => root.anchorId),
  );
  return new Map(roots.map((root, i) => [root.resultId, points[i]!]));
}

/** Everything a reader sees of a page, apart from fractional index strings. */
function dump(graph: SceneGraph) {
  const nodes = [...graph.getAllNodes().values()]
    .map((node) => ({
      id: node.id,
      parentId: node.parentId,
      name: node.name,
      children: [...graph.getChildIds(node.id)],
      components: JSON.stringify(node.components),
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
  return { roots: [...graph.getRootIds()], nodes };
}

describe('duplicate forest written in slices', () => {
  it('lands what one batch lands, one batch per slice', () => {
    const ids = ['loose3', 'f1', 'loose0', 'f0'];
    const whole = seed();
    const wholeForest = prepared(whole, ids);
    const wholeResult = wholeForest.materialize(
      whole,
      afterOriginals(whole, wholeForest),
    );

    const sliced = seed();
    const slicedForest = prepared(sliced, ids);
    const started = slicedForest.beginMaterialize(
      sliced,
      afterOriginals(sliced, slicedForest),
    );
    if (!started.ok) throw new Error(started.error.kind);
    let batches = 0;
    const stop = sliced.subscribeAll(() => {
      batches += 1;
    });
    let slices = 0;
    // One node per slice: `more()` answers false straight away.
    while (started.writer.writeSlice(() => false)) slices += 1;
    slices += 1;
    stop();

    expect(wholeResult.ok && wholeResult.rootIds).toEqual(
      started.writer.rootIds,
    );
    expect(dump(sliced)).toEqual(dump(whole));
    expect(slices).toBe(slicedForest.nodeIds.length);
    expect(batches).toBe(slices);
    expect(started.writer.writeSlice(() => true)).toBe(false);
  });

  it('leaves out copies whose parent was removed between slices', () => {
    const graph = seed();
    const forest = prepared(graph, ['f0r0', 'f0r1', 'f1']);
    const started = forest.beginMaterialize(graph, new Map());
    if (!started.ok) throw new Error(started.error.kind);
    started.writer.writeSlice(() => false);
    // A peer deletes the copies' destination, then the copied frame.
    graph.removeNode('f0');
    while (started.writer.writeSlice(() => false)) {
      const frameCopy = forest.roots.find((root) => root.sourceId === 'f1');
      if (graph.getNode(frameCopy!.resultId))
        graph.removeNode(frameCopy!.resultId);
    }
    const copies = forest.nodeIds.filter((id) => graph.getNode(id));
    expect(copies).toEqual([]);
    // Nothing left to select: no copied root is reported.
    expect(started.writer.rootIds).toEqual([]);
    expect(graph.getRootIds()).toEqual([
      'f1',
      'loose0',
      'loose1',
      'loose2',
      'loose3',
    ]);
  });

  it('reports only the copied roots that landed when a destination goes between slices', () => {
    const graph = seed();
    const forest = prepared(graph, ['f0r0', 'loose0']);
    const started = forest.beginMaterialize(graph, new Map());
    if (!started.ok) throw new Error(started.error.kind);
    const [inFrame, loose] = forest.roots.map((root) => root.resultId);
    // A peer removes the destination of the first copy before it is written.
    graph.removeNode('f0');
    while (started.writer.writeSlice(() => false));
    expect(graph.getNode(inFrame!)).toBeUndefined();
    expect(started.writer.rootIds).toEqual([loose]);
  });

  it('is consumed by beginning: a second write is refused', () => {
    const graph = seed();
    const forest = prepared(graph, ['f0']);
    expect(forest.beginMaterialize(graph, new Map()).ok).toBe(true);
    expect(forest.materialize(graph, new Map())).toEqual({
      ok: false,
      error: { kind: 'already-materialized' },
    });
  });

  it('prepares step by step what one call prepares, one step per root', () => {
    const ids = ['f1', 'loose2', 'f0'];
    const graph = seed();
    const once = prepared(graph, ids);

    resetIds('copy');
    const steps = prepareDuplicateForestSteps(graph, ids);
    let suspended = 0;
    let next = steps.next();
    while (!next.done) {
      suspended += 1;
      next = steps.next();
    }
    expect(suspended).toBe(ids.length);
    if (!next.value.ok) throw new Error(next.value.error.kind);
    expect(next.value.prepared.nodeIds).toEqual(once.nodeIds);
    expect(next.value.prepared.roots).toEqual(once.roots);
  });
});
