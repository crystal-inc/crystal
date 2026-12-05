import * as Y from 'yjs';
import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';
export interface PendingRecoveryPart {
  readonly kind: 'document' | 'catalog';
  readonly accountId: string;
  readonly libraryId: string;
  readonly workspaceId?: string;
  readonly update: Uint8Array;
  readonly bootstrap?: unknown;
}
export async function capturePendingRecoveryDocuments(
  documents: readonly { doc: WorkspaceDoc; ref: WorkspaceRef }[],
  accountId: string,
) {
  const parts: PendingRecoveryPart[] = [];
  const missing = new Set<string>();
  for (const { doc, ref } of documents) {
    if (ref.origin.kind !== 'local' || ref.origin.accountId !== accountId)
      continue;
    const { snapshot, missingOverrideImages } =
      await doc.captureRecoverySnapshot();
    parts.push({
      kind: 'document',
      accountId,
      libraryId: ref.origin.libraryId,
      workspaceId: ref.workspaceId,
      update: snapshot.update,
    });
    for (const key of missingOverrideImages) missing.add(key);
  }
  return { parts, missingOverrideImages: [...missing] };
}

const magic = new TextEncoder().encode('CLRP1');
async function sha(bytes: Uint8Array) {
  return [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', Uint8Array.from(bytes).buffer),
    ),
  ]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
}
/** Emergency pending-state archive. This deliberately makes no complete-library-backup claim. */
export async function createPendingLocalRecovery(
  parts: readonly PendingRecoveryPart[],
): Promise<Uint8Array> {
  if (!parts.length) throw Error('No retained local state is available');
  const descriptors = await Promise.all(
    parts.map(async ({ update, ...part }) => ({
      ...part,
      length: update.byteLength,
      sha256: await sha(update),
    })),
  );
  const header = new TextEncoder().encode(
    JSON.stringify({
      version: 1,
      scope: 'pending-local-state',
      parts: descriptors,
    }),
  );
  if (header.byteLength > 1024 * 1024)
    throw Error('Too many recovery sections');
  const result = new Uint8Array(
    9 +
      header.byteLength +
      parts.reduce((sum, part) => sum + part.update.byteLength, 0),
  );
  result.set(magic);
  new DataView(result.buffer).setUint32(5, header.byteLength, true);
  result.set(header, 9);
  let offset = 9 + header.byteLength;
  for (const part of parts) {
    result.set(part.update, offset);
    offset += part.update.byteLength;
  }
  return result;
}
export async function decodePendingLocalRecovery(
  bytes: Uint8Array,
): Promise<readonly PendingRecoveryPart[]> {
  if (
    bytes.length < 9 ||
    !magic.every((value, index) => bytes[index] === value)
  )
    throw Error('Invalid pending recovery archive');
  const size = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(5, true);
  if (!size || size > 1024 * 1024 || 9 + size >= bytes.length)
    throw Error('Invalid pending recovery header');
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
    raw.scope !== 'pending-local-state' ||
    !('parts' in raw) ||
    !Array.isArray(raw.parts) ||
    !raw.parts.length ||
    Object.keys(raw).length !== 3
  )
    throw Error('Invalid pending recovery header');
  let offset = 9 + size;
  const result: PendingRecoveryPart[] = [];
  for (const entry of raw.parts) {
    if (
      typeof entry !== 'object' ||
      entry === null ||
      !['document', 'catalog'].includes(entry.kind) ||
      typeof entry.accountId !== 'string' ||
      !entry.accountId ||
      typeof entry.libraryId !== 'string' ||
      !entry.libraryId ||
      !Number.isSafeInteger(entry.length) ||
      entry.length < 2 ||
      offset + entry.length > bytes.length ||
      typeof entry.sha256 !== 'string' ||
      (entry.kind === 'document' &&
        (typeof entry.workspaceId !== 'string' || !entry.workspaceId))
    )
      throw Error('Invalid pending recovery section');
    const update = bytes.slice(offset, offset + entry.length);
    offset += entry.length;
    if ((await sha(update)) !== entry.sha256)
      throw Error('Damaged pending recovery section');
    const check = new Y.Doc();
    try {
      Y.applyUpdate(check, update);
      if (check.store.pendingStructs || check.store.pendingDs)
        throw Error('Incomplete pending recovery section');
    } finally {
      check.destroy();
    }
    result.push({
      kind: entry.kind,
      accountId: entry.accountId,
      libraryId: entry.libraryId,
      ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
      ...(entry.bootstrap === undefined ? {} : { bootstrap: entry.bootstrap }),
      update,
    });
  }
  if (offset !== bytes.length) throw Error('Trailing pending recovery data');
  return result;
}
