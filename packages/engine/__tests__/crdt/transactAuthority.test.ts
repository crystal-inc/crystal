import { expect, it } from 'vitest';
import * as Y from 'yjs';
import * as transactions from '../../src/crdt/transact';
it('denies local writes without trusting a forged remote origin, while real remote updates survive', () => {
  const doc = new Y.Doc();
  const peer = new Y.Doc();
  const guard = () => {
    throw new Error('denied');
  };
  transactions.installLocalMutationGuard(doc, guard);
  expect(() =>
    transactions.transact(doc, { kind: 'remote' }, () =>
      doc.getMap('data').set('x', 1),
    ),
  ).toThrow('denied');
  peer.getMap('data').set('x', 2);
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(peer));
  expect(doc.getMap('data').get('x')).toBe(2);
  doc.destroy();
  peer.destroy();
});
it('an old disposer cannot remove a newer document registration or affect an independent document', () => {
  const doc = new Y.Doc();
  const other = new Y.Doc();
  const old = transactions.installLocalMutationGuard(doc, () => undefined);
  transactions.installLocalMutationGuard(doc, () => {
    throw new Error('new guard');
  });
  old();
  expect(() => transactions.transact(doc, null, () => undefined)).toThrow(
    'new guard',
  );
  expect(() =>
    transactions.transact(other, null, () => other.getMap().set('a', 1)),
  ).not.toThrow();
  doc.destroy();
  other.destroy();
});
