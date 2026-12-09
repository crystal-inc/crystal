import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import type { Fill } from '@repo/paint';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { stripCollectionItemIds } from '../_legacyCollectionRows';

function fill(r: number, referenceId?: string): Fill {
  return {
    paint: { type: 'solid', color: { r, g: 0, b: 0, a: 1 } },
    opacity: 1,
    visible: true,
    ...(referenceId !== undefined ? { referenceId } : {}),
  };
}

function graphOn(doc: Y.Doc): SceneGraph {
  return new SceneGraph(doc, doc.getMap<Y.Map<unknown>>('nodes'), {
    kind: 'test',
  });
}

/** Two replicas of one document, in sync. */
function replicas(fills: Fill[]) {
  const a = new Y.Doc();
  const b = new Y.Doc();
  const graphA = graphOn(a);
  const node = createNode('rect', {
    transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
  });
  node.components.fills = { fills };
  graphA.addNode(node);
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  return { a, b, graphA, graphB: graphOn(b), nodeId: node.id };
}

function sync(a: Y.Doc, b: Y.Doc): void {
  const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
  const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
  Y.applyUpdate(b, fromA);
  Y.applyUpdate(a, fromB);
}

const fillsOf = (graph: SceneGraph, nodeId: string) =>
  graph.getNode(nodeId)!.components.fills!.fills;

describe('collection item identity', () => {
  it('mints an id for every item written without one, and keeps an id it is given', () => {
    const { graphA, nodeId } = replicas([fill(0.1, 'kept'), fill(0.2)]);
    const [first, second] = fillsOf(graphA, nodeId);
    expect(first!.referenceId).toBe('kept');
    expect(second!.referenceId).toEqual(expect.any(String));
    expect(second!.referenceId).not.toBe('kept');

    const inserted = graphA.insertCollectionItem(nodeId, 'fills', fill(0.3));
    expect(inserted).toEqual(expect.any(String));
    expect(fillsOf(graphA, nodeId)[2]!.referenceId).toBe(inserted);
  });

  it('re-mints an id a sibling already uses, on insert and on replace', () => {
    const { graphA, nodeId } = replicas([fill(0.1, 'dup')]);
    const inserted = graphA.insertCollectionItem(
      nodeId,
      'fills',
      fill(0.2, 'dup'),
    );
    expect(inserted).not.toBe('dup');

    graphA.replaceCollectionItems(nodeId, 'fills', [
      fill(0.4, 'x'),
      fill(0.5, 'x'),
    ]);
    const ids = fillsOf(graphA, nodeId).map((item) => item.referenceId);
    expect(ids[0]).toBe('x');
    expect(new Set(ids).size).toBe(2);
  });

  it('never lets a patch change or clear an id', () => {
    const { graphA, nodeId } = replicas([fill(0.1, 'id-1')]);
    graphA.updateCollectionItem(nodeId, 'fills', 'id-1', {
      referenceId: 'other',
      opacity: 0.5,
    });
    graphA.clearCollectionItemField(nodeId, 'fills', 'id-1', 'referenceId');
    expect(fillsOf(graphA, nodeId)).toMatchObject([
      { referenceId: 'id-1', opacity: 0.5 },
    ]);
  });

  it('a concurrent insert before the item does not redirect an update to a neighbour', () => {
    const { a, b, graphA, graphB, nodeId } = replicas([
      fill(0.1, 'first'),
      fill(0.2, 'second'),
    ]);

    graphA.insertCollectionItem(nodeId, 'fills', fill(0.9, 'new'), 0);
    graphB.updateCollectionItem(nodeId, 'fills', 'second', { opacity: 0.25 });
    sync(a, b);

    for (const graph of [graphA, graphB]) {
      const items = fillsOf(graph, nodeId);
      expect(items.map((item) => item.referenceId)).toEqual([
        'new',
        'first',
        'second',
      ]);
      expect(items.map((item) => item.opacity)).toEqual([1, 1, 0.25]);
    }
  });

  it('a concurrent removal of a sibling does not redirect an update or a removal', () => {
    const { a, b, graphA, graphB, nodeId } = replicas([
      fill(0.1, 'first'),
      fill(0.2, 'second'),
      fill(0.3, 'third'),
    ]);

    graphA.removeCollectionItem(nodeId, 'fills', 'first');
    graphB.updateCollectionItem(nodeId, 'fills', 'third', { visible: false });
    graphB.removeCollectionItem(nodeId, 'fills', 'second');
    sync(a, b);

    for (const graph of [graphA, graphB]) {
      expect(fillsOf(graph, nodeId)).toMatchObject([
        { referenceId: 'third', visible: false },
      ]);
    }
  });

  it('reads a legacy document exactly as stored: same values, same order, no invented id', () => {
    const { graphA, nodeId } = replicas([fill(0.1), fill(0.2), fill(0.3)]);
    stripCollectionItemIds(graphA, nodeId, 'fills');

    expect(fillsOf(graphA, nodeId)).toEqual([fill(0.1), fill(0.2), fill(0.3)]);
    expect(
      graphA.getCollectionItem(nodeId, 'fills', 'anything'),
    ).toBeUndefined();
  });

  it('stamps a legacy row on its first write and leaves its siblings unstamped', () => {
    const { graphA, nodeId } = replicas([fill(0.1), fill(0.2)]);
    stripCollectionItemIds(graphA, nodeId, 'fills');

    expect(graphA.ensureCollectionItemId(nodeId, 'fills', 1, 'chosen')).toBe(
      'chosen',
    );
    graphA.updateCollectionItem(nodeId, 'fills', 'chosen', { opacity: 0.5 });

    expect(fillsOf(graphA, nodeId)).toEqual([
      fill(0.1),
      { ...fill(0.2, 'chosen'), opacity: 0.5 },
    ]);
    // Already stamped: the row answers its own id, whatever is preferred.
    expect(graphA.ensureCollectionItemId(nodeId, 'fills', 1, 'other')).toBe(
      'chosen',
    );
    expect(graphA.ensureCollectionItemId(nodeId, 'fills', 5)).toBeUndefined();
  });

  it('two replicas that first touch the same legacy row concurrently derive the same id', () => {
    const { a, b, graphA, graphB, nodeId } = replicas([fill(0.1), fill(0.2)]);
    stripCollectionItemIds(graphA, nodeId, 'fills');
    sync(a, b);

    const idA = graphA.ensureCollectionItemId(nodeId, 'fills', 1)!;
    graphA.updateCollectionItem(nodeId, 'fills', idA, { opacity: 0.5 });
    const idB = graphB.ensureCollectionItemId(nodeId, 'fills', 1)!;
    graphB.updateCollectionItem(nodeId, 'fills', idB, { visible: false });
    expect(idA).toBe(idB);
    sync(a, b);

    for (const graph of [graphA, graphB]) {
      const items = fillsOf(graph, nodeId);
      expect(items[0]!.referenceId).toBeUndefined();
      expect(items[1]).toMatchObject({
        referenceId: idA,
        opacity: 0.5,
        visible: false,
      });
    }
  });

  it('resolving an already-stamped row is a pure read — no transaction', () => {
    const { a, graphA, nodeId } = replicas([fill(0.1, 'id-1')]);
    let transactions = 0;
    a.on('afterTransaction', () => transactions++);
    expect(graphA.ensureCollectionItemId(nodeId, 'fills', 0)).toBe('id-1');
    expect(transactions).toBe(0);
  });
});
