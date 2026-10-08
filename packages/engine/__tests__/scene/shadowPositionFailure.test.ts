import * as Y from 'yjs';
import { describe, it, expect } from 'vitest';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';
import { rebuildShadow } from '../../src/scene/shadow';
import { SceneSchemaError } from '../../src/scene/errors';
import { scanEvents, type ObserverBatch } from '../../src/scene/observerBatch';

describe('XY source witness failure recovery', () => {
  it('keeps canonical rejection after a rejected basis write then a separate XY edit', () => {
    const doc = new Y.Doc(),
      nodes = doc.getMap<Y.Map<unknown>>('nodes'),
      graph = new SceneGraph(doc, nodes, Symbol('independent-xy-review'));
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    try {
      const raw = nodes.get(node.id)!,
        previous = graph.getNode(node.id);
      // Observer exceptions do not roll back Yjs canonical writes.
      expect(() =>
        raw.set('transform:basis', { rotation: 0, skew: 90 }),
      ).toThrow(SceneSchemaError);
      expect(() => rebuildShadow(raw)).toThrow(SceneSchemaError);
      expect(graph.getNode(node.id)).toBe(previous);
      // Old normal transform shadow decode rejects current malformed basis again.
      // A new XY witness must not treat the last valid shadow as current proof.
      expect(() =>
        doc.transact(() => {
          raw.set('transform:x', 17);
          raw.set('transform:y', 23);
        }),
      ).toThrow(SceneSchemaError);
      expect(graph.getNode(node.id)).toBe(previous);
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });
  it('does not certify nested transform cell mutations as direct x/y-only', () => {
    const doc = new Y.Doc(),
      nodes = doc.getMap<Y.Map<unknown>>('nodes'),
      raw = new Y.Map<unknown>(),
      basis = new Y.Map<unknown>();
    let batch: ObserverBatch | undefined;
    try {
      doc.transact(() => {
        nodes.set('shape', raw);
        raw.set('transform:basis', basis);
        basis.set('rotation', 0);
        basis.set('skew', 0);
      });
      nodes.observeDeep((events) => {
        batch = scanEvents(events, nodes, new Map());
      });
      doc.transact(() => {
        raw.set('transform:x', 17);
        basis.set('rotation', 45);
      });
      expect(batch?.nodeChanges.get('shape')?.touched).toEqual(
        new Set(['transform']),
      );
      expect(batch?.nodeChanges.get('shape')?.positionOnly).not.toBe(true);
    } finally {
      doc.destroy();
    }
  });
  it('decodes geometry skipped by a failed multi-node batch and denies renderer position precision', () => {
    const doc = new Y.Doc(),
      nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('recovery'));
    const a = createNode('rect'),
      b = createNode('rect');
    graph.addNode(a);
    graph.addNode(b);
    graph.getRecentChangedNodeIds();
    try {
      expect(() =>
        doc.transact(() => {
          nodes.get(a.id)!.set('transform:basis', { rotation: 0, skew: 90 });
          nodes.get(b.id)!.set('transform:width', 231);
        }),
      ).toThrow(SceneSchemaError);
      expect(graph.getNode(b.id)?.components.transform.width).not.toBe(231);
      let fullPublication = false;
      const unsubscribe = graph.subscribeAll((_ids, batch) => {
        fullPublication = !batch.transformOnly;
      });
      const nonPositionEpoch = graph.getNonPositionVersion();
      nodes.get(b.id)!.set('transform:x', 17);
      expect(graph.getNonPositionVersion()).toBe(nonPositionEpoch + 1);
      expect(graph.getNode(b.id)).toEqual(rebuildShadow(nodes.get(b.id)!));
      expect(graph.getNode(b.id)?.components.transform.width).toBe(231);
      expect(fullPublication).toBe(false);
      expect(graph.getRecentTouchedComponents().get(b.id)).toEqual(
        new Set(['transform']),
      );
      expect(graph.getRecentTransformPositionOnly().get(b.id)).toBe(false);
      expect(graph.getRecentChangedNodeIds().has(b.id)).toBe(true);
      unsubscribe();
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it('does not reuse an old identity after a canonical decode returns null', () => {
    const doc = new Y.Doc(),
      nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('null-recovery'));
    const node = createNode('rect');
    graph.addNode(node);
    try {
      const raw = nodes.get(node.id)!,
        previous = graph.getNode(node.id);
      raw.delete('sys:id');
      expect(graph.getNode(node.id)).toBe(previous);
      raw.set('transform:x', 17);
      expect(graph.getNode(node.id)).toBe(previous);
      raw.set('sys:id', node.id);
      // Preserve existing touched-component recovery: an identity-only edit
      // does not recover previously skipped geometry or invent lifecycle hooks.
      expect(graph.getNode(node.id)?.components.transform.x).toBe(0);
      const nonPositionEpoch = graph.getNonPositionVersion();
      raw.set('transform:x', 23);
      expect(graph.getNonPositionVersion()).toBe(nonPositionEpoch + 1);
      expect(graph.getNode(node.id)).toEqual(rebuildShadow(raw));
      expect(graph.getRecentTransformPositionOnly().get(node.id)).not.toBe(
        true,
      );
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it('does not reuse rejected canonical geometry inside the next live transaction', () => {
    const doc = new Y.Doc(),
      nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('live-recovery'));
    const node = createNode('rect');
    graph.addNode(node);
    try {
      expect(() =>
        nodes.get(node.id)!.set('transform:basis', { rotation: 0, skew: 90 }),
      ).toThrow(SceneSchemaError);
      expect(() =>
        doc.transact(() => {
          graph.getNode(node.id);
        }),
      ).toThrow(SceneSchemaError);
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });

  it('requires fresh full hydration before restoring precise publication', () => {
    const doc = new Y.Doc(),
      nodes = doc.getMap<Y.Map<unknown>>('nodes');
    const graph = new SceneGraph(doc, nodes, Symbol('repair'));
    const node = createNode('rect');
    graph.addNode(node);
    try {
      const raw = nodes.get(node.id)!;
      expect(() =>
        raw.set('transform:basis', { rotation: 0, skew: 90 }),
      ).toThrow(SceneSchemaError);
      raw.set('transform:basis', { rotation: 19, skew: 12 });
      graph.getRecentChangedNodeIds();
      raw.set('transform:x', 17);
      expect(graph.getNode(node.id)).toEqual(rebuildShadow(raw));
      expect(graph.getRecentTouchedComponents().get(node.id)).toEqual(
        new Set(['transform']),
      );
      expect(graph.getRecentTransformPositionOnly().get(node.id)).toBe(false);
      const rehydrated = new SceneGraph(doc, nodes, Symbol('rehydrated'));
      try {
        raw.set('transform:x', 23);
        expect(rehydrated.getNode(node.id)).toEqual(rebuildShadow(raw));
        expect(rehydrated.getRecentTransformPositionOnly().get(node.id)).toBe(
          true,
        );
      } finally {
        rehydrated.destroy();
      }
    } finally {
      graph.destroy();
      doc.destroy();
    }
  });
});
