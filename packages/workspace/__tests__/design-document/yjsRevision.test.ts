import { expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createCacheScope, sha256 } from '@repo/shared';
import { createYjsRevision } from '../../src/design-document/yjsRevision';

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
