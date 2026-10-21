import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  captureAttachedState,
  encodeAttachedStateMissingFrom,
} from '@/features/editor/core/workspace/attachedStateCapture';

describe('captureAttachedState', () => {
  it('keeps a state vector and delete set rather than encoding the document', () => {
    const doc = new Y.Doc();
    const text = doc.getText('text');
    text.insert(0, 'x'.repeat(100_000));
    text.delete(10, 5);
    const capture = captureAttachedState(doc);
    if (capture.kind !== 'bounded')
      throw new Error('expected a bounded capture');
    // The delete set, not the 100 kB of content.
    expect(capture.deleteSet.byteLength).toBeLessThan(16);
    expect(
      encodeAttachedStateMissingFrom(capture, Y.encodeStateVector(doc)),
    ).toEqual(Uint8Array.from([0, ...capture.deleteSet]));
  });

  it('cuts a struct merged with typing after attach back at the attach clock', () => {
    const doc = new Y.Doc();
    const text = doc.getText('text');
    text.insert(0, 'abc');
    const capture = captureAttachedState(doc);
    text.insert(3, 'def');
    // One struct now spans the attach boundary.
    expect(doc.store.clients.get(doc.clientID)).toHaveLength(1);
    const missing = encodeAttachedStateMissingFrom(
      capture,
      new Uint8Array([0]),
    );
    const server = new Y.Doc();
    Y.applyUpdate(server, missing);
    expect(server.getText('text').toString()).toBe('abc');
    expect(
      Y.decodeUpdate(missing).structs.map((struct) => struct.length),
    ).toEqual([3]);
  });

  it('falls back to the full encode while the store holds pending structs', () => {
    const source = new Y.Doc();
    const first = captureUpdateOf(source, () =>
      source.getText('text').insert(0, 'a'),
    );
    const second = captureUpdateOf(source, () =>
      source.getText('text').insert(1, 'b'),
    );
    const doc = new Y.Doc();
    Y.applyUpdate(doc, second);
    expect(doc.store.pendingStructs).not.toBeNull();
    const capture = captureAttachedState(doc);
    expect(capture.kind).toBe('encoded');
    const server = new Y.Doc();
    Y.applyUpdate(server, first);
    Y.applyUpdate(
      server,
      encodeAttachedStateMissingFrom(capture, Y.encodeStateVector(server)),
    );
    expect(server.getText('text').toString()).toBe('ab');
  });
});

function captureUpdateOf(doc: Y.Doc, write: () => void): Uint8Array {
  let captured: Uint8Array | null = null;
  const listener = (update: Uint8Array) => {
    captured = update;
  };
  doc.on('update', listener);
  write();
  doc.off('update', listener);
  if (captured === null) throw new Error('no update');
  return captured;
}
