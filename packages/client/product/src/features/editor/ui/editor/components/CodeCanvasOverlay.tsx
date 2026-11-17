import { useCallback, useId, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { Check } from '@repo/ui-kit/icons';
import { codeSyncDesignKey } from '@repo/api-contracts';
import type { ViewportState } from '@repo/engine/geometry';
import { nodeSceneTarget } from '@repo/engine/scene';
import { readAgentCanvasGeometry } from '@/features/agent/ui/agentCanvasGeometry';
import {
  getCodeCanvasTargetIds,
  isCodeCanvasTarget,
} from '@/features/editor/core/code-mode/codeCanvasFrame';
import { isCodeCanvasBuildInProgress } from '@/features/editor/core/code-mode/codeCanvasBuilds';
import { useCodeSyncDocument } from '@/features/editor/core/code-mode/CodeSyncContext';
import { useCodeCanvasFrames } from '@/features/editor/core/code-mode/useCodeCanvasFrames';
import {
  getCodeCanvasSyncStatus,
  useCodeCanvasWork,
} from '@/features/editor/core/code-mode/useCodeCanvasWork';
import { useCanvasSceneStore } from '@/features/editor/core/hooks/useCanvasState';
import { useEffectiveSceneRevision } from '@/features/editor/core/hooks/useEffectiveScene';

import { CodeSyncStatus, CodeSyncWorking } from './CodeSyncStatus';

/** Presentation only. The existing renderer still owns the canvas and hit testing. */
export function CodeCanvasOverlay({
  onOpenChat,
}: {
  onOpenChat(sessionId: string): void;
}) {
  const maskId = useId();
  const { session, selectedIds, frameBuilds, pageId } = useCodeCanvasFrames();
  const sync = useCodeSyncDocument();
  const entries =
    sync?.documentId === session.document.id ? sync.entries : undefined;
  const graph = useCanvasSceneStore((state) => state.graph);
  const sceneVersion = useCanvasSceneStore((state) => state.version);
  const availableIds = useCanvasSceneStore(
    useShallow(({ graph }) =>
      getCodeCanvasTargetIds(
        graph,
        session.document.componentRegistry.getComponentSetIds(pageId ?? ''),
      ),
    ),
  );
  const attachLabels = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      let labels: NonNullable<
        ReturnType<typeof session.getEngine>
      >['containerLabels'];
      const bind = () => {
        const next = session.getEngine()?.containerLabels;
        if (next === labels) return;
        labels?.setReplacedLabels?.([]);
        labels = next;
        labels?.setReplacedLabels?.(availableIds);
      };
      const unsubscribe = session.subscribeRenderer(bind);
      bind();
      return () => {
        unsubscribe();
        labels?.setReplacedLabels?.([]);
      };
    },
    [session, availableIds],
  );
  const work = useCodeCanvasWork(session.document, pageId, frameBuilds);
  const positionedIds = useCanvasSceneStore(
    useShallow(({ graph }) => {
      const ids = new Set(availableIds);
      for (const id of work.keys()) {
        if (graph?.getNode(id)) ids.add(id);
      }
      for (const entry of entries?.values() ?? []) {
        if (entry.design.kind === 'node' && graph?.getNode(entry.design.nodeId))
          ids.add(entry.design.nodeId);
      }
      return [...ids];
    }),
  );
  const effectiveRevision = useEffectiveSceneRevision(
    positionedIds,
    session.presence,
    graph,
  );
  const viewport = session.binding.state.viewport;
  const attachCamera = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      // The overlay lives in the render surface. Its opening already supplies
      // the offset and compositing transform for both the renderer and the DOM.
      const apply = ({ x, y, scale }: ViewportState) => {
        element.style.setProperty('--code-canvas-x', `${x}px`);
        element.style.setProperty('--code-canvas-y', `${y}px`);
        element.style.setProperty('--code-canvas-scale', String(scale));
      };
      apply(viewport.getState());
      return viewport.subscribe((next, prev) => {
        if (next.x !== prev.x || next.y !== prev.y || next.scale !== prev.scale)
          apply(next);
      });
    },
    [viewport],
  );
  const frames = useMemo(
    () => {
      const available = new Set(availableIds);
      return positionedIds.flatMap((id) => {
        const node = graph?.getNode(id);
        const quad = readAgentCanvasGeometry(session, id);
        return node && quad
          ? [
              {
                id,
                name:
                  node.name ||
                  (node.components.componentSet
                    ? 'Component'
                    : node.components.componentVariant
                      ? 'Variant'
                      : node.type === 'frame'
                        ? 'Frame'
                        : 'Layer'),
                checkbox: available.has(id),
                // A single-variant definition can share the variant's exact origin.
                badgeGap: node.components.componentSet ? 33 : 5,
                at: quad[0],
                points: quad.map((point) => `${point.x},${point.y}`).join(' '),
              },
            ]
          : [];
      });
    },
    // Scene graph and local projection keep their identity across edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      session,
      graph,
      positionedIds,
      availableIds,
      sceneVersion,
      effectiveRevision,
    ],
  );
  const highlighted = frames.filter(
    ({ id }) =>
      selectedIds.has(id) ||
      isCodeCanvasBuildInProgress(frameBuilds.get(id)?.phase),
  );

  return (
    <div
      ref={attachCamera}
      className='pointer-events-none absolute inset-0 z-20 overflow-hidden'
      data-code-canvas-overlay
    >
      <svg className='absolute inset-0 size-full' aria-hidden='true'>
        <defs>
          <mask
            id={maskId}
            maskUnits='userSpaceOnUse'
            maskContentUnits='userSpaceOnUse'
            x='0'
            y='0'
            width='100%'
            height='100%'
          >
            <rect width='100%' height='100%' fill='white' />
            <g
              fill='black'
              style={{
                transform:
                  'translate(var(--code-canvas-x), var(--code-canvas-y)) scale(var(--code-canvas-scale))',
                transformOrigin: '0 0',
              }}
            >
              {highlighted.map(({ id, points }) => (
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
      <div ref={attachLabels} className='absolute inset-0'>
        {frames.map(({ id, name, at, checkbox: eligible, badgeGap }) => {
          const build = frameBuilds.get(id);
          const busy = isCodeCanvasBuildInProgress(build?.phase);
          const activity = work.get(id);
          const activitySession = activity?.sessionId;
          const checked = busy || selectedIds.has(id);
          const design =
            pageId === null
              ? null
              : ({ kind: 'node', pageId, nodeId: id } as const);
          const mapping = design
            ? entries?.get(codeSyncDesignKey(design))
            : undefined;
          const checkbox = eligible && mapping?.status !== 'in_sync';
          const status = getCodeCanvasSyncStatus(activity, mapping);
          if (!checkbox && !status) return null;
          return (
            <div
              key={id}
              data-code-canvas-frame-control={checkbox ? id : undefined}
              data-build-phase={build?.phase}
              className='pointer-events-auto absolute flex items-stretch overflow-hidden whitespace-nowrap rounded-[7px] bg-app-surface text-foreground shadow-[var(--app-surface-shadow)] ring-1 ring-border'
              style={{
                left: 0,
                top: 0,
                transform: `translate(
                  calc(var(--code-canvas-x) + ${at.x}px * var(--code-canvas-scale)),
                  calc(var(--code-canvas-y) + ${at.y}px * var(--code-canvas-scale))
                ) translateY(calc(-100% - ${badgeGap}px))`,
              }}
            >
              {checkbox ? (
                <label
                  className={`relative flex min-h-6 min-w-0 max-w-[220px] items-center gap-1.5 px-1.5 text-caption has-focus-visible:bg-app-control-hover ${busy ? '' : 'cursor-pointer hover:bg-app-control-hover'}`}
                >
                  <input
                    type='checkbox'
                    aria-label={`Select ${name} for code`}
                    checked={checked}
                    disabled={busy}
                    className='peer sr-only'
                    onChange={() => {
                      const state = session.binding.state;
                      const graph = state.scene.getState().graph;
                      if (
                        session.binding.isCurrent() &&
                        isCodeCanvasTarget(graph, graph?.getNode(id))
                      )
                        state.selection
                          .getState()
                          .toggleSelect(nodeSceneTarget(id));
                    }}
                  />
                  <span
                    aria-hidden='true'
                    className={`grid size-3.5 shrink-0 place-items-center rounded-[4px] ring-1 ring-inset peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-foreground ${checked ? 'bg-foreground text-primary-foreground ring-foreground' : 'bg-app-surface ring-app-label-muted'}`}
                  >
                    {checked ? <Check size={11} strokeWidth={2} /> : null}
                  </span>
                  <span className='truncate'>{name}</span>
                </label>
              ) : eligible ? (
                <span className='flex min-h-6 items-center px-1.5 text-caption'>
                  {name}
                </span>
              ) : null}
              {status === 'working' ? (
                <CodeSyncWorking
                  name={name}
                  openChat={
                    activitySession
                      ? () => onOpenChat(activitySession)
                      : undefined
                  }
                />
              ) : mapping && design ? (
                <CodeSyncStatus name={name} design={design} result={mapping} />
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
