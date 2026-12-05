import { useMemo } from 'react';
import { useCanvasPageStore } from '../hooks/useCanvasState';
import { useCodeCanvasReadyScope } from './CodeCanvasReadyScope';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useCodeSyncDocument } from './CodeSyncContext';
import {
  getCodeCanvasSyncStatus,
  useCodeCanvasWork,
  type CodeCanvasSyncStatus,
} from './useCodeCanvasWork';

export type CodeSyncLayerFilter = CodeCanvasSyncStatus | 'all';

export function useCodeSyncLayerMatches(filter: CodeSyncLayerFilter) {
  const document = useWorkspaceDoc();
  const readyScope = useCodeCanvasReadyScope();
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const workPageId = filter === 'all' ? null : pageId;
  const work = useCodeCanvasWork(document, workPageId);
  const sync = useCodeSyncDocument();
  const entries = sync?.documentId === document.id ? sync.entries : undefined;

  return useMemo(() => {
    if (filter === 'all') return undefined;
    const includes = (id: string) => !readyScope || readyScope.includes(id);
    if (filter === 'working') return new Set([...work.keys()].filter(includes));

    const matching = new Set<string>();
    for (const entry of entries?.values() ?? []) {
      if (entry.design.kind !== 'node' || entry.design.pageId !== pageId)
        continue;
      const id = entry.design.nodeId;
      if (
        includes(id) &&
        getCodeCanvasSyncStatus(work.get(id), entry) === filter
      )
        matching.add(id);
    }
    return matching;
  }, [entries, filter, pageId, readyScope, work]);
}
