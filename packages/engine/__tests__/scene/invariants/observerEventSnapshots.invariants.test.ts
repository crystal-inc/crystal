import { expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';
import { scanEvents } from '../../../src/scene/observerBatch';

const write = fc.record({
  id: fc.integer({ min: 0, max: 4 }),
  kind: fc.constantFrom('set', 'delete', 'replace', 'nested', 'sequence'),
  key: fc.constantFrom(
    'transform:x',
    'transform:y',
    'transform:width',
    'sys:name',
    'unknown',
  ),
  value: fc.integer(),
});
type Write = typeof write extends fc.Arbitrary<infer Value> ? Value : never;

function apply(nodes: Y.Map<Y.Map<unknown>>, writes: readonly Write[]): void {
  nodes.doc!.transact(() => {
    for (const w of writes) {
      const key = String(w.id);
      if (w.kind === 'replace') nodes.set(key, new Y.Map<unknown>());
      const node = nodes.get(key);
      if (!node) continue;
      if (w.kind === 'delete') node.delete(w.key);
      else if (w.kind === 'nested') {
        let nested = node.get('transform:extra');
        if (!(nested instanceof Y.Map)) {
          const map = new Y.Map<unknown>();
          node.set('transform:extra', map);
          nested = map;
        }
        if (nested instanceof Y.Map) nested.set(w.key, w.value);
      } else if (w.kind === 'sequence') {
        let nested = node.get('fills');
        if (!(nested instanceof Y.Array)) {
          const array = new Y.Array<number>();
          node.set('fills', array);
          nested = array;
        }
        if (nested instanceof Y.Array) {
          if (nested.length > 0 && w.value % 2 === 0) nested.delete(0, 1);
          else nested.push([w.value]);
        }
      } else node.set(w.key, w.value);
    }
  });
}

it('retains its own computed key snapshots across local, remote, transient and nested histories', () => {
  fc.assert(
    fc.property(fc.array(write, { minLength: 1, maxLength: 35 }), (writes) => {
      const doc = new Y.Doc();
      const peer = new Y.Doc();
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      const peerNodes = peer.getMap<Y.Map<unknown>>('nodes');
      try {
        doc.transact(() => {
          for (let i = 0; i < 5; i++) {
            const node = new Y.Map<unknown>();
            nodes.set(String(i), node);
            node.set('transform:x', 0);
            node.set('transform:y', 0);
          }
        });
        Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
        const retained: {
          keys: Map<
            string,
            { action: 'add' | 'update' | 'delete'; oldValue: unknown }
          >;
          snapshot: ReadonlyArray<
            readonly [
              string,
              { action: 'add' | 'update' | 'delete'; oldValue: unknown },
            ]
          >;
        }[] = [];
        nodes.observeDeep((events) => {
          scanEvents(events, nodes, new Map());
          for (const event of events) {
            const keys = event.keys;
            retained.push({
              keys,
              snapshot: [...keys].map(
                ([key, change]) => [key, { ...change }] as const,
              ),
            });
          }
        });
        apply(nodes, writes);
        apply(peerNodes, [...writes].reverse());
        Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer));
        Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
        for (const { keys, snapshot } of retained)
          expect([...keys]).toEqual(snapshot);
      } finally {
        doc.destroy();
        peer.destroy();
      }
    }),
    { numRuns: 1200 },
  );
});

it('keeps its own computed key snapshot during reentrant canonical writes', () => {
  const doc = new Y.Doc();
  const nodes = doc.getMap<Y.Map<unknown>>('nodes');
  const node = new Y.Map<unknown>();
  nodes.set('shape', node);
  node.set('transform:x', 0);
  let reentered = false;
  nodes.observeDeep((events) => {
    if (reentered) return;
    reentered = true;
    scanEvents(events, nodes, new Map());
    const event = events[0]!;
    const keys = event.keys;
    const snapshot = [...keys];
    doc.transact(() => node.set('transform:y', 20));
    expect([...keys]).toEqual(snapshot);
    expect([...keys.keys()]).toEqual(['transform:x']);
  });
  try {
    node.set('transform:x', 10);
  } finally {
    doc.destroy();
  }
});
