import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { updateCoversServerStateVector } from '@/features/editor/core/workspace/documentSync/bootstrapCoverage';

function doc(clientID: number): Y.Doc {
  const value = new Y.Doc();
  value.clientID = clientID;
  return value;
}

const sv = (value: Y.Doc) => Y.decodeStateVector(Y.encodeStateVector(value));

/** The exact check the shortcut stands in for: integrate both into a copy. */
function exactlyCovers(local: Y.Doc, update: Uint8Array, server: Y.Doc) {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(local));
  Y.applyUpdate(copy, update);
  const applied = sv(copy);
  return [...sv(server)].every(
    ([id, clock]) => (applied.get(id) ?? 0) >= clock,
  );
}

/** A server that has everything `local` has, plus edits of two other clients. */
function divergedPair() {
  const local = doc(1);
  local.getMap('m').set('a', 1);
  const server = doc(2);
  Y.applyUpdate(server, Y.encodeStateAsUpdate(local));
  server.getMap('m').set('b', 2);
  const third = doc(3);
  Y.applyUpdate(third, Y.encodeStateAsUpdate(server));
  third.getArray('list').insert(0, ['x', 'y']);
  Y.applyUpdate(server, Y.encodeStateAsUpdate(third));
  return { local, server, third };
}

describe('updateCoversServerStateVector', () => {
  it('accepts the sync a server sends for the local state vector', () => {
    const { local, server } = divergedPair();
    const sync = Y.encodeStateAsUpdate(server, Y.encodeStateVector(local));
    expect(updateCoversServerStateVector(sv(local), sync, sv(server))).toBe(
      true,
    );
    expect(exactlyCovers(local, sync, server)).toBe(true);
  });

  it('refuses an update that starts past the local clock', () => {
    const { local, server, third } = divergedPair();
    third.getArray('list').insert(2, ['z']);
    Y.applyUpdate(server, Y.encodeStateAsUpdate(third));
    // Everything after the first of client 3's edits: a gap behind it.
    const ahead = new Map(sv(local));
    ahead.set(3, 1);
    const sync = Y.encodeStateAsUpdate(server, Y.encodeStateVector(local));
    const withGap = Y.diffUpdate(sync, encodeStateVector(ahead));
    expect(updateCoversServerStateVector(sv(local), withGap, sv(server))).toBe(
      false,
    );
    expect(exactlyCovers(local, withGap, server)).toBe(false);
  });

  it('refuses an update that does not reach the server state vector', () => {
    const { local, server } = divergedPair();
    const partial = Y.encodeStateAsUpdate(server, Y.encodeStateVector(local));
    const more = doc(4);
    Y.applyUpdate(more, Y.encodeStateAsUpdate(server));
    more.getMap('m').set('c', 3);
    Y.applyUpdate(server, Y.encodeStateAsUpdate(more));
    expect(updateCoversServerStateVector(sv(local), partial, sv(server))).toBe(
      false,
    );
    expect(exactlyCovers(local, partial, server)).toBe(false);
  });
});

/** Y has no public encoder for a bare state vector; diffUpdate only reads it. */
function encodeStateVector(stateVector: Map<number, number>): Uint8Array {
  const entries = [...stateVector];
  const bytes: number[] = [];
  const varUint = (value: number) => {
    while (value > 0x7f) {
      bytes.push((value & 0x7f) | 0x80);
      value >>>= 7;
    }
    bytes.push(value);
  };
  varUint(entries.length);
  for (const [client, clock] of entries) {
    varUint(client);
    varUint(clock);
  }
  return new Uint8Array(bytes);
}
