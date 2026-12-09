import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createCacheScope, sha256 } from '@repo/shared';
import { createYjsRevision } from '../../src/design-document/yjsRevision';

vi.mock('yjs', async (importOriginal) => {
  const yjs = await importOriginal<typeof import('yjs')>();
  return { ...yjs, snapshot: vi.fn(yjs.snapshot) };
});

it('keeps the canonical state and deletion identity through local, remote, nested and queued writes', () => {
  const doc = new Y.Doc(),
    peer = new Y.Doc();
  const scope = createCacheScope();
  const revision = createYjsRevision(doc, scope);
  const check = () =>
    expect(revision.read()).toBe(sha256(Y.encodeSnapshot(Y.snapshot(doc))));
  const root = doc.getMap('root'),
    remote = peer.getMap('root');
  check();
  doc.on('afterTransaction', check);
  doc.on('afterAllTransactions', check);
  for (let i = 0; i < 48; i++) {
    doc.transact(() => {
      root.set('a', i);
      check();
      doc.transact(() => {
        root.set('b', i);
        check();
      });
      if (i % 3 === 0) root.delete('a');
      check();
    });
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(peer)));
    peer.transact(() => {
      const nested = new Y.Map();
      remote.set('tree', nested);
      nested.set('child', i);
      remote.delete('tree');
      if (i % 2 === 0) remote.delete('b');
    });
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(doc)));
    check();
  }
  doc.once('afterTransaction', () => {
    root.set('first-queued', true);
    check();
    root.set('second-queued', true);
    check();
  });
  root.set('trigger', true);
  check();
  revision.dispose();
  scope.dispose();
  root.set('after-disposal', true);
  check();
  doc.destroy();
  peer.destroy();
});

it('does not inspect old, unchanged structs for a new scalar revision', () => {
  const doc = new Y.Doc();
  const scope = createCacheScope();
  const revision = createYjsRevision(doc, scope);
  const root = doc.getMap('root');
  doc.transact(() => {
    for (let i = 0; i < 1000; i++) root.set(String(i), i);
  });
  const unchanged = doc.store.clients.get(doc.clientID)![500]!;
  const accessed = vi.spyOn(unchanged, 'deleted', 'get');
  revision.read();
  expect(accessed).toHaveBeenCalled();
  accessed.mockClear();
  root.set('0', 2);
  revision.read();
  expect(accessed).not.toHaveBeenCalled();
  accessed.mockRestore();
  revision.dispose();
  scope.dispose();
  doc.destroy();
});

it('folds unread transactions into the retained identity instead of rebuilding it', () => {
  const doc = new Y.Doc();
  const scope = createCacheScope();
  const revision = createYjsRevision(doc, scope);
  const root = doc.getMap('root');
  const canonical = () => sha256(Y.encodeSnapshot(Y.snapshot(doc)));
  const rebuilt = vi.mocked(Y.snapshot);
  try {
    doc.transact(() => {
      for (let i = 0; i < 200; i++) root.set(String(i), i);
    });
    revision.read();
    rebuilt.mockClear();
    // Many unread transactions, deletions and inserts, then one read.
    for (let i = 0; i < 200; i += 2) root.delete(String(i));
    for (let i = 1; i < 200; i += 2) root.set(String(i), 'overwrite');
    const value = revision.read();
    expect(rebuilt).not.toHaveBeenCalled();
    expect(value).toBe(canonical());
    rebuilt.mockClear();
    expect(revision.read()).toBe(value);
    expect(rebuilt).not.toHaveBeenCalled();
    revision.dispose();
    root.delete('1');
    expect(revision.read()).toBe(canonical());
  } finally {
    revision.dispose();
    scope.dispose();
    doc.destroy();
  }
});

it('re-encodes interior deletions correctly across window boundaries', () => {
  const doc = new Y.Doc();
  const scope = createCacheScope();
  const revision = createYjsRevision(doc, scope);
  const root = doc.getMap<number>('root');
  const canonical = () => sha256(Y.encodeSnapshot(Y.snapshot(doc)));
  // Key i is the item at clock i.
  const remove = (from: number, to: number) =>
    doc.transact(() => {
      for (let i = from; i < to; i++) root.delete(String(i));
    });
  try {
    doc.transact(() => {
      for (let i = 0; i < 20_000; i++) root.set(String(i), i);
    });
    doc.transact(() => {
      for (let i = 0; i < 20_000; i += 3) root.delete(String(i));
    });
    expect(revision.read()).toBe(canonical());
    // Either side of a window boundary, a range spanning several windows,
    // and one coalescing existing ranges.
    for (const [from, to] of [
      [4094, 4095],
      [4097, 4098],
      [5000, 13_000],
      [16_385, 16_386],
      [1, 3],
    ] as const) {
      remove(from, to);
      expect(revision.read()).toBe(canonical());
    }
  } finally {
    revision.dispose();
    scope.dispose();
    doc.destroy();
  }
});
