/**
 * Workspace realtime protocol v4 — the socket of a COMPACT document (`@repo/document-ops`).
 *
 * v3 carries Yjs updates and bootstraps a client from its state vector; v4 carries compact
 * batches and resumes a client from a CURSOR: the server sequence (and, when the client knows it,
 * the state hash) of the last batch it holds. One document is in exactly one format, so a room
 * only ever holds sockets of one protocol:
 *
 * - a v4 hello on a Yjs document is closed with {@link COMPACT_REALTIME_CLOSE_CODE.formatMismatch}
 *   (the client reconnects with v3);
 * - a v2 / v3 hello on a compact document is closed with `protocolRetired` (4426) and
 *   {@link COMPACT_DOCUMENT_CLOSE_REASON}. Every shipped v2/v3 client treats 4426 as terminal and
 *   asks the user to reload / upgrade; a client that knows v4 reads the reason and switches.
 *
 * Frames are JSON. Collaboration frames (cursors, selections, previews, receipts) are the v3
 * ones, unchanged ({@link CollaborationClientFrameSchema} / {@link CollaborationServerFrameSchema}).
 *
 * Client → server: `hello`, `batch`. Server → client: one hello answer (`accepted`,
 * `missingBatches`, `snapshotPointer` or `rejected`), then `batchAccepted` / `batchRejected` for
 * this client's batches, `headAdvanced` for every durable row (its own included), and
 * `snapshotRequired` / `permissionChanged` / `kicked`.
 *
 * Ordering: the answers to ONE client's batches arrive in the order it sent them; a
 * `headAdvanced` for another client's row may arrive after the `batchAccepted` of a later row of
 * its own. A client therefore tracks the contiguous sequence it has applied and replays a gap over
 * HTTP (`GET /rpc/documents/:id/updates?generation&afterSeq`, whose rows' bytes are encoded
 * `ClientBatch`es) rather than assuming frames arrive in sequence order.
 */
import { z } from 'zod';
import { DOCUMENT_OPS_LIMITS, type BroadcastBatch } from '@repo/document-ops';
import { RealtimeAuthorSchema, type RealtimeAuthor } from './author';
import { CollaborationGestureAssociationSchema } from './collaboration';
import { WORKSPACE_REALTIME_CLOSE_CODE } from './protocol';
import {
  broadcastBatchSchema,
  clientBatchSchema,
  documentOpRejectionSchema,
} from '../document-ops/contract';

/** v4 subprotocol names. The credential rides in the second slot, as in v3. */
export const WORKSPACE_COMPACT_SUBPROTOCOLS = {
  cookie: 'crystal-workspace-v4',
  bearer: 'crystal-workspace-bearer-v4',
} as const;

/** Close codes specific to v4 (the v3 codes in `WORKSPACE_REALTIME_CLOSE_CODE` still apply). */
export const COMPACT_REALTIME_CLOSE_CODE = {
  /** A v4 hello for a document that is not compact: reconnect with v3. */
  formatMismatch: 4427,
} as const;

/** Reason of the `protocolRetired` close a v2/v3 socket gets on a compact document. */
export const COMPACT_DOCUMENT_CLOSE_REASON = 'document format compact';
/** Reason of the `formatMismatch` close a v4 socket gets on a Yjs document. */
export const YJS_DOCUMENT_CLOSE_REASON = 'document format yjs';

/** The close a v2/v3 socket receives on a compact document. */
export const COMPACT_DOCUMENT_CLOSE = Object.freeze({
  code: WORKSPACE_REALTIME_CLOSE_CODE.protocolRetired,
  reason: COMPACT_DOCUMENT_CLOSE_REASON,
});

/** Whether a v2/v3 socket was closed because its document is compact (a v4 client should switch). */
export function isCompactDocumentClose(code: number, reason: string): boolean {
  return (
    code === COMPACT_DOCUMENT_CLOSE.code &&
    reason === COMPACT_DOCUMENT_CLOSE_REASON
  );
}

const id = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,511}$/);
const seq = z.number().int().nonnegative().safe();
const opId = z.string().min(1).max(DOCUMENT_OPS_LIMITS.maxIdLength);
const digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const accessSchema = z.enum(['owner', 'editor', 'commenter', 'viewer']);

/**
 * The head a client claims to hold. `stateHash` is optional: a client that received a batch
 * without its hash still holds a valid prefix of an immutable log. A claim the server cannot
 * verify is answered with a snapshot.
 */
export const CompactResumeCursorSchema = z
  .object({ generation: seq, serverSeq: seq, stateHash: digest.optional() })
  .strict();
export type CompactResumeCursor = z.infer<typeof CompactResumeCursorSchema>;

export const CompactHelloFrameSchema = z
  .object({
    kind: z.literal('hello'),
    documentId: id,
    roomId: id,
    cursor: CompactResumeCursorSchema.nullable(),
  })
  .strict();

export const CompactBatchFrameSchema = z
  .object({
    kind: z.literal('batch'),
    documentId: id,
    generation: seq,
    batch: clientBatchSchema,
    gesture: CollaborationGestureAssociationSchema.optional(),
  })
  .strict();

/** Every document frame a v4 client sends (collaboration frames are validated separately). */
export const CompactClientDocumentFrameSchema = z.discriminatedUnion('kind', [
  CompactHelloFrameSchema,
  CompactBatchFrameSchema,
]);
export type CompactClientDocumentFrame = z.infer<
  typeof CompactClientDocumentFrameSchema
>;

/** One durable row as the room sees it: the batch plus who wrote it and the state hash after it. */
export const CompactSequencedBatchSchema = z
  .object({
    batch: broadcastBatchSchema,
    stateHash: digest,
    author: RealtimeAuthorSchema,
  })
  .strict();
export type CompactSequencedBatch = Readonly<{
  batch: BroadcastBatch;
  stateHash: string;
  author: RealtimeAuthor;
}>;

/** Maximum rows inlined in a `missingBatches` hello; the rest is replayed over HTTP. */
export const COMPACT_HELLO_MAX_BATCHES = 64;

/** Why the transport refused a batch before (or instead of) `applyOps` judging it. */
export const COMPACT_BATCH_REFUSALS = [
  /** `applyOps` refused it: see `rejection`. */
  'invalid',
  /** The connection may not edit (viewer, commenter, revoked). */
  'forbidden',
  /** The document moved to another generation, or access changed under it. */
  'stale-permission',
  /** Over a size bound. */
  'too-large',
  /** Not a batch, or its op id was already used for different ops. */
  'malformed',
  'rate-limited',
] as const;
export type CompactBatchRefusal = (typeof COMPACT_BATCH_REFUSALS)[number];

const helloHead = {
  documentId: id,
  access: accessSchema,
  generation: seq,
  /** The durable head when the answer was built. */
  serverSeq: seq,
  stateHash: digest,
};

const compactServerFrameUnion = z.discriminatedUnion('kind', [
  /** The cursor IS the head: nothing to catch up on. */
  z.object({ kind: z.literal('accepted'), ...helloHead }).strict(),
  /**
   * The cursor was verified behind the head. `batches` are the first rows after it, in order;
   * when `complete` is false the client replays the rest after the last one over HTTP.
   */
  z
    .object({
      kind: z.literal('missingBatches'),
      ...helloHead,
      batches: z
        .array(CompactSequencedBatchSchema)
        .max(COMPACT_HELLO_MAX_BATCHES),
      complete: z.boolean(),
    })
    .strict(),
  /**
   * No usable cursor: download the snapshot at the head (`url`, the bytes are a
   * {@link decodeCompactSnapshotEnvelope} envelope whose SHA-256 is `digest`).
   */
  z
    .object({
      kind: z.literal('snapshotPointer'),
      ...helloHead,
      digest,
      byteLength: z.number().int().positive().safe(),
      url: z.string().max(4096),
    })
    .strict(),
  z
    .object({
      kind: z.literal('rejected'),
      reason: z.enum([
        'unauthenticated',
        'forbidden',
        'room-not-found',
        'document-not-found',
        'room-full',
        'rate-limited',
        'document-integrity',
      ]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('batchAccepted'),
      documentId: id,
      generation: seq,
      opId,
      seq,
      stateHash: digest,
    })
    .strict(),
  z
    .object({
      kind: z.literal('batchRejected'),
      documentId: id,
      generation: seq,
      opId,
      reason: z.enum(COMPACT_BATCH_REFUSALS),
      /** Present exactly when `reason` is `invalid`. */
      rejection: documentOpRejectionSchema.optional(),
    })
    .strict(),
  /**
   * The durable head reached `seq`. `batch` is row `seq` itself when the room could inline it;
   * otherwise the client replays everything after the sequence it holds over HTTP.
   */
  z
    .object({
      kind: z.literal('headAdvanced'),
      documentId: id,
      generation: seq,
      seq,
      stateHash: digest,
      author: RealtimeAuthorSchema,
      batch: broadcastBatchSchema.optional(),
    })
    .strict(),
  /** The generation changed: everything the client holds is void. Load a snapshot. */
  z
    .object({
      kind: z.literal('snapshotRequired'),
      documentId: id,
      generation: seq,
    })
    .strict(),
  z
    .object({
      kind: z.literal('permissionChanged'),
      documentId: id,
      generation: seq,
      access: accessSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('kicked'),
      documentId: id,
      generation: seq,
      reason: z.enum([
        'unauthenticated',
        'forbidden',
        'room-not-found',
        'document-not-found',
        'room-full',
        'rate-limited',
        'document-integrity',
      ]),
    })
    .strict(),
]);
/** Every v4 document frame the server sends. */
export const CompactServerFrameSchema = compactServerFrameUnion.refine(
  (frame) =>
    frame.kind !== 'batchRejected' ||
    (frame.reason === 'invalid') === (frame.rejection !== undefined),
  { message: 'rejection is present exactly for an invalid batch' },
);
export type CompactServerFrame = z.infer<typeof compactServerFrameUnion>;
export type CompactBatchRejectedFrame = Extract<
  CompactServerFrame,
  { kind: 'batchRejected' }
>;

// ── Snapshot envelope ───────────────────────────────────────────────────────────────────────────

const ENVELOPE_MAGIC = [0x43, 0x44, 0x52, 0x31]; // "CDR1"

/**
 * The bytes a compact document's snapshot is served as: `"CDR1" | u32 LE n | CDS2 (n bytes) |
 * resource roots` — the compact snapshot (`@repo/document-ops` `openSnapshot`) followed by the
 * resources the model does not carry (images, fonts, plugin data, ledgers) as ONE Yjs update
 * (possibly empty). Twin of the server runtime's `encodeCompactRuntimeSnapshot`; a server test
 * pins the two together.
 */
export function encodeCompactSnapshotEnvelope(
  compact: Uint8Array,
  resources: Uint8Array,
): Uint8Array {
  const out = new Uint8Array(8 + compact.byteLength + resources.byteLength);
  out.set(ENVELOPE_MAGIC, 0);
  new DataView(out.buffer).setUint32(4, compact.byteLength, true);
  out.set(compact, 8);
  out.set(resources, 8 + compact.byteLength);
  return out;
}

/** Splits an envelope, or `null` when the bytes are not one. Views share the input buffer. */
export function decodeCompactSnapshotEnvelope(
  bytes: Uint8Array,
): { compact: Uint8Array; resources: Uint8Array } | null {
  if (
    bytes.byteLength < 8 ||
    !ENVELOPE_MAGIC.every((byte, i) => bytes[i] === byte)
  )
    return null;
  const length = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(4, true);
  if (8 + length > bytes.byteLength) return null;
  return {
    compact: bytes.subarray(8, 8 + length),
    resources: bytes.subarray(8 + length),
  };
}

/** The largest batch a v4 socket frame carries (the server closes larger frames with 1013). */
export const COMPACT_MAX_FRAME_CHARACTERS = 2_000_000;
