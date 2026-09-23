import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/** Internal pages from saved documents are not editable workspace pages. */
export function visiblePages(doc: WorkspaceDoc): readonly WorkspacePage[] {
  return doc.getPages().filter((page) => page.name !== '__samples__');
}
