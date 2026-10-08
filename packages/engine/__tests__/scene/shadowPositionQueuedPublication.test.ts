import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode } from '../../src/nodes/types';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  SYS_NAME,
  SYS_PARENT_ID,
  TRANSFORM_BASIS,
  TRANSFORM_WIDTH,
} from '../../src/scene/keys';

describe('position publication with queued canonical writes', () => {
  it.each([
    [TRANSFORM_BASIS, { rotation: 31, skew: -12 }],
    [TRANSFORM_WIDTH, 231],
    [SYS_NAME, 'queued rename'],
    ['appearance:opacity', 0.37],
  ])(
    'publishes the current canonical node when a preceding deep observer sets %s',
    (key, value) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const node = createNode('rect');
      let armed = false;
      let reentryCount = 0;
      // Register before SceneGraph so the additional transaction is already
      // queued when Graph receives the original event containing only x/y keys.
      const precedingObserver = () => {
        if (!armed) return;
        armed = false;
        reentryCount++;
        doc.transact(() => nodes.get(node.id)!.set(key, value));
      };
      nodes.observeDeep(precedingObserver);
      const graph = new SceneGraph(doc, nodes, Symbol('queued-position'));
      graph.addNode(node);
      graph.getRecentChangedNodeIds();
      const beforeEpoch = graph.getNonPositionVersion();
      const publications: Array<{
        node: BaseNode | undefined;
        canonical: BaseNode | null;
        precision: boolean | undefined;
        epoch: number;
      }> = [];
      const unsubscribe = graph.subscribeNode(node.id, (published) => {
        publications.push({
          node: published,
          canonical: rebuildShadow(nodes.get(node.id)!),
          precision: graph.getRecentNodeChanges().get(node.id)?.positionOnly,
          epoch: graph.getNonPositionVersion(),
        });
      });
      try {
        armed = true;
        doc.transact(() => {
          nodes.get(node.id)!.set('transform:x', 17);
          nodes.get(node.id)!.set('transform:y', -0);
        });
        expect(reentryCount).toBe(1);
        expect(publications).toHaveLength(2);
        const first = publications[0]!;
        expect(first.node).toEqual(first.canonical);
        expect(Object.is(first.node?.components.transform.y, -0)).toBe(true);
        expect(first.precision).toBe(false);
        expect(first.epoch).toBe(beforeEpoch + 1);
        expect(graph.getNode(node.id)).toEqual(
          rebuildShadow(nodes.get(node.id)!),
        );
      } finally {
        unsubscribe();
        graph.destroy();
        nodes.unobserveDeep(precedingObserver);
        doc.destroy();
      }
    },
  );
  it.each(['between parents', 'from root', 'to root'] as const)(
    'invalidates both hierarchy projections for a queued parent move %s',
    (movement) => {
      const doc = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const parentA = createNode('frame');
      const parentB = createNode('frame');
      const node = createNode('rect');
      const previousParent = movement === 'from root' ? null : parentA.id;
      const nextParent = movement === 'to root' ? null : parentB.id;
      let armed = false;
      let reentryCount = 0;
      const precedingObserver = () => {
        if (!armed) return;
        armed = false;
        reentryCount++;
        doc.transact(() => nodes.get(node.id)!.set(SYS_PARENT_ID, nextParent));
      };
      nodes.observeDeep(precedingObserver);
      const graph = new SceneGraph(doc, nodes, Symbol('queued-parent'));
      graph.addNode(parentA);
      graph.addNode(parentB);
      graph.addNode(node, previousParent);
      graph.getRecentChangedNodeIds();
      // Prewarm every hierarchy projection before the queued move.
      graph.getChildIds(parentA.id);
      graph.getChildIds(parentB.id);
      graph.getRootIds();
      const beforeEpoch = graph.getStructuralVersion();
      const reparentings: Array<[string, string | null, string | null]> = [];
      graph.setHooks({
        onNodeReparented: (id, previousParentId, parentId) => {
          reparentings.push([id, previousParentId, parentId]);
        },
      });
      const publications: Array<{
        node: BaseNode | undefined;
        canonical: BaseNode | null;
        childrenA: readonly string[];
        childrenB: readonly string[];
        roots: readonly string[];
        epoch: number;
        reparentingCount: number;
      }> = [];
      const unsubscribe = graph.subscribeNode(node.id, (published) => {
        publications.push({
          node: published,
          canonical: rebuildShadow(nodes.get(node.id)!),
          childrenA: graph.getChildIds(parentA.id),
          childrenB: graph.getChildIds(parentB.id),
          roots: graph.getRootIds(),
          epoch: graph.getStructuralVersion(),
          reparentingCount: reparentings.length,
        });
      });
      try {
        armed = true;
        nodes.get(node.id)!.set('transform:x', 17);
        expect(reentryCount).toBe(1);
        expect(publications).toHaveLength(2);
        const first = publications[0]!;
        expect(first.node).toEqual(first.canonical);
        expect(first.childrenA).toEqual([]);
        expect(first.childrenB).toEqual(nextParent === null ? [] : [node.id]);
        const expectedRoots = new Set([
          parentA.id,
          parentB.id,
          ...(nextParent === null ? [node.id] : []),
        ]);
        expect(new Set(first.roots)).toEqual(expectedRoots);
        expect(first.epoch).toBe(beforeEpoch + 1);
        expect(first.reparentingCount).toBe(1);
        expect(reparentings).toEqual([[node.id, previousParent, nextParent]]);
        expect(graph.getChildIds(parentA.id)).toEqual([]);
        expect(graph.getChildIds(parentB.id)).toEqual(
          nextParent === null ? [] : [node.id],
        );
        expect(new Set(graph.getRootIds())).toEqual(expectedRoots);
        expect(graph.getNode(node.id)).toEqual(
          rebuildShadow(nodes.get(node.id)!),
        );
        // An ordinary mixed parent/XY transaction already has a reparent record;
        // reconciling the same actual endpoints must not duplicate its callback.
        doc.transact(() => {
          nodes.get(node.id)!.set(SYS_PARENT_ID, previousParent);
          nodes.get(node.id)!.set('transform:x', 29);
        });
        expect(reparentings).toEqual([
          [node.id, previousParent, nextParent],
          [node.id, nextParent, previousParent],
        ]);
        expect(graph.getNode(node.id)).toEqual(
          rebuildShadow(nodes.get(node.id)!),
        );
      } finally {
        unsubscribe();
        graph.destroy();
        nodes.unobserveDeep(precedingObserver);
        doc.destroy();
      }
    },
  );
});
