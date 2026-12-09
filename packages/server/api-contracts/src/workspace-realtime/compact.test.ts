import { describe, expect, it } from 'vitest';
import {
  COMPACT_DOCUMENT_CLOSE,
  CompactClientDocumentFrameSchema,
  CompactServerFrameSchema,
  WORKSPACE_COMPACT_SUBPROTOCOLS,
  decodeCompactSnapshotEnvelope,
  encodeCompactSnapshotEnvelope,
  isCompactDocumentClose,
} from './compact';
import {
  WORKSPACE_REALTIME_CLOSE_CODE,
  workspaceSubprotocolCloseCode,
} from './protocol';

const hash = `sha256:${'a'.repeat(64)}`;
const batch = {
  opId: 'op-1',
  baseSeq: 3,
  ops: [{ op: 'set', kind: 'node', id: 'n1', key: 'transform:x', value: 10 }],
};

describe('workspace realtime v4 (compact documents)', () => {
  it('admits v4 on each carrier and nowhere else', () => {
    expect(
      workspaceSubprotocolCloseCode(
        'cookie',
        WORKSPACE_COMPACT_SUBPROTOCOLS.cookie,
      ),
    ).toBeNull();
    expect(
      workspaceSubprotocolCloseCode(
        'bearer',
        WORKSPACE_COMPACT_SUBPROTOCOLS.bearer,
      ),
    ).toBeNull();
    expect(
      workspaceSubprotocolCloseCode(
        'cookie',
        WORKSPACE_COMPACT_SUBPROTOCOLS.bearer,
      ),
    ).toBeUndefined();
    expect(
      workspaceSubprotocolCloseCode(
        'bearer',
        WORKSPACE_COMPACT_SUBPROTOCOLS.cookie,
      ),
    ).toBeUndefined();
  });

  it('closes a v3 socket on a compact document with the code every v3 client treats as terminal', () => {
    expect(COMPACT_DOCUMENT_CLOSE.code).toBe(
      WORKSPACE_REALTIME_CLOSE_CODE.protocolRetired,
    );
    expect(
      isCompactDocumentClose(
        COMPACT_DOCUMENT_CLOSE.code,
        COMPACT_DOCUMENT_CLOSE.reason,
      ),
    ).toBe(true);
    expect(
      isCompactDocumentClose(
        COMPACT_DOCUMENT_CLOSE.code,
        'workspace protocol retired',
      ),
    ).toBe(false);
  });

  it('parses a hello with and without a state hash, and a batch frame', () => {
    for (const cursor of [
      null,
      { generation: 2, serverSeq: 3 },
      { generation: 2, serverSeq: 3, stateHash: hash },
    ]) {
      expect(
        CompactClientDocumentFrameSchema.safeParse({
          kind: 'hello',
          documentId: 'd',
          roomId: 'r',
          cursor,
        }).success,
      ).toBe(true);
    }
    expect(
      CompactClientDocumentFrameSchema.safeParse({
        kind: 'batch',
        documentId: 'd',
        generation: 2,
        batch,
      }).success,
    ).toBe(true);
    // A Yjs state vector is not part of v4.
    expect(
      CompactClientDocumentFrameSchema.safeParse({
        kind: 'hello',
        documentId: 'd',
        roomId: 'r',
        cursor: null,
        stateVector: '',
      }).success,
    ).toBe(false);
  });

  it('requires a typed rejection exactly for an invalid batch', () => {
    const base = {
      kind: 'batchRejected',
      documentId: 'd',
      generation: 2,
      opId: 'op-1',
    } as const;
    const rejection = {
      code: 'missing-parent',
      opIndex: 0,
      entityKind: 'node',
      entityId: 'n1',
      message: 'no parent',
    };
    expect(
      CompactServerFrameSchema.safeParse({
        ...base,
        reason: 'invalid',
        rejection,
      }).success,
    ).toBe(true);
    expect(
      CompactServerFrameSchema.safeParse({ ...base, reason: 'invalid' })
        .success,
    ).toBe(false);
    expect(
      CompactServerFrameSchema.safeParse({ ...base, reason: 'forbidden' })
        .success,
    ).toBe(true);
    expect(
      CompactServerFrameSchema.safeParse({
        ...base,
        reason: 'forbidden',
        rejection,
      }).success,
    ).toBe(false);
  });

  it('parses a head advance with and without its batch', () => {
    const head = {
      kind: 'headAdvanced',
      documentId: 'd',
      generation: 2,
      seq: 4,
      stateHash: hash,
      author: { kind: 'user' },
    };
    expect(CompactServerFrameSchema.safeParse(head).success).toBe(true);
    expect(
      CompactServerFrameSchema.safeParse({
        ...head,
        batch: { seq: 4, opId: 'op-1', actorId: 'u', ops: batch.ops },
      }).success,
    ).toBe(true);
  });

  it('round-trips the snapshot envelope and refuses foreign bytes', () => {
    const compact = new Uint8Array([1, 2, 3]);
    const resources = new Uint8Array([9, 8]);
    const decoded = decodeCompactSnapshotEnvelope(
      encodeCompactSnapshotEnvelope(compact, resources),
    );
    expect(decoded && [...decoded.compact]).toEqual([1, 2, 3]);
    expect(decoded && [...decoded.resources]).toEqual([9, 8]);
    expect(
      decodeCompactSnapshotEnvelope(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    ).toBeNull();
    const truncated = encodeCompactSnapshotEnvelope(
      compact,
      resources,
    ).subarray(0, 9);
    expect(decodeCompactSnapshotEnvelope(truncated)).toBeNull();
  });
});
