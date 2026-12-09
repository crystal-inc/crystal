/**
 * Byte encodings of the compact model.
 *
 * SNAPSHOT — a state at its head. New snapshots are `CDS2` (`./snapshot/v2`):
 * binary, value-interned, chunked per page so the active page can be decoded
 * without the rest (`openSnapshot`). `CDS1` (`./snapshot/v1`), the JSON-header
 * encoding it replaces, still decodes.
 *
 * BATCH — a `ClientBatch` as UTF-8 JSON, which is also its wire form inside a
 * realtime frame. Decoding yields `unknown`: the transport validates structure
 * (`@repo/api-contracts` document-ops schemas) and `applyOps` the semantics.
 */
import type { CompactDocumentState } from './state';
import type { ClientBatch } from './types';
import { CompactSnapshotError } from './snapshot/errors';
import { CDS1_MAGIC, decodeSnapshotV1 } from './snapshot/v1';
import {
  CDS2_MAGIC,
  encodeSnapshotV2,
  openSnapshotV2,
  type EncodeSnapshotOptions,
  type SnapshotReader,
} from './snapshot/v2';

/** The encoding `encodeSnapshot` writes. */
export const COMPACT_SNAPSHOT_VERSION = 2;

const hasMagic = (bytes: Uint8Array, magic: readonly number[]) =>
  bytes.byteLength >= 8 && magic.every((byte, i) => bytes[i] === byte);

/** The snapshot encoding of `bytes` (1 or 2), or `null` when it is not a compact snapshot. */
export function compactSnapshotVersion(bytes: Uint8Array): 1 | 2 | null {
  if (hasMagic(bytes, CDS2_MAGIC)) return 2;
  if (hasMagic(bytes, CDS1_MAGIC)) return 1;
  return null;
}

export function isCompactSnapshot(bytes: Uint8Array): boolean {
  return compactSnapshotVersion(bytes) !== null;
}

/** The CDS2 bytes of a state. Same state, same bytes. */
export function encodeSnapshot(
  state: CompactDocumentState,
  options?: EncodeSnapshotOptions,
): Uint8Array {
  return encodeSnapshotV2(state, options);
}

/** Decode a whole snapshot (CDS1 or CDS2). A settled snapshot's cells get clock `(seq, -1)`. */
export function decodeSnapshot(bytes: Uint8Array): CompactDocumentState {
  return openSnapshot(bytes).loadAll();
}

/**
 * Open a snapshot for lazy, per-page decoding. A CDS1 snapshot has no page
 * chunks: it decodes whole at open and reports no `pageIds`.
 */
export function openSnapshot(bytes: Uint8Array): SnapshotReader {
  const version = compactSnapshotVersion(bytes);
  if (version === 2) return openSnapshotV2(bytes);
  if (version === 1) {
    const state = decodeSnapshotV1(bytes);
    return {
      headSeq: state.headSeq,
      state,
      pageIds: [],
      isLoaded: () => true,
      createPageNodeLookup: () => () => false,
      loadPage: () => {},
      loadAll: () => state,
    };
  }
  throw new CompactSnapshotError('not a compact snapshot');
}

export function encodeBatch(batch: ClientBatch): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(batch));
}

/** The parsed JSON of a batch's bytes — NOT yet validated — or `null`. */
export function decodeBatch(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
}

export { CompactSnapshotError };
