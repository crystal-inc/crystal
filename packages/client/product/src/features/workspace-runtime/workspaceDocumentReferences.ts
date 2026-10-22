import type { WorkspaceDoc, WorkspaceRef } from '@repo/workspace';

// Exact document ownership metadata, with the same lifetime as the open doc.
// Keep this independent of service construction so editor consumers can read
// the canonical reference without importing the document-opening graph.
const references = new WeakMap<WorkspaceDoc, WorkspaceRef>();

export function getWorkspaceDocumentRef(
  doc: WorkspaceDoc,
): WorkspaceRef | undefined {
  return references.get(doc);
}

export function bindWorkspaceDocumentRef(
  doc: WorkspaceDoc,
  ref: WorkspaceRef,
): void {
  references.set(doc, ref);
}
