import { useMemo } from 'react';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { useCanvasPageStore } from '../hooks/useCanvasState';
import { useWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { useCodeSyncDocument } from './CodeSyncContext';
import { useCodeCanvasPageBuilds } from './useCodeCanvasBuilds';
import {
  getCodeCanvasSyncStatus,
  useCodeCanvasWork,
  type CodeCanvasSyncStatus,
} from './useCodeCanvasWork';

export type CodeSyncLayerFilter = CodeCanvasSyncStatus | 'all';

export function useCodeSyncLayerMatches(filter: CodeSyncLayerFilter) {
  const document = useWorkspaceDoc();
  const documentKey = useAgentDocumentKey(document.id);
  const pageId = useCanvasPageStore((state) => state.activePageId);
  const workPageId = filter === 'all' ? null : pageId;
  const builds = useCodeCanvasPageBuilds(documentKey, workPageId);
  const work = useCodeCanvasWork(document, workPageId, builds);
  const sync = useCodeSyncDocument();
  const entries = sync?.documentId === document.id ? sync.entries : undefined;

  return useMemo(() => {
    if (filter === 'all') return undefined;
    if (filter === 'working') return new Set(work.keys());

    const matching = new Set<string>();
    for (const entry of entries?.values() ?? []) {
      if (entry.design.kind !== 'node') continue;
      const id = entry.design.nodeId;
      if (getCodeCanvasSyncStatus(work.get(id), entry) === filter)
        matching.add(id);
    }
    return matching;
  }, [entries, filter, work]);
}
