import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { scanEvents, type ObserverBatch } from '../../src/scene/observerBatch';

/** Classification must inspect key changes without materializing sequence deltas. */
describe('observer event classification', () => {
  it('classifies a collection edit without requesting its sequence delta', () => {
    const doc = new Y.Doc();
    try {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const node = new Y.Map<unknown>();
      const fills = new Y.Array<number>();
      doc.transact(() => {
        nodes.set('shape', node);
        node.set('fills', fills);
        fills.insert(
          0,
          Array.from({ length: 10000 }, (_, index) => index),
        );
      });
      let batch: ObserverBatch | undefined;
      nodes.observeDeep((events) => {
        for (const event of events) {
          if (event.target === fills) {
            Object.defineProperty(event, 'changes', {
              get() {
                throw new Error('unneeded sequence delta');
              },
            });
          }
        }
        batch = scanEvents(events, nodes, new Map());
      });
      expect(() => fills.delete(5000, 1)).not.toThrow();
      expect(batch?.nodeChanges.get('shape')?.op).toBe('touched');
      expect([...(batch?.nodeChanges.get('shape')?.touched ?? [])]).toEqual([
        'fills',
      ]);
      expect(batch?.transformOnly).toBe(false);
      expect(batch?.fullUpdateNodes.size).toBe(0);
    } finally {
      doc.destroy();
    }
  });

  it('classifies text edits without computing the text delta', () => {
    const doc = new Y.Doc();
    try {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const node = new Y.Map<unknown>();
      const text = new Y.Text();
      doc.transact(() => {
        nodes.set('text-node', node);
        node.set('text:doc', text);
        text.insert(0, 'hello');
      });
      let batch: ObserverBatch | undefined;
      nodes.observeDeep((events) => {
        for (const event of events)
          if (event.target === text)
            Object.defineProperty(event, 'changes', {
              get() {
                throw new Error('unneeded text delta');
              },
            });
        batch = scanEvents(events, nodes, new Map());
      });
      expect(() => text.insert(1, ' updated')).not.toThrow();
      expect([...(batch?.nodeChanges.get('text-node')?.touched ?? [])]).toEqual(
        ['text'],
      );
      expect(batch?.transformOnly).toBe(false);
    } finally {
      doc.destroy();
    }
  });

  it('preserves net key changes rather than dirtying transient added-deleted fields', () => {
    const doc = new Y.Doc();
    try {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes'),
        node = new Y.Map<unknown>();
      nodes.set('shape', node);
      let batch: ObserverBatch | undefined;
      nodes.observeDeep((events) => {
        batch = scanEvents(events, nodes, new Map());
      });
      doc.transact(() => {
        node.set('transient', 1);
        node.delete('transient');
      });
      expect(batch?.fullUpdateNodes.size).toBe(0);
      expect(batch?.nodeChanges.get('shape')?.touched?.size).toBe(0);
      expect(batch?.transformOnly).toBe(false);
      doc.transact(() => {
        node.set('transform:x', 1);
        node.set('transform:y', 2);
      });
      expect(batch?.nodeChanges.get('shape')?.positionOnly).toBe(true);
      expect([...(batch?.nodeChanges.get('shape')?.touched ?? [])]).toEqual([
        'transform',
      ]);
    } finally {
      doc.destroy();
    }
  });
});
