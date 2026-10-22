import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';

// Exact document ownership metadata, with the same lifetime as the open doc.
// Keep this independent of service construction so editor consumers can read
// the canonical reference without importing the document-opening graph.
const references = new WeakMap<WorkspaceDoc, WorkspaceRef>();
type ImageReader = (key: string) => Promise<Uint8Array | null>;
const imageReaders = new WeakMap<WorkspaceDoc, ImageReader>();
export function getWorkspaceDocumentImageReader(
  doc: WorkspaceDoc,
): ImageReader | undefined {
  return imageReaders.get(doc);
}

export function getWorkspaceDocumentRef(
  doc: WorkspaceDoc,
): WorkspaceRef | undefined {
  return references.get(doc);
}

export function bindWorkspaceDocumentRef(
  doc: WorkspaceDoc,
  ref: WorkspaceRef,
  reader?: ImageReader,
): void {
  references.set(doc, ref);
  if (reader) imageReaders.set(doc, reader);
}
