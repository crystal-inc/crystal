import { fc, it } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import * as Y from 'yjs';
import {
  captureAttachedState,
  encodeAttachedStateMissingFrom,
} from '@/features/editor/core/workspace/attachedStateCapture';

type Op =
  | { kind: 'type'; peer: number; at: number; text: string }
  | { kind: 'erase'; peer: number; at: number; length: number }
  | { kind: 'set'; peer: number; key: string; value: number }
  | { kind: 'unset'; peer: number; key: string }
  | { kind: 'push'; peer: number; values: number[] }
  | { kind: 'drop'; peer: number; at: number };

const PEERS = 3;
const CLIENT = 0;
const keys = fc.constantFrom('a', 'b', 'c');
const op = (peer: fc.Arbitrary<number>): fc.Arbitrary<Op> =>
  fc.oneof(
    fc.record({
      kind: fc.constant('type' as const),
      peer,
      at: fc.nat(40),
      text: fc.string({ minLength: 1, maxLength: 6 }),
    }),
    fc.record({
      kind: fc.constant('erase' as const),
      peer,
      at: fc.nat(40),
      length: fc.integer({ min: 1, max: 5 }),
    }),
    fc.record({
      kind: fc.constant('set' as const),
      peer,
      key: keys,
      value: fc.nat(9),
    }),
    fc.record({ kind: fc.constant('unset' as const), peer, key: keys }),
    fc.record({
      kind: fc.constant('push' as const),
      peer,
      values: fc.array(fc.nat(9), { minLength: 1, maxLength: 4 }),
    }),
    fc.record({ kind: fc.constant('drop' as const), peer, at: fc.nat(10) }),
  );

function apply(doc: Y.Doc, operation: Op): void {
  const text = doc.getText('text');
  const map = doc.getMap<number>('map');
  const list = doc.getArray<number>('list');
  switch (operation.kind) {
    case 'type':
      text.insert(Math.min(operation.at, text.length), operation.text);
      return;
    case 'erase': {
      const at = Math.min(operation.at, text.length);
      text.delete(at, Math.min(operation.length, text.length - at));
      return;
    }
    case 'set':
      map.set(operation.key, operation.value);
      return;
    case 'unset':
      map.delete(operation.key);
      return;
    case 'push':
      list.push(operation.values);
      return;
    case 'drop':
      if (list.length > 0) list.delete(Math.min(operation.at, list.length - 1));
  }
}

/** Peers that stay converged; every update is recorded in causal order. */
function history(ops: readonly Op[]): { updates: Uint8Array[]; client: Y.Doc } {
  const peers = Array.from({ length: PEERS }, (_, index) => {
    const doc = new Y.Doc();
    doc.clientID = 100 + index;
    return doc;
  });
  const updates: Uint8Array[] = [];
  for (const operation of ops) {
    const author = peers[operation.peer]!;
    const update = captureUpdate(author, () => apply(author, operation));
    if (update === null) continue;
    updates.push(update);
    for (const peer of peers) if (peer !== author) Y.applyUpdate(peer, update);
  }
  for (const peer of peers.slice(1)) peer.destroy();
  return { updates, client: peers[CLIENT]! };
}

function captureUpdate(doc: Y.Doc, write: () => void): Uint8Array | null {
  let captured: Uint8Array | null = null;
  const listener = (update: Uint8Array) => {
    captured = update;
  };
  doc.on('update', listener);
  try {
    write();
  } finally {
    doc.off('update', listener);
  }
  return captured;
}

function documentState(doc: Y.Doc): unknown {
  return {
    text: doc.getText('text').toString(),
    map: doc.getMap('map').toJSON(),
    list: doc.getArray('list').toArray(),
    stateVector: [...Y.decodeStateVector(Y.encodeStateVector(doc))].sort(),
  };
}

const scenario = fc.record({
  before: fc.array(op(fc.integer({ min: 0, max: PEERS - 1 })), {
    minLength: 1,
    maxLength: 30,
  }),
  serverShare: fc.double({ min: 0, max: 1, noNaN: true }),
  after: fc.array(op(fc.constant(CLIENT)), { maxLength: 10 }),
});

describe('attached state capture', () => {
  it.prop([scenario])(
    'is byte for byte what encoding the attach-time document against the server writes, and lands the same state as diffing its full encode',
    ({ before, serverShare }) => {
      const { updates, client } = history(before);
      const server = new Y.Doc();
      for (const update of updates.slice(
        0,
        Math.floor(updates.length * serverShare),
      ))
        Y.applyUpdate(server, update);
      const serverVector = Y.encodeStateVector(server);
      const full = Y.encodeStateAsUpdate(client);
      const capture = captureAttachedState(client);
      expect(capture.kind).toBe('bounded');
      const missing = encodeAttachedStateMissingFrom(capture, serverVector);
      expect(missing).toEqual(Y.encodeStateAsUpdate(client, serverVector));
      // The former capture diffed the full encode. Its bytes may spell a
      // struct's info differently (a parentSub bit that is never read when an
      // origin is present), so equivalence is the state either one lands.
      const viaDiff = new Y.Doc();
      Y.applyUpdate(viaDiff, Y.encodeStateAsUpdate(server));
      Y.applyUpdate(viaDiff, Y.diffUpdate(full, serverVector));
      Y.applyUpdate(server, missing);
      expect(documentState(server)).toEqual(documentState(viaDiff));
      expect(Y.encodeStateAsUpdate(server)).toEqual(
        Y.encodeStateAsUpdate(viaDiff),
      );
      viaDiff.destroy();
      client.destroy();
      server.destroy();
    },
  );

  it.prop([scenario])(
    'with later local edits uploaded separately, the server converges and receives nothing written after attach in the diff',
    ({ before, serverShare, after }) => {
      const { updates, client } = history(before);
      const server = new Y.Doc();
      for (const update of updates.slice(
        0,
        Math.floor(updates.length * serverShare),
      ))
        Y.applyUpdate(server, update);
      const capture = captureAttachedState(client);
      const attachVector = Y.decodeStateVector(Y.encodeStateVector(client));
      const later: Uint8Array[] = [];
      for (const operation of after) {
        const update = captureUpdate(client, () => apply(client, operation));
        if (update !== null) later.push(update);
      }
      const serverVector = Y.encodeStateVector(server);
      const missing = encodeAttachedStateMissingFrom(capture, serverVector);
      const from = Y.decodeStateVector(serverVector);
      for (const struct of Y.decodeUpdate(missing).structs) {
        const { client: id, clock } = struct.id;
        expect(clock).toBeGreaterThanOrEqual(from.get(id) ?? 0);
        expect(clock + struct.length).toBeLessThanOrEqual(
          attachVector.get(id) ?? 0,
        );
      }
      Y.applyUpdate(server, missing);
      for (const update of later) Y.applyUpdate(server, update);
      expect(documentState(server)).toEqual(documentState(client));
      expect(server.store.pendingStructs).toBeNull();
      client.destroy();
      server.destroy();
    },
  );
});
