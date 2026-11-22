import { CompactDocument } from '@repo/engine/compact';
import type { WorkspaceSceneView } from '../design-document/WorkspaceSceneView';
import type { WorkspaceDoc } from '../design-document/WorkspaceDoc';

type PageLookup = (nodeId: string) => readonly string[];
type PageView = Pick<WorkspaceSceneView, 'getPages'> &
  Partial<Pick<WorkspaceSceneView, 'getPage'> & Pick<WorkspaceDoc, 'createNodePageLookup'>>;

export function createCompactNodePageLookup(document: CompactDocument): PageLookup {
  const pageOf = document.createNodePageLookup();
  return (id) => {
    const page = pageOf(id);
    return page === null ? [] : [page];
  };
}

/** Indexed candidates are already in page order. A graph scan for a writer
 * can stop at its first match; projection needs all matches to detect duplicate IDs. */
export function createWorkspaceNodePageLookup(view: PageView, scan: 'first' | 'all'): PageLookup {
  if (view.createNodePageLookup) return view.createNodePageLookup();

  // Earlier hosted adapters exposed the backing document. Earlier Compact
  // indexes could retain placement for deleted nodes and pages.
  const document = 'document' in view ? view.document : undefined;
  if (view.getPage && document instanceof CompactDocument && typeof document.createNodePageLookup === 'function') {
    const pageOf = document.createNodePageLookup();
    return (id) => {
      const page = pageOf(id);
      if (page === null || !document.isLive('node', id) || !document.isLive('page', page)) return [];
      return view.getPage?.(page)?.sceneGraph.getNode(id) ? [page] : [];
    };
  }

  return (id) => {
    const pages: string[] = [];
    for (const page of view.getPages()) {
      if (page.sceneGraph.getNode(id)) {
        pages.push(page.id);
        if (scan === 'first') break;
      }
    }
    return pages;
  };
}
