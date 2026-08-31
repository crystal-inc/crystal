import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { visiblePages } from '@/features/workspace-surface/savedSamples';

/**
 * Which page generated canvas work commits to.
 *
 * A rule and a failure mode, not a lookup: the store holds the page the user is LOOKING at, but it
 * is client-local and starts `null`, and it can name a page a later document no longer has — so
 * there is a fallback, and beyond the fallback there is a document with nowhere to write, which is
 * an error rather than a no-op. Same three parts as the dev harness's `activePage`
 * (`frontier-dev/generateAndApplyDevDesign.ts`).
 *
 * It lives here, beside `applyCanvasCandidate`, rather than inside the composer, because a React
 * component that inlines it owns a rule no test without a renderer can reach.
 */
export function resolveCanvasPage(doc: WorkspaceDoc): WorkspacePage {
  const activePageId = useActivePageStore.getState().activePageId;
  const selected = activePageId ? doc.getPage(activePageId) : undefined;
  const page = selected ?? visiblePages(doc)[0];
  if (page === undefined) throw new Error('No editable page is available');
  return page;
}
