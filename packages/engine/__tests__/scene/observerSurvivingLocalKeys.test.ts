import * as Y from 'yjs';
import { describe, expect, it, vi } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import type { BaseNode } from '../../src/nodes/types';
import { buildNodeYMap } from '../../src/scene/nodeWrites';
import { scanEvents, type ObserverBatch } from '../../src/scene/observerBatch';
import { rebuildShadow } from '../../src/scene/shadow';
import {
  APPEARANCE_VISIBLE,
  FILLS,
  SYS_INDEX,
  SYS_NAME,
  SYS_PARENT_ID,
  SYS_TYPE,
  TRANSFORM_BASIS,
  TRANSFORM_WIDTH,
  TRANSFORM_X,
  TRANSFORM_Y,
} from '../../src/scene/keys';

function fixture(count = 1) {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const shadow = new Map<string, BaseNode>();
  doc.transact(() => {
    for (let index = 0; index < count; index += 1) {
      const node = { ...createNode('rect'), id: `child-${index}` };
      const raw = buildNodeYMap(node, null, `a${index}`);
      nodes.set(node.id, raw);
      shadow.set(node.id, rebuildShadow(raw)!);
    }
  });
  return { doc, nodes, shadow, raw: nodes.get('child-0')! };
}

/** Include the complete journal and its deterministic delivery order. */
function snapshot(batch: ObserverBatch) {
  return {
    transformOnly: batch.transformOnly,
    nodeChanges: [...batch.nodeChanges].map(([id, change]) => [
      id,
      {
        ...change,
        touched: change.touched === undefined ? undefined : [...change.touched],
      },
    ]),
    touchedCount: batch.touchedCount,
    fullUpdateNodes: [...batch.fullUpdateNodes],
    parentChanges: [...batch.parentChanges],
    reparented: [...batch.reparented],
    parentsWithReorder: [...batch.parentsWithReorder],
    parentsAffected: [...batch.parentsAffected],
    empty: batch.empty,
  };
}

function inspect(
  events: Y.YEvent<Y.AbstractType<unknown>>[],
  nodes: Y.Map<Y.Map<unknown>>,
  shadow: ReadonlyMap<string, BaseNode>,
) {
  const getters = events.map((event) => vi.spyOn(event, 'keys', 'get'));
  let batch: ObserverBatch;
  let reads: number[];
  try {
    batch = scanEvents(events, nodes, shadow);
    reads = getters.map((getter) => getter.mock.calls.length);
  } finally {
    for (const getter of getters) getter.mockRestore();
  }
  // Force the pre-existing canonical net-key path without changing any data,
  // event keys, or publication ordering. Restore the observer-owned metadata.
  const transactions = new Map(
    events.map(({ transaction }) => [transaction, transaction.local]),
  );
  try {
    for (const transaction of transactions.keys()) transaction.local = false;
    expect(snapshot(batch)).toEqual(
      snapshot(scanEvents(events, nodes, shadow)),
    );
  } finally {
    for (const [transaction, local] of transactions) transaction.local = local;
  }
  return { batch, reads };
}

describe('surviving local node-field publication', () => {
  it('classifies wrapping parent/index/XY writes without materializing key actions', () => {
    const f = fixture(12);
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads).toEqual(Array.from({ length: 12 }, () => 0));
      expect(batch.nodeChanges.size).toBe(12);
      expect(batch.parentChanges.size).toBe(12);
      expect(batch.reparented.size).toBe(12);
      expect(batch.parentsAffected).toEqual(new Set([null, 'wrapper']));
      for (const change of batch.nodeChanges.values()) {
        expect(change.touched).toEqual(new Set(['transform']));
        expect(change.positionOnly).toBe(true);
      }
      expect(batch.transformOnly).toBe(false);
      publications += 1;
    });
    try {
      f.doc.transact(() => {
        for (const [index, raw] of [...f.nodes.values()].entries()) {
          raw.set(SYS_PARENT_ID, 'wrapper');
          raw.set(SYS_INDEX, `b${index}`);
          raw.set(TRANSFORM_X, index * 17);
          raw.set(TRANSFORM_Y, 23);
        }
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it.each([
    [TRANSFORM_WIDTH, 231, true, false, false],
    [TRANSFORM_BASIS, { rotation: 31, skew: -12 }, true, false, false],
    [APPEARANCE_VISIBLE, false, false, true, false],
    [SYS_NAME, 'renamed', false, true, true],
    [SYS_TYPE, 'ellipse', false, true, true],
    [SYS_PARENT_ID, 'wrapper', false, true, true],
    [SYS_INDEX, 'b0', false, true, true],
  ] as const)(
    'preserves the complete canonical classification of surviving %s beside XY',
    (key, value, transformOnly, positionOnly, fullUpdate) => {
      const f = fixture();
      let publications = 0;
      f.nodes.observeDeep((events) => {
        const { batch, reads } = inspect(events, f.nodes, f.shadow);
        expect(reads).toEqual([0]);
        expect(batch.transformOnly).toBe(transformOnly);
        expect(batch.nodeChanges.get('child-0')?.positionOnly).toBe(
          positionOnly,
        );
        expect(batch.fullUpdateNodes.has('child-0')).toBe(fullUpdate);
        publications += 1;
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

  it('keeps surviving set/delete/set parent and index fields eligible through undo and redo', () => {
    const f = fixture();
    const undo = new Y.UndoManager(f.nodes, {
      trackedOrigins: new Set([null]),
    });
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads).toEqual([0]);
      expect(batch.parentChanges).toEqual(new Set(['child-0']));
      expect(batch.nodeChanges.get('child-0')?.positionOnly).toBe(true);
      publications += 1;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(SYS_PARENT_ID, 'first');
        f.raw.delete(SYS_PARENT_ID);
        f.raw.set(SYS_PARENT_ID, 'wrapper');
        f.raw.set(SYS_INDEX, 'b0');
        f.raw.delete(SYS_INDEX);
        f.raw.set(SYS_INDEX, 'c0');
        f.raw.set(TRANSFORM_X, 29);
      });
      undo.undo();
      undo.redo();
      expect(publications).toBe(3);
      expect(f.raw.get(SYS_PARENT_ID)).toBe('wrapper');
      expect(f.raw.get(SYS_INDEX)).toBe('c0');
    } finally {
      undo.destroy();
      f.doc.destroy();
    }
  });

  it.each([SYS_PARENT_ID, SYS_INDEX, TRANSFORM_X, APPEARANCE_VISIBLE])(
    'uses canonical decoding when changed %s is finally absent',
    (key) => {
      const f = fixture();
      let publications = 0;
      f.nodes.observeDeep((events) => {
        const { reads } = inspect(events, f.nodes, f.shadow);
        expect(reads).toEqual([1]);
        publications += 1;
      });
      try {
        f.doc.transact(() => {
          f.raw.set(key, 17);
          f.raw.delete(key);
        });
        expect(publications).toBe(1);
      } finally {
        f.doc.destroy();
      }
    },
  );

  it.each([false, true])(
    'excludes a transient added/deleted field from the journal beside XY=%s',
    (withPosition) => {
      const f = fixture();
      let publications = 0;
      f.nodes.observeDeep((events) => {
        const { batch, reads } = inspect(events, f.nodes, f.shadow);
        expect(reads).toEqual([1]);
        expect(batch.fullUpdateNodes.size).toBe(0);
        expect(batch.nodeChanges.get('child-0')?.touched).toEqual(
          new Set(withPosition ? ['transform'] : []),
        );
        expect(batch.transformOnly).toBe(withPosition);
        publications += 1;
      });
      try {
        f.doc.transact(() => {
          f.raw.set('transient', 17);
          f.raw.delete('transient');
          if (withPosition) f.raw.set(TRANSFORM_X, 29);
        });
        expect(publications).toBe(1);
      } finally {
        f.doc.destroy();
      }
    },
  );

  it('retains recreation identity and canonical metadata for the old and new map', () => {
    const f = fixture();
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads.some((count) => count === 1)).toBe(true);
      expect(batch.nodeChanges.get('child-0')?.op).toBe('recreated');
      expect(batch.fullUpdateNodes).toEqual(new Set(['child-0']));
      expect(batch.transformOnly).toBe(false);
      publications += 1;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(SYS_PARENT_ID, 'removed-map-parent');
        f.nodes.delete('child-0');
        const replacement = buildNodeYMap(
          { ...createNode('ellipse'), id: 'child-0' },
          'replacement-parent',
          'b0',
        );
        f.nodes.set('child-0', replacement);
        replacement.set(TRANSFORM_X, 29);
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it('retains canonical top-map classification when a transient node is finally missing', () => {
    const f = fixture();
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      expect(reads.every((count) => count === 1)).toBe(true);
      expect(batch.nodeChanges.size).toBe(0);
      expect(batch.transformOnly).toBe(false);
      expect(batch.empty).toBe(true);
      publications += 1;
    });
    try {
      f.doc.transact(() => {
        const transient = new Y.Map<unknown>();
        f.nodes.set('transient', transient);
        transient.set(SYS_PARENT_ID, 'wrapper');
        transient.set(TRANSFORM_X, 17);
        f.nodes.delete('transient');
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it('keeps nested collection and transform events on canonical decoding beside direct fields', () => {
    const f = fixture();
    const fills = new Y.Array<Y.Map<unknown>>();
    const fill = new Y.Map<unknown>();
    const nestedTransform = new Y.Map<unknown>();
    f.doc.transact(() => {
      f.raw.set(FILLS, fills);
      fills.push([fill]);
      fill.set('opacity', 1);
      f.raw.set('transform:extra', nestedTransform);
      nestedTransform.set('x', 0);
    });
    let publications = 0;
    f.nodes.observeDeep((events) => {
      const { batch, reads } = inspect(events, f.nodes, f.shadow);
      for (const [index, event] of events.entries()) {
        expect(reads[index]).toBe(event.path.length === 1 ? 0 : 1);
      }
      expect(batch.nodeChanges.get('child-0')?.touched).toEqual(
        new Set(['transform', 'fills']),
      );
      expect(batch.nodeChanges.get('child-0')?.positionOnly).toBe(false);
      expect(batch.transformOnly).toBe(false);
      publications += 1;
    });
    try {
      f.doc.transact(() => {
        f.raw.set(SYS_PARENT_ID, 'wrapper');
        f.raw.set(TRANSFORM_X, 17);
        fill.set('opacity', 0.5);
        fills.push([new Y.Map<unknown>()]);
        nestedTransform.set(TRANSFORM_Y, 23);
      });
      expect(publications).toBe(1);
    } finally {
      f.doc.destroy();
    }
  });

  it.each([false, true])(
    'keeps losing remote parent/index/XY writes net-empty inside a local transaction=%s',
    (outerTransaction) => {
      const f = fixture();
      const peer = new Y.Doc();
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(f.doc));
      const peerRaw = peer.getMap<Y.Map<unknown>>('nodes').get('child-0')!;
      f.doc.transact(() => {
        f.raw.set(SYS_PARENT_ID, 'local-parent');
        f.raw.set(SYS_INDEX, 'b0');
        f.raw.set(TRANSFORM_X, 17);
      });
      peer.transact(() => {
        peerRaw.set(SYS_PARENT_ID, 'peer-parent');
        peerRaw.set(SYS_INDEX, 'c0');
        peerRaw.set(TRANSFORM_X, 29);
      });
      const winner = f.doc.clientID > peer.clientID ? f.doc : peer;
      const loser = winner === f.doc ? peer : f.doc;
      const nodes = winner.getMap<Y.Map<unknown>>('nodes');
      let publications = 0;
      nodes.observeDeep((events) => {
        const { batch, reads } = inspect(events, nodes, f.shadow);
        expect(events[0]!.transaction.local).toBe(false);
        expect(reads).toEqual([1]);
        expect(batch.nodeChanges.get('child-0')?.touched).toEqual(new Set());
        expect(batch.parentChanges.size).toBe(0);
        expect(batch.reparented.size).toBe(0);
        expect(batch.fullUpdateNodes.size).toBe(0);
        expect(batch.transformOnly).toBe(false);
        publications += 1;
      });
      try {
        const update = Y.encodeStateAsUpdate(loser);
        if (outerTransaction)
          winner.transact(() => Y.applyUpdate(winner, update));
        else Y.applyUpdate(winner, update);
        expect(publications).toBe(1);
      } finally {
        peer.destroy();
        f.doc.destroy();
      }
    },
  );

  it('keeps original and queued publication on canonical decoding during reentrant writes', () => {
    const f = fixture();
    f.raw.delete('transient');
    let armed = true;
    const publications: ReturnType<typeof inspect>[] = [];
    f.nodes.observeDeep((events) => {
      if (!armed) return;
      armed = false;
      expect(events[0]!.keys.size).toBe(0);
      f.doc.transact(() => {
        f.raw.set('transient', 'survives-later');
        f.raw.set(SYS_PARENT_ID, 'queued-parent');
      });
    });
    f.nodes.observeDeep((events) => {
      publications.push(inspect(events, f.nodes, f.shadow));
    });
    try {
      f.doc.transact(() => {
        f.raw.set('transient', 17);
        f.raw.delete('transient');
      });
      expect(publications).toHaveLength(2);
      expect(publications.map(({ reads }) => reads)).toEqual([[1], [1]]);
      expect(publications[0]!.batch.fullUpdateNodes.size).toBe(0);
      expect(publications[0]!.batch.transformOnly).toBe(false);
      expect(publications[1]!.batch.reparented.get('child-0')).toEqual({
        previousParentId: null,
        parentId: 'queued-parent',
      });
    } finally {
      f.doc.destroy();
    }
  });
});
