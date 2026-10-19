import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { scanEvents } from '../../src/scene/observerBatch';

it('publishes transform precision once per node event, after all net keys are classified', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const node = new Y.Map<unknown>();
  nodes.set('shape', node);
  let writes = 0;
  nodes.observeDeep((events) => {
    const set = vi.spyOn(Map.prototype, 'set');
    try {
      const batch = scanEvents(events, nodes, new Map());
      writes = set.mock.calls.filter(
        ([, value]) => typeof value === 'boolean',
      ).length;
      expect(batch.nodeChanges.get('shape')?.positionOnly).toBe(false);
      expect(batch.nodeChanges.get('shape')?.touched).toEqual(
        new Set(['transform']),
      );
    } finally {
      set.mockRestore();
    }
  });
  try {
    doc.transact(() => {
      node.set('transform:x', 10);
      node.set('transform:y', 20);
      node.set('transform:width', 30);
    });
    expect(writes).toBeLessThanOrEqual(1);
  } finally {
    doc.destroy();
  }
});

it('retains its own computed key snapshot after observer classification', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const node = new Y.Map<unknown>();
  doc.transact(() => {
    nodes.set('shape', node);
    node.set('transform:x', 0);
    node.set('transform:y', 0);
  });
  let retained:
    | Map<string, { action: 'add' | 'update' | 'delete'; oldValue: unknown }>
    | undefined;
  nodes.observeDeep((events) => {
    scanEvents(events, nodes, new Map());
    retained = events[0]!.keys;
  });
  try {
    doc.transact(() => {
      node.set('transform:x', 10);
      node.set('transform:y', 20);
    });
    expect(retained).toBeDefined();
    expect([...retained!]).toEqual([
      ['transform:x', { action: 'update', oldValue: 0 }],
      ['transform:y', { action: 'update', oldValue: 0 }],
    ]);
  } finally {
    doc.destroy();
  }
});
