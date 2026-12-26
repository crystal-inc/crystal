import type { WorkspaceDoc } from '@repo/workspace';

// A preview opens a second Y.Doc, even for one page. On Modern 100k + FX
// a single hydrated document already consumes several GiB in WebKit. Skip
// only automatic replicas, keeping the last good images and the live scene.
// The dashboard knows bytes, not nodes. 128 MiB is a provisional guard
// below the measured 146 MiB journal, not a document/import size limit.
export const MAX_AUTOMATIC_PREVIEW_BYTES = 128 * 1024 * 1024;
const AUTOMATIC_PREVIEW_NODE_LIMIT = 100_000;

export type PreviewDocumentSize = Partial<
  Pick<WorkspaceDoc, 'backend' | 'getPages'>
>;

export function canReplicateForPreview(doc: PreviewDocumentSize): boolean {
  if (doc.backend !== 'yjs' || !doc.getPages) return true;
  let nodes = 0;
  for (const page of doc.getPages()) {
    nodes += page.yNodes.size;
    if (nodes >= AUTOMATIC_PREVIEW_NODE_LIMIT) return false;
  }
  return true;
}
