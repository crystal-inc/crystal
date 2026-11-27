import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';

/** The pages a user works on; the document's internal pages are not editable workspace pages. */
export function visiblePages(doc: WorkspaceDoc): readonly WorkspacePage[] {
  return doc.getUserPages();
}
