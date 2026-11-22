import * as Y from 'yjs';
import {
  parseWorkspaceRef,
  type WorkspaceRef,
  type WorkspaceDoc,
} from '@repo/workspace';
import type { LocalRecoveryFile } from './saveLocalRecovery';
const MAGIC = new TextEncoder().encode('CLRC1');
async function digest(bytes: Uint8Array) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer),
    ),
  ]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}
/** Explicit emergency export of full Yjs state, including pending bytes and all canonical roots. */
export async function createLocalDocumentRecovery(
  doc: WorkspaceDoc,
  reference: WorkspaceRef,
): Promise<LocalRecoveryFile> {
  const ref = parseWorkspaceRef(reference);
  if (ref.origin.kind !== 'local' || ref.workspaceId !== doc.id)
    throw Error('Recovery identity does not match this local file');
  const { snapshot, missingOverrideImages } =
    await doc.captureRecoverySnapshot();
  const update = snapshot.update;
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      scope: 'document',
      reference: ref,
      length: update.byteLength,
      digest: await digest(update),
    }),
  );
  const result = new Uint8Array(9 + header.byteLength + update.byteLength);
  result.set(MAGIC);
  new DataView(result.buffer).setUint32(5, header.byteLength, true);
  result.set(header, 9);
  result.set(update, 9 + header.byteLength);
  return { bytes: result, missingOverrideImages };
}
export async function decodeLocalDocumentRecovery(
  bytes: Uint8Array,
): Promise<{ reference: WorkspaceRef; update: Uint8Array }> {
  if (
    bytes.byteLength < 9 ||
    !MAGIC.every((byte, index) => bytes[index] === byte)
  )
    throw Error('Invalid Crystal recovery file');
  const size = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(5, true);
  if (size > 16 * 1024 || size === 0 || 9 + size >= bytes.byteLength)
    throw Error('Invalid Crystal recovery header');
  const raw: unknown = JSON.parse(
    new TextDecoder('utf-8', { fatal: true }).decode(
      bytes.subarray(9, 9 + size),
    ),
  );
  if (
    typeof raw !== 'object' ||
    raw === null ||
    !('version' in raw) ||
    raw.version !== 1 ||
    !('scope' in raw) ||
    raw.scope !== 'document' ||
    !('reference' in raw) ||
    !('length' in raw) ||
    !('digest' in raw) ||
    Object.keys(raw).length !== 5
  )
    throw Error('Unsupported Crystal recovery file');
  const reference = parseWorkspaceRef(raw.reference),
    update = bytes.slice(9 + size);
  if (
    reference.origin.kind !== 'local' ||
    raw.length !== update.byteLength ||
    raw.digest !== (await digest(update))
  )
    throw Error('Crystal recovery file is incomplete or damaged');
  const check = new Y.Doc();
  try {
    Y.applyUpdate(check, update);
    if (check.store.pendingStructs || check.store.pendingDs)
      throw Error('Crystal recovery file has incomplete data');
  } finally {
    check.destroy();
  }
  return { reference, update };
}
