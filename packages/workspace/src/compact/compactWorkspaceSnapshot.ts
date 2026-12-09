/**
 * The self-contained state capture of a compact-backed workspace — what
 * `WorkspaceDoc.captureSnapshot()` returns in `update` and
 * `WorkspaceDoc.createEphemeralFromSnapshot()` rebuilds from.
 *
 * ```
 * "CWS1"  u32 cds2 length  CDS2 snapshot (every page decoded)
 *         u32 json length  pending ClientBatch[] as UTF-8 JSON
 *         u32 yjs length   resource Y.Doc update (images, fonts, plugin data, ledgers)
 * ```
 *
 * `WorkspaceDoc.captureSnapshot` writes the EFFECTIVE state, settled — its
 * pending batches folded into a copy of the committed state — so one state
 * captures to the same bytes before and after the server answers, and the
 * pending section is empty. A capture that does carry pending batches (a
 * future writer keeping them apart) is restored as the clone's own pending
 * batches, which its transport sequences. The magic is not a Yjs update
 * prefix, so a capture is never mistaken for one.
 */
import type { ClientBatch } from '@repo/document-ops';

const MAGIC = [0x43, 0x57, 0x53, 0x31]; // "CWS1"

export interface CompactWorkspaceCapture {
  readonly committed: Uint8Array;
  readonly pending: readonly ClientBatch[];
  readonly resources: Uint8Array;
}

export function isCompactWorkspaceCapture(bytes: Uint8Array): boolean {
  return (
    bytes.length >= MAGIC.length &&
    MAGIC.every((byte, at) => bytes[at] === byte)
  );
}

export function encodeCompactWorkspaceCapture(
  capture: CompactWorkspaceCapture,
): Uint8Array {
  const pending = new TextEncoder().encode(JSON.stringify(capture.pending));
  const sections = [capture.committed, pending, capture.resources];
  const out = new Uint8Array(
    MAGIC.length +
      sections.reduce((sum, section) => sum + 4 + section.length, 0),
  );
  out.set(MAGIC, 0);
  const view = new DataView(out.buffer);
  let at = MAGIC.length;
  for (const section of sections) {
    view.setUint32(at, section.length);
    out.set(section, at + 4);
    at += 4 + section.length;
  }
  return out;
}

export function decodeCompactWorkspaceCapture(
  bytes: Uint8Array,
): CompactWorkspaceCapture {
  if (!isCompactWorkspaceCapture(bytes))
    throw new Error('Not a compact workspace capture');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = MAGIC.length;
  const next = (): Uint8Array => {
    if (at + 4 > bytes.length)
      throw new Error('Truncated compact workspace capture');
    const length = view.getUint32(at);
    const start = at + 4;
    if (start + length > bytes.length)
      throw new Error('Truncated compact workspace capture');
    at = start + length;
    return bytes.subarray(start, start + length);
  };
  const committed = next();
  const pending = JSON.parse(new TextDecoder().decode(next())) as ClientBatch[];
  if (!Array.isArray(pending))
    throw new Error('Invalid compact workspace capture');
  const resources = next();
  return { committed, pending, resources };
}
