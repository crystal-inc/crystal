import { it, fc } from '@fast-check/vitest';
import { attachYjsHistoryRecorder } from '@repo/engine/history';
import { createNode } from '@repo/engine/nodes';
import { expect } from 'vitest';
import * as Y from 'yjs';
import { createYjsSnapshotParts } from '../../../src/design-document/yjsSnapshotParts';
import { WorkspaceTesting } from '../../../src/testing';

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

/** Keep what `doc` deletes for undo, and let go of the oldest deletion on call. */
function keepDeletions(doc: Y.Doc, root: string) {
  const kept: (() => void)[] = [];
  attachYjsHistoryRecorder(doc, {
    roots: new Map([[root, doc.getMap(root)]]),
    accepts: () => true,
    retainDeletions: () => true,
    onBatch: ({ retention }) => {
      if (retention) kept.push(() => retention.release());
    },
  });
  return () => kept.shift()?.();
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

it('matches the document after its undo history is cleared', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'w',
    backend: 'yjs',
    imageStore: null,
  });
  const reader = doc.createSnapshotParts()!;
  const scene = doc.getPages()[0]!.sceneGraph;
  const layer = createNode('rect');
  scene.addNode(layer);
  scene.removeNode(layer.id);
  check(doc.ydoc, reader);
  doc.undo.clear();
  check(doc.ydoc, reader);
  await doc.destroy();
});

it('encodes again only the blocks with deletions once undo lets go of one', () => {
  const doc = new Y.Doc();
  const reader = createYjsSnapshotParts(doc);
  const forget = keepDeletions(doc, 'nodes');
  const nodes = doc.getMap<Y.Map<number>>('nodes');
  doc.transact(() => {
    nodes.set('gone', new Y.Map<number>([['x', 1]]));
    for (let i = 0; i < 1500; i++) nodes.set(String(i), new Y.Map<number>());
  });
  nodes.delete('gone');
  const before = reader.capture()!;
  forget();
  const after = reader.capture()!;
  expect(after.parts[2]!.length).toBeLessThan(before.parts[2]!.length);
  expect(after.parts[3]).toBe(before.parts[3]);
  check(doc, reader);
  doc.destroy();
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
  'matches canonical V1 with two authors, reordered delivery, text splits, GC, pure deletes and deletions undo lets go of',
  (gc, steps) => {
    const a = new Y.Doc({ gc }),
      b = new Y.Doc({ gc });
    const reader = createYjsSnapshotParts(a);
    const forget = keepDeletions(a, 'nodes');
    const sent: Uint8Array[] = [];
    let vector = Y.encodeStateVector(b);
    for (const n of steps) {
      const doc = n % 2 ? a : b;
      const text = doc.getText('t'),
        map = doc.getMap('m'),
        nodes = doc.getMap<Y.Map<number>>('nodes');
      const use = Math.floor(n / 16);
      switch (Math.floor(n / 2) % 11) {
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
        case 8:
          if (use % 3) nodes.get(String(use % 3))?.set('x', n);
          else nodes.set(String(n % 3), new Y.Map<number>([['x', n]]));
          break;
        case 9:
          nodes.delete(String(use % 3));
          break;
        case 10:
          forget();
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
