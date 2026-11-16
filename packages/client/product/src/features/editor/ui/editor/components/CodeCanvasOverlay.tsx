import { useId, useMemo } from 'react';
import { useAgentDocumentKey } from '@/features/agent/hooks/useAgentDocumentKey';
import { readAgentCanvasGeometry } from '@/features/agent/ui/agentCanvasGeometry';
import { useCodeCanvasBuilds } from '@/features/editor/core/code-mode/useCodeCanvasBuilds';
import type { CodeCanvasBuildPhase } from '@/features/editor/core/code-mode/codeCanvasBuilds';
import {
  useCodeCanvasCamera,
  useCodeCanvasFrames,
} from '@/features/editor/core/code-mode/useCodeCanvasFrames';
import { useCanvasSceneStore } from '@/features/editor/core/hooks/useCanvasState';
import { useEffectiveSceneRevision } from '@/features/editor/core/hooks/useEffectiveScene';

const statusLabels: Record<CodeCanvasBuildPhase, string> = {
  starting: 'Starting',
  queued: 'Queued',
  running: 'Bringing to code',
  paused: 'Paused',
  completed: 'View result',
  failed: 'Build failed',
  cancelled: 'Cancelled',
  unknown: 'Check chat',
};

/** Presentation only. The existing renderer still owns the canvas and hit testing. */
export function CodeCanvasOverlay({
  onOpenChat,
}: {
  onOpenChat(sessionId: string): void;
}) {
  const maskId = useId();
  const { session, pageId, frameIds } = useCodeCanvasFrames();
  const documentKey = useAgentDocumentKey(session.document.id);
  const builds = useCodeCanvasBuilds();
  const graph = useCanvasSceneStore((state) => state.graph);
  const sceneVersion = useCanvasSceneStore((state) => state.version);
  const statuses = useMemo(() => {
    const result = new Map<
      string,
      { phase: CodeCanvasBuildPhase; sessionId: string | null }
    >();
    for (const build of builds) {
      if (build.documentKey !== documentKey || build.pageId !== pageId)
        continue;
      for (const id of build.frameIds)
        result.set(id, { phase: build.phase, sessionId: build.sessionId });
    }
    return result;
  }, [builds, documentKey, pageId]);
  const observedIds = useMemo(
    () => [...new Set([...frameIds, ...statuses.keys()])],
    [frameIds, statuses],
  );
  const effectiveRevision = useEffectiveSceneRevision(
    observedIds,
    session.presence,
    graph,
  );
  const { x, y, scale } = useCodeCanvasCamera();
  const geometry = useMemo(() => {
    const selected = frameIds.flatMap((id) => {
      const quad = readAgentCanvasGeometry(session, id);
      return quad
        ? [
            {
              id,
              points: quad.map((point) => `${point.x},${point.y}`).join(' '),
            },
          ]
        : [];
    });
    const markers = [...statuses].flatMap(([id, status]) => {
      const quad = readAgentCanvasGeometry(session, id);
      return quad ? [{ id, at: quad[0], ...status }] : [];
    });
    return { selected, markers };
    // Scene graph and local projection keep their identity across edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, statuses, frameIds, sceneVersion, effectiveRevision]);

  return (
    <div
      className='pointer-events-none absolute inset-0 z-20 overflow-hidden'
      data-code-canvas-overlay
    >
      <svg className='absolute inset-0 size-full' aria-hidden='true'>
        <defs>
          <mask id={maskId}>
            <rect width='100%' height='100%' fill='white' />
            <g fill='black' transform={`translate(${x} ${y}) scale(${scale})`}>
              {geometry.selected.map(({ id, points }) => (
                <polygon key={id} points={points} />
              ))}
            </g>
          </mask>
        </defs>
        <rect
          width='100%'
          height='100%'
          fill='var(--app-surface-bg)'
          opacity={0.46}
          mask={`url(#${maskId})`}
        />
      </svg>
      {geometry.markers.map(({ id, at, phase, sessionId }) => {
        const left = x + at.x * scale;
        const top = y + at.y * scale;
        const style = { left, top };
        const className =
          'absolute m-1 whitespace-nowrap rounded-md bg-app-surface px-1.5 py-0.5 text-caption text-foreground shadow-sm';
        const label = statusLabels[phase];
        return sessionId ? (
          <button
            key={id}
            type='button'
            style={style}
            className={`${className} pointer-events-auto cursor-pointer hover:bg-app-control-hover`}
            onClick={() => onOpenChat(sessionId)}
          >
            {label}
          </button>
        ) : (
          <span key={id} style={style} className={className}>
            {label}
          </span>
        );
      })}
    </div>
  );
}
