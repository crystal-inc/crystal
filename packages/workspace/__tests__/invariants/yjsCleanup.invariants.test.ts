import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as Y from 'yjs';

/** Public cleanup contracts for the pinned Yjs patch, independent of its search implementation. */
describe('Yjs transaction cleanup', () => {
  it('accepts an empty delete set for a missing client', () => {
    const doc = new Y.Doc();
    try {
      const deleted = Y.createDeleteSet();
      deleted.clients.set(12345, []);
      expect(() => Y.tryGc(deleted, doc.store, () => true)).not.toThrow();
    } finally {
      doc.destroy();
    }
  });

  it('recognizes exactly the sorted disjoint half-open deletion intervals', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            gap: fc.integer({ min: 1, max: 30 }),
            len: fc.integer({ min: 1, max: 30 }),
          }),
          { maxLength: 60 },
        ),
        (items) => {
          let nextClock = 0;
          const intervals = items.map(({ gap, len }) => {
            const clock = nextClock + gap;
            nextClock = clock + len;
            return { clock, len };
          });
          const ds = Y.createDeleteSet();
          ds.clients.set(42, intervals);
          const queries = [
            0,
            nextClock,
            nextClock + 1,
            ...intervals.flatMap(({ clock, len }) => [
              clock - 1,
              clock,
              clock + len - 1,
              clock + len,
            ]),
          ];
          for (const clock of queries) {
            const expected = intervals.some(
              (range) =>
                clock >= range.clock && clock < range.clock + range.len,
            );
            expect(Y.isDeleted(ds, Y.createID(42, clock))).toBe(expected);
            expect(Y.isDeleted(ds, Y.createID(43, clock))).toBe(false);
          }
        },
      ),
      { numRuns: 100, seed: 20261002 },
    );
  });

  it('preserves upstream GC callback order for sparse deletes and replacements', () => {
    const doc = new Y.Doc();
    doc.clientID = 42;
    const nodes = doc.getMap<number>('nodes');
    const clocks: number[] = [];
    try {
      doc.transact(() => {
        for (let i = 0; i < 30; i++) nodes.set(String(i), i);
      });
      doc.gcFilter = (item) => {
        clocks.push(item.id.clock);
        return true;
      };
      doc.transact(() => {
        for (let i = 0; i < 30; i += 3) nodes.delete(String(i));
        for (let i = 1; i < 30; i += 4) nodes.set(String(i), -i);
      });
      // Captured from unmodified Yjs 13.6.30. gcFilter is user code: order matters.
      expect(clocks).toEqual([
        29, 27, 24, 25, 21, 17, 18, 15, 12, 13, 9, 5, 6, 3, 0, 1,
      ]);
      const expected: Record<string, number> = {};
      for (let i = 0; i < 30; i++) if (i % 3 !== 0) expected[String(i)] = i;
      for (let i = 1; i < 30; i += 4) expected[String(i)] = -i;
      expect(nodes.toJSON()).toEqual(expected);
    } finally {
      doc.destroy();
    }
  });

  it('finishes a transaction queued reentrantly by a GC filter', () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const root = doc.getMap<number>('root');
    const receive = (update: Uint8Array) => Y.applyUpdate(peer, update);
    doc.on('update', receive);
    let reentered = false;
    try {
      root.set('old', 1);
      doc.gcFilter = () => {
        if (!reentered) {
          reentered = true;
          root.set('from-gc', 7);
        }
        return true;
      };
      root.delete('old');
      expect(reentered).toBe(true);
      expect(root.toJSON()).toEqual({ 'from-gc': 7 });
      expect(peer.getMap('root').toJSON()).toEqual(root.toJSON());
    } finally {
      doc.off('update', receive);
      doc.destroy();
      peer.destroy();
    }
  });

  it('collects deleted nested content without undo and replicates delayed packets', () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc({ gc: false });
    const root = doc.getMap('root');
    const packets: Uint8Array[] = [];
    const receive = (update: Uint8Array) => packets.push(update);
    doc.on('update', receive);
    try {
      for (let round = 0; round < 16; round++) {
        doc.transact(() => {
          const child = new Y.Map();
          const list = new Y.Array<number>();
          const text = new Y.Text();
          root.set('content', child);
          child.set('list', list);
          child.set('text', text);
          list.insert(0, [round, round + 1, round + 2]);
          text.insert(0, 'nested '.repeat(32));
          list.delete(1, 1);
          text.delete(7, 14);
        });
      }
      doc.transact(() => {
        root.delete('content');
        root.set('final', 7);
      });
      // The receiver retains history; the sender collected it. Delayed,
      // reverse-order and repeated delivery must still converge.
      for (const update of [...packets].reverse()) {
        Y.applyUpdate(peer, update);
        Y.applyUpdate(peer, update);
      }
      expect(root.toJSON()).toEqual({ final: 7 });
      expect(peer.getMap('root').toJSON()).toEqual(root.toJSON());
      const restored = new Y.Doc();
      try {
        Y.applyUpdate(restored, Y.encodeStateAsUpdate(doc));
        expect(restored.getMap('root').toJSON()).toEqual(root.toJSON());
      } finally {
        restored.destroy();
      }
    } finally {
      doc.off('update', receive);
      doc.destroy();
      peer.destroy();
    }
  });

  it.each([true, false])(
    'preserves map/array/text edits, replication and undo/redo with gc=%s',
    (gc) => {
      fc.assert(
        fc.property(
          fc.array(
            fc.record({
              kind: fc.integer({ min: 0, max: 5 }),
              a: fc.nat(1000),
              b: fc.nat(1000),
            }),
            { minLength: 1, maxLength: 60 },
          ),
          (operations) => {
            const doc = new Y.Doc({ gc });
            const peer = new Y.Doc();
            const root = doc.getMap('root');
            const shape = new Y.Map<number>();
            const list = new Y.Array<number>();
            const text = new Y.Text();
            doc.transact(() => {
              root.set('shape', shape);
              root.set('list', list);
              root.set('text', text);
              shape.set('x', 0);
              shape.set('y', 0);
              list.insert(0, [0, 1, 2]);
              text.insert(0, 'base');
            });
            Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
            const receive = (update: Uint8Array) => {
              Y.applyUpdate(peer, update);
              // Delivery can repeat a packet without changing its meaning.
              Y.applyUpdate(peer, update);
            };
            doc.on('update', receive);
            const undo = new Y.UndoManager(root, {
              captureTimeout: 0,
              trackedOrigins: new Set([doc]),
            });
            const model = {
              shape: { x: 0, y: 0 },
              list: [0, 1, 2],
              text: 'base',
            };
            const initial = root.toJSON();
            try {
              for (const { kind, a, b } of operations) {
                doc.transact(() => {
                  if (kind === 0) {
                    shape.set('x', a);
                    // Yjs numeric packets do not preserve negative zero. Generate
                    // representable coordinates, rather than relaxing peer equality.
                    shape.set('y', b === 0 ? 0 : -b);
                    model.shape.x = a;
                    model.shape.y = b === 0 ? 0 : -b;
                  } else if (kind === 1) {
                    const at = a % (model.list.length + 1);
                    list.insert(at, [a, b]);
                    model.list.splice(at, 0, a, b);
                  } else if (kind === 2 && model.list.length) {
                    const at = a % model.list.length;
                    const count = Math.min(1 + (b % 3), model.list.length - at);
                    list.delete(at, count);
                    model.list.splice(at, count);
                  } else if (kind === 3) {
                    const at = a % (model.text.length + 1);
                    const value = String(b);
                    text.insert(at, value);
                    model.text =
                      model.text.slice(0, at) + value + model.text.slice(at);
                  } else if (kind === 4 && model.text.length) {
                    const at = a % model.text.length;
                    const count = Math.min(1 + (b % 7), model.text.length - at);
                    text.delete(at, count);
                    model.text =
                      model.text.slice(0, at) + model.text.slice(at + count);
                  } else if (kind === 5) {
                    shape.set('temporary', a);
                    shape.delete('temporary');
                  }
                }, doc);
                const after = root.toJSON();
                expect(after).toEqual(model);
                expect(peer.getMap('root').toJSON()).toEqual(model);
              }
              const final = root.toJSON();
              // Yjs can skip transient set/delete stack items during undo.
              // Check restoration and each replicated result, not an assumed
              // one-call-per-generated-operation history contract.
              while (undo.undoStack.length > 0) {
                undo.undo();
                expect(peer.getMap('root').toJSON()).toEqual(root.toJSON());
              }
              expect(root.toJSON()).toEqual(initial);
              while (undo.redoStack.length > 0) {
                undo.redo();
                expect(peer.getMap('root').toJSON()).toEqual(root.toJSON());
              }
              expect(root.toJSON()).toEqual(final);
            } finally {
              undo.destroy();
              doc.off('update', receive);
              doc.destroy();
              peer.destroy();
            }
          },
        ),
        { numRuns: 40, seed: 20261002 },
      );
    },
  );

  it('keeps sparse, reversed, overlapping and empty range callbacks in supplied order', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            clock: fc.integer({ min: 0, max: 95 }),
            length: fc.integer({ min: 0, max: 8 }),
          }),
          { maxLength: 60 },
        ),
        (queries) => {
          const doc = new Y.Doc({ gc: false });
          doc.clientID = 41;
          const root = doc.getMap<number>('root');
          try {
            doc.transact(() => {
              for (let index = 0; index < 96; index++)
                root.set(String(index), index);
            });
            const ranges = queries.map(({ clock, length }) => ({
              clock,
              len: Math.min(length, 96 - clock),
            }));
            const ds = Y.createDeleteSet();
            ds.clients.set(41, ranges);
            ds.clients.set(9999, []);
            const expected = ranges.flatMap(({ clock, len }) =>
              Array.from({ length: len }, (_, offset) => clock + offset),
            );
            const before = Y.encodeStateAsUpdate(doc);
            const visited: number[] = [];
            const reentered: number[] = [];
            const nested = Y.createDeleteSet();
            nested.clients.set(41, [
              { clock: 91, len: 3 },
              { clock: 1, len: 2 },
            ]);
            doc.transact((transaction) => {
              expect(
                Y.iterateDeletedStructs(transaction, ds, (item) => {
                  visited.push(item.id.clock);
                  if (visited.length === 1) {
                    Y.iterateDeletedStructs(transaction, nested, (inner) => {
                      reentered.push(inner.id.clock);
                    });
                  }
                }),
              ).toBeUndefined();
            });
            expect(visited).toEqual(expected);
            expect(reentered).toEqual(
              expected.length ? [91, 92, 93, 1, 2] : [],
            );
            expect(Y.encodeStateAsUpdate(doc)).toEqual(before);
            expect(root.size).toBe(96);
          } finally {
            doc.destroy();
          }
        },
      ),
      { numRuns: 100, seed: 20261003 },
    );
  });

  it('retains sparse nested positions for undo, redo and peer delivery', () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const root = doc.getMap<Y.Map<number>>('root');
    try {
      doc.transact(() => {
        for (let index = 0; index < 400; index++) {
          const node = new Y.Map<number>();
          root.set(String(index), node);
          node.set('x', index);
          node.set('y', index + 1);
          node.set('width', 100);
        }
      });
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc));
      const original = root.toJSON();
      const undo = new Y.UndoManager(root, { captureTimeout: 0 });
      const receive = (update: Uint8Array) => Y.applyUpdate(peer, update);
      doc.on('update', receive);
      try {
        doc.transact(() => {
          for (const [id, node] of root) {
            node.set('x', Number(id) + 10);
            node.set('y', Number(id) - 4);
          }
        });
        const moved = root.toJSON();
        expect(peer.getMap('root').toJSON()).toEqual(moved);
        undo.undo();
        expect(root.toJSON()).toEqual(original);
        expect(peer.getMap('root').toJSON()).toEqual(original);
        undo.redo();
        expect(root.toJSON()).toEqual(moved);
        expect(peer.getMap('root').toJSON()).toEqual(moved);
      } finally {
        doc.off('update', receive);
        undo.destroy();
      }
    } finally {
      doc.destroy();
      peer.destroy();
    }
  });

  it('keeps the store whole when one transaction splits and merges the same runs', () => {
    /** Each client's structs tile its clocks, and every map entry is the struct the store holds. */
    const assertStoreWhole = (doc: Y.Doc) => {
      for (const [, structs] of doc.store.clients) {
        for (let i = 0; i < structs.length; i++) {
          const struct = structs[i]!;
          expect(struct.length).toBeGreaterThan(0);
          const next = structs[i + 1];
          if (next) expect(next.id.clock).toBe(struct.id.clock + struct.length);
        }
      }
      const visit = (type: Y.AbstractType<Y.YEvent<any>>) => {
        for (const item of type._map.values()) {
          const held = doc.store.clients.get(item.id.client)!;
          expect(held[Y.findIndexSS(held, item.id.clock)]).toBe(item);
          if (item.content instanceof Y.ContentType) visit(item.content.type);
        }
      };
      for (const type of doc.share.values()) visit(type);
    };
    fc.assert(
      fc.property(
        fc.array(
          fc.array(
            fc.record({
              kind: fc.integer({ min: 0, max: 3 }),
              a: fc.nat(1000),
              b: fc.nat(1000),
            }),
            { minLength: 1, maxLength: 12 },
          ),
          { minLength: 1, maxLength: 8 },
        ),
        fc.boolean(),
        (transactions, gc) => {
          const doc = new Y.Doc({ gc });
          doc.clientID = 5;
          const peer = new Y.Doc();
          const text = doc.getText('text');
          const map = doc.getMap<number>('map');
          const model = { text: '', map: new Map<string, number>() };
          const receive = (update: Uint8Array) => Y.applyUpdate(peer, update);
          doc.on('update', receive);
          try {
            for (const operations of transactions) {
              // Inserting inside a run splits it; deleting across runs merges
              // what is left, all in one transaction.
              doc.transact(() => {
                for (const { kind, a, b } of operations) {
                  if (kind === 0) {
                    const at = a % (model.text.length + 1);
                    const value = 'x'.repeat(1 + (b % 5));
                    text.insert(at, value);
                    model.text =
                      model.text.slice(0, at) + value + model.text.slice(at);
                  } else if (kind === 1 && model.text.length) {
                    const at = a % model.text.length;
                    const count = Math.min(1 + (b % 9), model.text.length - at);
                    text.delete(at, count);
                    model.text =
                      model.text.slice(0, at) + model.text.slice(at + count);
                  } else if (kind === 2) {
                    map.set(String(a % 6), b);
                    model.map.set(String(a % 6), b);
                  } else {
                    map.delete(String(a % 6));
                    model.map.delete(String(a % 6));
                  }
                }
              });
              expect(text.toString()).toBe(model.text);
              expect(map.toJSON()).toEqual(Object.fromEntries(model.map));
              assertStoreWhole(doc);
              assertStoreWhole(peer);
              expect(peer.getText('text').toString()).toBe(model.text);
              expect(peer.getMap('map').toJSON()).toEqual(map.toJSON());
            }
            const restored = new Y.Doc();
            try {
              Y.applyUpdate(restored, Y.encodeStateAsUpdate(doc));
              expect(restored.getText('text').toString()).toBe(model.text);
              expect(restored.getMap('map').toJSON()).toEqual(map.toJSON());
            } finally {
              restored.destroy();
            }
          } finally {
            doc.off('update', receive);
            doc.destroy();
            peer.destroy();
          }
        },
      ),
      { numRuns: 200, seed: 20261203 },
    );
  });

  it('merges the structs a received delete leaves exactly as upstream does', () => {
    const writer = new Y.Doc();
    writer.clientID = 1;
    const receiver = new Y.Doc();
    receiver.clientID = 3;
    try {
      const nodes = writer.getMap<Y.Map<number>>('nodes');
      writer.transact(() => {
        for (let i = 0; i < 12; i++) {
          const node = new Y.Map<number>();
          nodes.set('n' + i, node);
          for (let f = 0; f < 3; f++) node.set('f' + f, i * 10 + f);
        }
      });
      Y.applyUpdate(receiver, Y.encodeStateAsUpdate(writer));
      const updates: Uint8Array[] = [];
      writer.on('update', (update: Uint8Array) => updates.push(update));
      writer.transact(() => {
        for (const i of [1, 2, 3, 7, 8, 11]) nodes.delete('n' + i);
      });
      Y.applyUpdate(receiver, updates[0]!);
      const layout = receiver.store.clients
        .get(1)!
        .map((s) => `${s.id.clock}+${s.length}${s.deleted ? 'd' : ''}`)
        .join(' ');
      // Captured from unmodified Yjs 13.6.30.
      expect(layout).toBe(
        '0+1 1+1 2+1 3+1 4+1d 5+3d 8+1d 9+3d 12+1d 13+3d 16+1 17+1 18+1 19+1 ' +
          '20+1 21+1 22+1 23+1 24+1 25+1 26+1 27+1 28+1d 29+3d 32+1d 33+3d ' +
          '36+1 37+1 38+1 39+1 40+1 41+1 42+1 43+1 44+1d 45+3d',
      );
    } finally {
      writer.destroy();
      receiver.destroy();
    }
  });
});
