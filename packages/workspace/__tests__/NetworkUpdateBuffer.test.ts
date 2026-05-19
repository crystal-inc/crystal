import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { NetworkUpdateBuffer } from '../src/atomic/NetworkUpdateBuffer';
import type { OutboundUpdateBroadcaster } from '../src/atomic/types';

function makeBroadcaster(): OutboundUpdateBroadcaster & { calls: Uint8Array[] } {
  const calls: Uint8Array[] = [];
  return {
    calls,
    send(update) { calls.push(update); },
  };
}

describe('NetworkUpdateBuffer', () => {
  it('accumulates updates between open and commit, sends one merged packet', () => {
    const ydoc = new Y.Doc();
    const broadcaster = makeBroadcaster();
    const buffer = new NetworkUpdateBuffer(ydoc, broadcaster, ydoc);

    buffer.open();
    ydoc.transact(() => { ydoc.getMap('m').set('a', 1); }, ydoc);
    ydoc.transact(() => { ydoc.getMap('m').set('b', 2); }, ydoc);
    buffer.commit();

    expect(broadcaster.calls).toHaveLength(1);
    expect(broadcaster.calls[0]!.byteLength).toBeGreaterThan(0);
  });

  it('drops updates on discard (no broadcaster call)', () => {
    const ydoc = new Y.Doc();
    const broadcaster = makeBroadcaster();
    const buffer = new NetworkUpdateBuffer(ydoc, broadcaster, ydoc);

    buffer.open();
    ydoc.transact(() => { ydoc.getMap('m').set('a', 1); }, ydoc);
    buffer.discard();

    expect(broadcaster.calls).toHaveLength(0);
  });

  it('ignores updates from foreign origins (forward-compat for remote peers)', () => {
    const ydoc = new Y.Doc();
    const broadcaster = makeBroadcaster();
    const localOrigin = ydoc;
    const remoteOrigin = { kind: 'remote' };
    const buffer = new NetworkUpdateBuffer(ydoc, broadcaster, localOrigin);

    buffer.open();
    // Foreign origin — should not be buffered (we don't re-broadcast peer updates)
    ydoc.transact(() => { ydoc.getMap('m').set('peer', 1); }, remoteOrigin);
    buffer.commit();

    expect(broadcaster.calls).toHaveLength(0);
  });

  it('does nothing when broadcaster is null (single-user mode)', () => {
    const ydoc = new Y.Doc();
    const buffer = new NetworkUpdateBuffer(ydoc, null, ydoc);
    buffer.open();
    ydoc.transact(() => { ydoc.getMap('m').set('a', 1); }, ydoc);
    expect(() => buffer.commit()).not.toThrow();
  });
});
