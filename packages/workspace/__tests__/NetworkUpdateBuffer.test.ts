import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { NetworkUpdateBuffer } from '../src/atomic/NetworkUpdateBuffer';
import type { OutboundUpdateBroadcaster } from '../src/atomic/types';

function makeBroadcaster(): OutboundUpdateBroadcaster & {
  calls: Uint8Array[];
} {
  const calls: Uint8Array[] = [];
  return {
    calls,
    send(update) {
      calls.push(update);
    },
  };
}

describe('NetworkUpdateBuffer', () => {
  it('ships one complete local packet and suppresses discarded or foreign writes', () => {
    const doc = new Y.Doc();
    const peer = new Y.Doc();
    const broadcaster = makeBroadcaster();
    const buffer = new NetworkUpdateBuffer(doc, broadcaster, doc);
    const map = doc.getMap('m');

    try {
      buffer.open();
      doc.transact(() => map.set('a', 1), doc);
      doc.transact(() => map.set('b', 2), doc);
      expect(broadcaster.calls).toHaveLength(0);
      buffer.commit();
      expect(broadcaster.calls).toHaveLength(1);
      Y.applyUpdate(peer, broadcaster.calls[0]!);
      expect(peer.getMap('m').toJSON()).toEqual({ a: 1, b: 2 });
      expect(peer.store.pendingStructs).toBeNull();

      buffer.open();
      doc.transact(() => map.set('discarded', 3), doc);
      buffer.discard();
      expect(broadcaster.calls).toHaveLength(1);

      buffer.open();
      doc.transact(() => map.set('foreign', 4), { kind: 'remote' });
      buffer.commit();
      expect(broadcaster.calls).toHaveLength(1);
    } finally {
      buffer.discard();
      doc.destroy();
      peer.destroy();
    }
  });

  it.each(['commit', 'discard'] as const)(
    'avoids encoding unused updates and permits reuse after %s',
    (terminal) => {
      const ydoc = new Y.Doc();
      const buffer = new NetworkUpdateBuffer(ydoc, null, ydoc);
      const emit = vi.spyOn(ydoc, 'emit');
      try {
        buffer.open();
        expect(() => buffer.open()).toThrow('already open');
        ydoc.transact(() => {
          ydoc.getMap('m').set('a', 1);
        }, ydoc);
        buffer[terminal]();
        buffer.open();
        ydoc.transact(() => {
          ydoc.getMap('m').set('b', 2);
        }, ydoc);
        buffer.commit();
        expect(ydoc.getMap('m').toJSON()).toEqual({ a: 1, b: 2 });
        // Yjs emits `update` only after encoding it. A receiverless buffer must
        // not turn canonical edits into bytes that nobody will consume.
        expect(
          emit.mock.calls.filter(([event]) => event === 'update'),
        ).toHaveLength(0);
      } finally {
        buffer.discard();
        emit.mockRestore();
        ydoc.destroy();
      }
    },
  );

  it('preserves an independent update receiver without its own broadcaster', () => {
    const ydoc = new Y.Doc();
    const peer = new Y.Doc();
    const received: Uint8Array[] = [];
    const receive = (update: Uint8Array) => {
      received.push(update);
      Y.applyUpdate(peer, update);
    };
    const buffer = new NetworkUpdateBuffer(ydoc, null, ydoc);
    ydoc.on('update', receive);
    try {
      buffer.open();
      ydoc.transact(() => {
        ydoc.getMap('m').set('a', 1);
      }, ydoc);
      buffer.commit();
      ydoc.transact(() => {
        ydoc.getMap('m').set('b', 2);
      }, ydoc);
      expect(received).toHaveLength(2);
      expect(peer.getMap('m').toJSON()).toEqual({ a: 1, b: 2 });
    } finally {
      buffer.discard();
      ydoc.off('update', receive);
      peer.destroy();
      ydoc.destroy();
    }
  });
});
it('releases capture even when a broadcaster throws after durable publication', () => {
  const doc = new Y.Doc();
  const send = vi.fn(() => {
    throw new Error('transport closed');
  });
  const buffer = new NetworkUpdateBuffer(doc, { send }, doc);
  buffer.open();
  doc.transact(() => doc.getMap('data').set('key', 1), doc);
  expect(() => buffer.commit()).toThrow('transport closed');
  expect(() => buffer.open()).not.toThrow();
  buffer.discard();
  doc.destroy();
});
