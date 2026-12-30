/**
 * Where a document's images live when they are not inside the document.
 *
 * A document references an image by its SHA-256 (`computeImageHash`). Bytes
 * under such a key are handed to the store, not written into the Yjs
 * `images` map, so they are never part of a snapshot, a bootstrap or the
 * document's IndexedDB copy. Keys minted before SHA-256 (40-hex FNV) stay in
 * the map and are read from there.
 *
 * The acquired document owns its store (the editor, a preview, an export
 * borrow that owner). A per-open override separates native libraries from
 * the host's default provider, even when document ids coincide. The host decides how it
 * keeps bytes (memory, a local cache, the server); the document only needs:
 */
export interface WorkspaceImageStore {
  /** Bytes already held in memory, synchronously; `null` when not (yet) loaded. */
  peek(key: string): Uint8Array | null;
  /**
   * Take ownership of bytes the document now references. Returns at once; the
   * store owes the document that these bytes reach wherever the document's
   * updates go before any update that references them does.
   */
  put(key: string, bytes: Uint8Array): void;
  /**
   * `null` when `put` takes `byteLength` more bytes now, otherwise a promise to
   * ask again after. For a store that bounds the bytes it has not written yet:
   * a producer of many images waits here, where `put` would refuse them.
   */
  room?(byteLength: number): Promise<void> | null;
  /** A durable store can drain a batch before the next import batch arrives. */
  flush?(): Promise<void>;
  /** Bytes from wherever the store can reach them; `null` when nowhere has them. */
  load(key: string): Promise<Uint8Array | null>;
}

export type WorkspaceImageStoreProvider = (
  workspaceId: string,
) => WorkspaceImageStore | null;

let provider: WorkspaceImageStoreProvider | null = null;

/**
 * Installed once by the host, before documents open. Without one every image
 * is kept in the document, as before.
 */
export function installWorkspaceImageStoreProvider(
  next: WorkspaceImageStoreProvider | null,
): void {
  provider = next;
}

/** @internal Read by `WorkspaceDoc` when it is constructed. */
export function resolveWorkspaceImageStore(
  workspaceId: string,
): WorkspaceImageStore | null {
  return provider?.(workspaceId) ?? null;
}

/**
 * Bytes a document holds outside itself, without the document open: a copy
 * pasted after its source closed. `null` when no store is installed or none
 * can reach them.
 */
export async function loadWorkspaceImage(
  workspaceId: string,
  key: string,
): Promise<Uint8Array | null> {
  return (await resolveWorkspaceImageStore(workspaceId)?.load(key)) ?? null;
}
