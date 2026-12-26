import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { buildNodeYMap } from '../../src/scene/nodeWrites';
import { copyChangeFacts, scanEvents } from '../../src/scene/observerBatch';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  SYS_NAME,
  TRANSFORM_BASIS,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from '../../src/scene/keys';
import type { BaseNode } from '../../src/nodes/types';

function fixture() {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const graph = new SceneGraph(doc, nodes, Symbol('position-admission'));
  const node = createNode('rect');
  graph.addNode(node);
  const shadow = new Map([[node.id, graph.getNode(node.id)!]]);
  graph.destroy();
  return { doc, nodes, node, raw: nodes.get(node.id)!, shadow };
}

function inspect(
  events: Y.YEvent<Y.AbstractType<unknown>>[],
  nodes: Y.Map<Y.Map<unknown>>,
  shadow: ReadonlyMap<string, BaseNode>,
) {
  // Observe the real getter without replacing its Yjs computation.
  const getters = events.map((event) => vi.spyOn(event, 'keys', 'get'));
  try {
    const batch = scanEvents(events, nodes, shadow);
    return { batch, reads: getters.map((get) => get.mock.calls.length) };
  } finally {
    for (const get of getters) get.mockRestore();
  }
}

describe('local position event admission', () => {
  it('classifies an ordinary real XY transaction without materializing key actions', () => {
    const f = fixture();
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads).toEqual([0]);
      expect(batch.nodeChanges.get(f.node.id)).toEqual({
        op: 'touched',
        placementOnly: false,
        touched: new Set(['transform']),
        positionOnly: true,
      });
      expect(batch.transformOnly).toBe(true);
      expect(batch.fullUpdateNodes.size).toBe(0);
      publications++;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(TRANSFORM_X, 17);
        f.raw.set(TRANSFORM_Y, -0);
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it('names an ordinary real XY transaction in causal facts without decoding previous values', () => {
    const f = fixture();
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const keys = events.map((event) => vi.spyOn(event, 'keys', 'get'));
      const changes = events.map((event) => vi.spyOn(event, 'changes', 'get'));
      try {
        expect(copyChangeFacts(events, f.nodes)).toEqual([
          {
            kind: 'field',
            nodeId: f.node.id,
            component: 'transform',
            field: 'y',
            replaced: true,
          },
          {
            kind: 'field',
            nodeId: f.node.id,
            component: 'transform',
            field: 'x',
            replaced: true,
          },
        ]);
        for (const getter of [...keys, ...changes])
          expect(getter).not.toHaveBeenCalled();
      } finally {
        for (const getter of [...keys, ...changes]) getter.mockRestore();
      }
      publications++;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(TRANSFORM_Y, 23);
        f.raw.set(TRANSFORM_X, 17);
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it('reports no fact for a remote coordinate write that lost its conflict', () => {
    const f = fixture();
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
    f.raw.set(TRANSFORM_X, 17);
    peer.getMap<Y.Map<unknown>>('nodes').get(f.node.id)!.set(TRANSFORM_X, 29);
    const [winner, loser] =
      f.doc.clientID > peer.clientID ? [f.doc, peer] : [peer, f.doc];
    const nodes = winner.getMap<Y.Map<unknown>>('nodes');
    const published: unknown[] = [];
    nodes.observeDeep((events) => {
      published.push(copyChangeFacts(events, nodes));
    });
    try {
      Y.applyUpdate(winner, Y.encodeStateAsUpdate(loser));
      expect(published).toEqual([[]]);
    } finally {
      peer.destroy();
      f.doc.destroy();
    }
  });

  it.each([false, true])(
    'keeps a losing remote coordinate write net-empty even inside local outer transaction=%s',
    (outerTransaction) => {
      const f = fixture();
      const peer = new Y.Doc();
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
      const peerNodes = peer.getMap<Y.Map<unknown>>('nodes');
      f.raw.set(TRANSFORM_X, 17);
      peerNodes.get(f.node.id)!.set(TRANSFORM_X, 29);
      const winner = f.doc.clientID > peer.clientID ? f.doc : peer;
      const loser = winner === f.doc ? peer : f.doc;
      const winnerNodes = winner.getMap<Y.Map<unknown>>('nodes');
      const winningValue = winnerNodes.get(f.node.id)!.get(TRANSFORM_X);
      let publications = 0;
      winnerNodes.observeDeep((events) => {
        expect(events).toHaveLength(1);
        const event = events[0]!;
        expect(event.transaction.local).toBe(false);
        expect(event).toBeInstanceOf(Y.YMapEvent);
        if (!(event instanceof Y.YMapEvent))
          throw new Error('expected map event');
        expect(event.keysChanged).toEqual(new Set([TRANSFORM_X]));
        const { batch, reads } = inspect(events, winnerNodes, f.shadow);
        expect(reads).toEqual([1]);
        // This consumer computes its own net snapshot in the safe callback.
        expect(event.keys.size).toBe(0);
        expect(batch.nodeChanges.get(f.node.id)).toEqual({
          op: 'touched',
          placementOnly: false,
          touched: new Set(),
          positionOnly: undefined,
        });
        expect(batch.transformOnly).toBe(false);
        expect(batch.fullUpdateNodes.size).toBe(0);
        publications++;
      });
      try {
        const update = Y.encodeStateAsUpdate(loser);
        if (outerTransaction)
          winner.transact(() => Y.applyUpdate(winner, update));
        else Y.applyUpdate(winner, update);
        expect(publications).toBe(1);
        expect(winnerNodes.get(f.node.id)!.get(TRANSFORM_X)).toBe(winningValue);
      } finally {
        peer.destroy();
        f.doc.destroy();
      }
    },
  );

  it('keeps an originally missing transient coordinate net-empty', () => {
    const f = fixture();
    f.raw.delete(TRANSFORM_X);
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads).toEqual([1]);
      expect(batch.nodeChanges.get(f.node.id)?.touched).toEqual(new Set());
      expect(batch.nodeChanges.get(f.node.id)?.positionOnly).toBeUndefined();
      expect(batch.transformOnly).toBe(false);
      expect(batch.fullUpdateNodes.size).toBe(0);
      publications++;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(TRANSFORM_X, 17);
        f.raw.delete(TRANSFORM_X);
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it('does not replace an original net-empty snapshot with a queued coordinate restoration', () => {
    const f = fixture();
    f.raw.delete(TRANSFORM_X);
    let armed = true;
    const batches: ReturnType<typeof inspect>[] = [];
    f.nodes.observeDeep((events) => {
      if (!armed) return;
      armed = false;
      // A real preceding consumer owns this original computed snapshot.
      expect(events[0]!.keys.size).toBe(0);
      f.doc.transact(() => f.raw.set(TRANSFORM_X, 31));
    });
    const graph = new SceneGraph(f.doc, f.nodes, Symbol('queued-restoration'));
    const publications: Array<{
      node: BaseNode | undefined;
      canonical: BaseNode | null;
    }> = [];
    graph.subscribeNode(f.node.id, (node) => {
      publications.push({ node, canonical: rebuildShadow(f.raw) });
    });
    f.nodes.observeDeep((events) => {
      batches.push(inspect(events, f.nodes, f.shadow));
    });
    try {
      f.doc.transact(() => {
        f.raw.set(TRANSFORM_X, 17);
        f.raw.delete(TRANSFORM_X);
      });
      expect(f.raw.has(TRANSFORM_X)).toBe(true);
      expect(batches).toHaveLength(2);
      expect(batches[0]!.reads).toEqual([1]);
      expect(batches[0]!.batch.nodeChanges.get(f.node.id)?.touched).toEqual(
        new Set(),
      );
      expect(
        batches[0]!.batch.nodeChanges.get(f.node.id)?.positionOnly,
      ).toBeUndefined();
      expect(batches[0]!.batch.transformOnly).toBe(false);
      expect(batches[1]!.reads).toEqual([1]);
      expect(batches[1]!.batch.nodeChanges.get(f.node.id)?.positionOnly).toBe(
        true,
      );
      expect(publications).toHaveLength(2);
      expect(publications[0]!.node).toEqual(publications[0]!.canonical);
      expect(publications[0]!.node?.components.transform.x).toBe(31);
      expect(graph.getNode(f.node.id)).toEqual(rebuildShadow(f.raw));
    } finally {
      graph.destroy();
      f.doc.destroy();
    }
  });

  it('retains canonical coordinate-deletion classification when a field becomes absent', () => {
    const f = fixture();
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads).toEqual([1]);
      expect(batch.nodeChanges.get(f.node.id)?.touched).toEqual(
        new Set(['transform']),
      );
      expect(batch.nodeChanges.get(f.node.id)?.positionOnly).toBe(true);
      publications++;
    });
    try {
      f.raw.delete(TRANSFORM_X);
      expect(publications).toBe(1);
      expect(f.raw.has(TRANSFORM_X)).toBe(false);
    } finally {
      f.doc.destroy();
    }
  });

  it.each([
    [TRANSFORM_WIDTH, 231, true, false],
    [TRANSFORM_BASIS, { rotation: 31, skew: -12 }, true, false],
    [SYS_NAME, 'renamed', false, true],
  ] as const)(
    'retains net-key classification for %s beside XY',
    (key, value, transformOnly, precision) => {
      const f = fixture();
      let publications = 0;
      f.nodes.observeDeep((events) => {
        const { batch, reads } = inspect(events, f.nodes, f.shadow);
        expect(reads).toEqual([1]);
        expect(batch.nodeChanges.get(f.node.id)?.touched).toEqual(
          new Set(['transform']),
        );
        expect(batch.nodeChanges.get(f.node.id)?.positionOnly).toBe(precision);
        expect(batch.transformOnly).toBe(transformOnly);
        expect(batch.fullUpdateNodes.has(f.node.id)).toBe(key === SYS_NAME);
        publications++;
      });
      try {
        f.doc.transact(() => {
          f.raw.set(TRANSFORM_X, 17);
          f.raw.set(TRANSFORM_Y, 23);
          f.raw.set(key, value);
        });
        expect(publications).toBe(1);
      } finally {
        f.doc.destroy();
      }
    },
  );

  it('keeps nested transform-cell precision false beside direct XY', () => {
    const f = fixture();
    const nested = new Y.Map<unknown>();
    f.raw.set('transform:extra', nested);
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads.some((count) => count === 1)).toBe(true);
      expect(batch.nodeChanges.get(f.node.id)?.touched).toEqual(
        new Set(['transform']),
      );
      expect(batch.nodeChanges.get(f.node.id)?.positionOnly).toBe(false);
      publications++;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(TRANSFORM_X, 17);
        nested.set(TRANSFORM_Y, 23);
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it('preserves recreation and full-update identity when a real node map is replaced', () => {
    const f = fixture();
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads.some((count) => count === 1)).toBe(true);
      expect(batch.nodeChanges.get(f.node.id)?.op).toBe('recreated');
      expect(batch.fullUpdateNodes.has(f.node.id)).toBe(true);
      expect(batch.transformOnly).toBe(false);
      publications++;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(TRANSFORM_X, 17);
        f.nodes.set(
          f.node.id,
          buildNodeYMap({ ...f.node, name: 'replacement' }, null, 'a0'),
        );
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it('keeps local set/delete/set, undo and redo precise when both fields survive', () => {
    const f = fixture();
    const undo = new Y.UndoManager(f.nodes, {
      trackedOrigins: new Set([null]),
    });
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads).toEqual([0]);
      expect(batch.nodeChanges.get(f.node.id)?.positionOnly).toBe(true);
      expect(batch.nodeChanges.get(f.node.id)?.touched).toEqual(
        new Set(['transform']),
      );
      publications++;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(TRANSFORM_X, 17);
        f.raw.delete(TRANSFORM_X);
        f.raw.set(TRANSFORM_X, 29);
        f.raw.set(TRANSFORM_Y, 23);
      });
      undo.undo();
      undo.redo();
      expect(publications).toBe(3);
      expect(f.raw.get(TRANSFORM_X)).toBe(29);
      expect(f.raw.get(TRANSFORM_Y)).toBe(23);
    } finally {
      undo.destroy();
      f.doc.destroy();
    }
  });
});
