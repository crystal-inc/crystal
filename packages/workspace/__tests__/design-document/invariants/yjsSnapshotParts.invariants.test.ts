import { it, fc } from '@fast-check/vitest';
import { expect } from 'vitest';
import * as Y from 'yjs';
import { createYjsSnapshotParts } from '../../../src/design-document/yjsSnapshotParts';

function check(doc: Y.Doc, reader: ReturnType<typeof createYjsSnapshotParts>) {
  const snapshot = reader.capture();
  if (doc.store.pendingDs || doc.store.pendingStructs) {
    expect(snapshot).toBeUndefined();
    return;
  }
  expect(snapshot).toBeDefined();
  const raw = Buffer.concat(snapshot!.parts);
  expect(raw.equals(Y.encodeStateAsUpdate(doc))).toBe(true);
  expect(
    Buffer.concat([Uint8Array.of(0), snapshot!.deleteSet]).equals(
      Y.encodeStateAsUpdate(doc, snapshot!.vector),
    ),
  ).toBe(true);
}

it('reuses unchanged blocks, handles deletions inside one, and releases on clear and destroy', () => {
  const doc = new Y.Doc();
  const reader = createYjsSnapshotParts(doc);
  const items = doc.getMap('m');
  doc.transact(() => {
    for (let i = 0; i < 3200; i++) items.set(String(i), i);
  });
  const a = reader.capture()!;
  const saved = Buffer.concat(a.parts);
  items.set('tail', 1);
  const b = reader.capture()!;
  expect(b.parts[2]).toBe(a.parts[2]);
  const vector = Y.encodeStateVector(doc);
  items.delete('17');
  expect(Y.encodeStateVector(doc)).toEqual(vector);
  const c = reader.capture()!;
  expect(c.parts[2]).not.toBe(a.parts[2]);
  expect(c.parts[3]).toBe(a.parts[3]);
  check(doc, reader);
  expect(Buffer.concat(a.parts).equals(saved)).toBe(true);
  reader.clear();
  expect(reader.capture()!.parts[3]).not.toBe(a.parts[3]);
  doc.destroy();
  expect(reader.capture()).toBeUndefined();
});

it('rechecks tombstones of another client when their shared parent is collected', () => {
  const a = new Y.Doc(),
    b = new Y.Doc();
  const reader = createYjsSnapshotParts(a);
  a.getMap('root').set('child', new Y.Map());
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  const child = b.getMap<Y.Map<number>>('root').get('child')!;
  b.transact(() => {
    for (let i = 0; i < 2100; i++) child.set(String(i), i);
    for (let i = 0; i < 2100; i++) child.set(String(i), -i);
  });
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
  check(a, reader);
  a.getMap('root').delete('child');
  check(a, reader);
  a.destroy();
  b.destroy();
});

it('declines pending updates and active transactions, then recovers after observer writes', () => {
  const a = new Y.Doc(),
    b = new Y.Doc();
  const reader = createYjsSnapshotParts(a);
  const m = b.getMap('m');
  m.set('first', 1);
  const first = Y.encodeStateAsUpdate(b),
    vector = Y.encodeStateVector(b);
  m.set('second', 2);
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b, vector));
  expect(reader.capture()).toBeUndefined();
  Y.applyUpdate(a, first);
  check(a, reader);
  const local = a.getMap('m');
  local.observe((e) => {
    expect(reader.capture()).toBeUndefined();
    if (e.keysChanged.has('third')) local.set('fourth', 4);
  });
  a.transact(() => {
    local.set('third', 3);
    expect(reader.capture()).toBeUndefined();
  });
  check(a, reader);
  a.destroy();
  b.destroy();
});

it.prop([fc.boolean(), fc.array(fc.nat(), { minLength: 24, maxLength: 80 })], {
  numRuns: 100,
})(
  'matches canonical V1 with two authors, reordered delivery, text splits, GC and pure deletes',
  (gc, steps) => {
    const a = new Y.Doc({ gc }),
      b = new Y.Doc({ gc });
    const reader = createYjsSnapshotParts(a);
    const sent: Uint8Array[] = [];
    let vector = Y.encodeStateVector(b);
    for (const n of steps) {
      const doc = n % 2 ? a : b;
      const text = doc.getText('t'),
        map = doc.getMap('m');
      const use = Math.floor(n / 16);
      switch (Math.floor(n / 2) % 8) {
        case 0:
          text.insert(use % (text.length + 1), 'ab🌊de');
          break;
        case 1:
          if (text.length) text.delete(use % text.length, 1);
          break;
        case 2:
          map.set(String(use % 7), n);
          break;
        case 3:
          map.delete(String(use % 7));
          break;
        case 4:
          Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
          break;
        case 5:
          sent.push(Y.encodeStateAsUpdate(b, vector));
          vector = Y.encodeStateVector(b);
          break;
        case 6:
          if (sent.length) Y.applyUpdate(a, sent[use % sent.length]!);
          break;
        case 7:
          doc.getArray<number>('list').push([n, n + 1, n + 2]);
          break;
      }
      check(a, reader);
    }
    Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
    check(a, reader);
    a.destroy();
    b.destroy();
  },
);
