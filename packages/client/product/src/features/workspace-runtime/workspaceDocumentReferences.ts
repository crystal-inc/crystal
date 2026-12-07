import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';

// Exact document ownership metadata, with the same lifetime as the open doc.
// Keep this independent of service construction so editor consumers can read
// the canonical reference without importing the document-opening graph.
const references = new WeakMap<object, WorkspaceRef>();
export type WorkspaceDocumentImageReader = (
  key: string,
) => Promise<Uint8Array | null>;
type ImageReader = WorkspaceDocumentImageReader;
const imageReaders = new WeakMap<object, ImageReader>();
export function getWorkspaceDocumentImageReader(
  doc: object,
): ImageReader | undefined {
  return imageReaders.get(doc);
}

/** An image's bytes for `doc`: through its registered reader, else from the document itself. */
export function readWorkspaceDocumentImage(
  doc: WorkspaceDoc,
  key: string,
): Promise<Uint8Array | null> {
  const reader = imageReaders.get(doc);
  return reader ? reader(key) : doc.loadImage(key);
}

export function getWorkspaceDocumentRef(doc: object): WorkspaceRef | undefined {
  return references.get(doc);
}

/**
 * Which store each document id opened in this process lives in. A workspace id never
 * changes origin, so this index stays true after its document closes; it grows by one
 * short string per document opened. It lets a caller holding only an id (the agent
 * service) route by the document's own origin rather than by which document is current.
 */
const originKinds = new Map<string, WorkspaceRef['origin']['kind']>();
export function getWorkspaceOriginKind(
  workspaceId: string,
): WorkspaceRef['origin']['kind'] | undefined {
  return originKinds.get(workspaceId);
}

export function bindWorkspaceDocumentRef(
  doc: WorkspaceDoc,
  ref: WorkspaceRef,
  reader?: ImageReader,
): void {
  references.set(doc, ref);
  originKinds.set(ref.workspaceId, ref.origin.kind);
  if (reader)
    imageReaders.set(doc, createWorkspaceDocumentImageReader(doc, reader));
}

/** The source may close before a deferred asset read. Keep its origin reader
 * and a weak reference to the live document. */
export function createWorkspaceDocumentImageReader(
  doc: WorkspaceDoc,
  fallback?: WorkspaceDocumentImageReader,
): WorkspaceDocumentImageReader {
  const source = new WeakRef(doc);
  return async (key) => {
    const current = source.deref();
    if (current && !current.ydoc.isDestroyed) {
      try {
        return await current.loadImage(key);
      } catch (error) {
        if (
          !fallback ||
          (!current.ydoc.isDestroyed &&
            !(error instanceof DOMException && error.name === 'AbortError'))
        )
          throw error;
      }
    }
    return fallback ? fallback(key) : null;
  };
}
