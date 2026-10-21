import { useCallback, useState, useSyncExternalStore } from 'react';
import { useAgentSessionService } from '../context/AgentSessionContext';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useScenePageId } from '@/features/editor/core/hooks/useSelectedScene';
import { useWorkspaceHead } from '@/features/editor/core/hooks/useWorkspaceHead';
import { useCanvasVisibleRect } from '@/features/editor/core/hooks/useCanvasVisibleRect';
import type { AgentCanvasActivityItem } from './canvasActivity';
import { createAgentCanvasRuntime } from './agentCanvasRuntime';
import { useAgentCanvasGeometry } from './useAgentCanvasGeometry';
import { AgentCanvasRegion } from './AgentCanvasRegion';
import { agentCanvasLabelRegion } from './agentCanvasLabelRegion';

function CanvasToolRegion({ item }: { item: AgentCanvasActivityItem }) {
  const geometry = useAgentCanvasGeometry(item.nodeIds, {
    retainMissing: item.operation === 'remove', removedGeometry: item.removedGeometry,
  });
  const visible = useCanvasVisibleRect();
  const labelledId = agentCanvasLabelRegion(geometry, visible);
  return geometry.map((region) => (
    <AgentCanvasRegion key={`${item.id}:${region.nodeId}:${item.phase}`} item={item} geometry={region} showLabel={region.nodeId === labelledId} />
  ));
}

function CanvasSession({ sessionId, documentId, pageId, onActivityChange }: {
  sessionId: string;
  documentId: string;
  pageId: string;
  onActivityChange?: (sessionId: string, hasActivity: boolean) => void;
}) {
  const { timelines } = useAgentSessionService();
  const head = useWorkspaceHead(documentId);
  const [runtime] = useState(() => createAgentCanvasRuntime({ timelines, sessionId, pageId, head }));
  const subscribe = useCallback((notify: () => void) => {
    const report = () => { onActivityChange?.(sessionId, runtime.hasActivity()); notify(); };
    const release = runtime.subscribe(report);
    onActivityChange?.(sessionId, runtime.hasActivity());
    return () => { release(); onActivityChange?.(sessionId, false); };
  }, [runtime, sessionId, onActivityChange]);
  const items = useSyncExternalStore(subscribe, runtime.getSnapshot, runtime.getSnapshot);
  return items.map((item) => <CanvasToolRegion key={item.id} item={item} />);
}

/** Independent of chat visibility; shares each session's existing event stream. */
export function AgentCanvasActivity({ sessionIds, onActivityChange }: {
  sessionIds: readonly string[];
  onActivityChange?: (sessionId: string, hasActivity: boolean) => void;
}) {
  const doc = useWorkspaceDoc();
  const pageId = useScenePageId();
  if (!pageId || sessionIds.length === 0) return null;
  return (
    <div aria-hidden='true' className='pointer-events-none absolute inset-0 z-10 overflow-hidden'>
      {[...new Set(sessionIds)].map((sessionId) => (
        <CanvasSession key={`${doc.id}:${pageId}:${sessionId}`} sessionId={sessionId} documentId={doc.id} pageId={pageId} onActivityChange={onActivityChange} />
      ))}
    </div>
  );
}
