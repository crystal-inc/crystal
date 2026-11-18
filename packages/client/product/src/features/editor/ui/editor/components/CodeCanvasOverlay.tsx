import { useCallback, useId, useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { codeSyncDesignKey } from '@repo/api-contracts';
import type { ViewportState } from '@repo/engine/geometry';
import { nodeSceneTarget } from '@repo/engine/scene';
import { readAgentCanvasGeometry } from '@/features/agent/ui/agentCanvasGeometry';
import { getCodeCanvasTargetIds } from '@/features/editor/core/code-mode/codeCanvasFrame';
import { useCodeSyncDocument } from '@/features/editor/core/code-mode/CodeSyncContext';
import { useCodeCanvasFrames } from '@/features/editor/core/code-mode/useCodeCanvasFrames';
import {
  getCodeCanvasSyncStatus,
  useCodeCanvasWork,
} from '@/features/editor/core/code-mode/useCodeCanvasWork';
import { useCanvasSceneStore } from '@/features/editor/core/hooks/useCanvasState';
import { useEffectiveSceneRevision } from '@/features/editor/core/hooks/useEffectiveScene';

import { CodeSyncStatus, CodeSyncWorking } from './CodeSyncStatus';
import {
  CanvasLabelControl,
  CanvasLabelStatusSlot,
  CanvasLabelControls,
} from './CanvasLabelControls';

/** Presentation only. The existing renderer still owns the canvas and hit testing. */
export function CodeCanvasOverlay({
  onOpenChat,
}: {
  onOpenChat(sessionId: string): void;
}) {
  const { session, selectedIds, pageId, readyScope } = useCodeCanvasFrames();
  const outOfSyncDescription = useId();
  const sync = useCodeSyncDocument();
  const entries =
    sync?.documentId === session.document.id ? sync.entries : undefined;
  const graph = useCanvasSceneStore((state) => state.graph);
  const sceneVersion = useCanvasSceneStore((state) => state.version);
  const availableIds = useCanvasSceneStore(
    useShallow(({ graph }) =>
      readyScope
        ? [...readyScope.selectableIds]
        : getCodeCanvasTargetIds(
            graph,
            session.document.componentRegistry.getComponentSetIds(pageId ?? ''),
          ),
    ),
  );
  const work = useCodeCanvasWork(session.document, pageId);
  const positionedIds = useCanvasSceneStore(
    useShallow(({ graph }) => {
      const ids = new Set(availableIds);
      for (const id of work.keys()) {
        if (graph?.getNode(id) && (!readyScope || readyScope.includes(id)))
          ids.add(id);
      }
      for (const entry of entries?.values() ?? []) {
        if (
          entry.design.kind === 'node' &&
          entry.design.pageId === pageId &&
          graph?.getNode(entry.design.nodeId) &&
          (!readyScope || readyScope.includes(entry.design.nodeId))
        )
          ids.add(entry.design.nodeId);
      }
      return [...ids];
    }),
  );
  const geometryIds = useMemo(() => {
    const ids = new Set(positionedIds);
    for (const id of selectedIds) {
      if (!readyScope || readyScope.includes(id)) ids.add(id);
    }
    return ids.size === positionedIds.length ? positionedIds : [...ids];
  }, [positionedIds, readyScope, selectedIds]);
  const effectiveRevision = useEffectiveSceneRevision(
    geometryIds,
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
      return geometryIds.flatMap((id) => {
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
                readyRoot: available.has(id),
                trailingAt: quad[1],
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
      geometryIds,
      availableIds,
      sceneVersion,
      effectiveRevision,
    ],
  );
  const highlighted = frames.filter(
    ({ id }) =>
      selectedIds.has(id) ||
      work.has(id) ||
      (pageId !== null &&
        !!entries?.get(codeSyncDesignKey({ kind: 'node', pageId, nodeId: id }))
          ?.status),
  );
  const workingStatusIds = useMemo(
    () => positionedIds.filter((id) => work.has(id)),
    [positionedIds, work],
  );

  return (
    <div
      ref={attachCamera}
      className='pointer-events-none absolute inset-0 z-20 overflow-hidden'
      data-code-canvas-overlay
    >
      <span id={outOfSyncDescription} hidden>
        Out of sync
      </span>
      {/* WebKit can keep painting an SVG mask after a polygon is removed. */}
      <CodeCanvasDimming
        key={JSON.stringify(highlighted.map(({ id }) => id))}
        highlighted={highlighted}
      />
      <CanvasLabelControls
        statusIds={positionedIds}
        sectionStyleIds={positionedIds}
        workingStatusIds={
          workingStatusIds.length ? workingStatusIds : undefined
        }
        className='absolute inset-0'
      >
        {frames.map(({ id, name, trailingAt, readyRoot }) => {
          const activity = work.get(id);
          const activitySession = activity?.sessionId;
          const checked = selectedIds.has(id);
          const design =
            pageId === null
              ? null
              : ({ kind: 'node', pageId, nodeId: id } as const);
          const mapping = design
            ? entries?.get(codeSyncDesignKey(design))
            : undefined;
          const status = getCodeCanvasSyncStatus(activity, mapping);
          const canCheck =
            status === 'out_of_sync' || (readyRoot && status === null);
          if (!canCheck && !status) return null;
          const openChat = activitySession
            ? () => onOpenChat(activitySession)
            : undefined;
          const checkbox = canCheck ? (
            <label className='relative block size-5 cursor-pointer'>
              <input
                type='checkbox'
                aria-label={`Select ${name} for code`}
                aria-describedby={
                  status === 'out_of_sync' ? outOfSyncDescription : undefined
                }
                checked={checked}
                className='sr-only'
                onChange={() => {
                  const { state } = session.binding;
                  const graph = state.scene.getState().graph;
                  if (
                    !session.binding.isCurrent() ||
                    !graph?.getNode(id) ||
                    (readyScope && !readyScope.includes(id))
                  )
                    return;
                  const target = nodeSceneTarget(id);
                  const selection = state.selection.getState();
                  if (checked) {
                    selection.deselect(target);
                    return;
                  }
                  // A nested checkbox takes precedence over its selected container.
                  const ancestors = new Set(
                    graph.getAncestors(id).map(({ id }) => id),
                  );
                  const previous = selection.selection.targets.values();
                  selection.setSelection([
                    ...Array.from(previous).filter(
                      (item) =>
                        item.kind !== 'node' || !ancestors.has(item.nodeId),
                    ),
                    target,
                  ]);
                }}
              />
            </label>
          ) : undefined;
          return (
            <div key={id} data-code-canvas-frame-control={id}>
              <CanvasLabelControl
                nodeId={id}
                visual={
                  canCheck
                    ? {
                        kind: 'checkbox',
                        checked,
                        outOfSync: status === 'out_of_sync',
                      }
                    : {
                        kind: 'status',
                        alwaysVisible: true,
                        icon:
                          mapping?.status === 'in_sync'
                            ? 'in-sync'
                            : mapping?.status === 'out_of_sync'
                              ? 'out-of-sync'
                              : undefined,
                        forceWorking: status === 'working',
                      }
                }
                fallback={{ anchor: trailingAt, offsetY: -10 }}
              >
                <CanvasLabelStatusSlot
                  forceWorking={status === 'working'}
                  status={
                    mapping?.status && design ? (
                      <CodeSyncStatus
                        name={name}
                        design={design}
                        result={mapping}
                        presentation='canvas'
                        className='size-5'
                        openChat={openChat}
                        selectionControl={checkbox}
                      />
                    ) : (
                      checkbox
                    )
                  }
                  working={<CodeSyncWorking name={name} openChat={openChat} />}
                />
              </CanvasLabelControl>
            </div>
          );
        })}
      </CanvasLabelControls>
    </div>
  );
}

function CodeCanvasDimming({
  highlighted,
}: {
  highlighted: readonly { id: string; points: string }[];
}) {
  const maskId = useId();
  return (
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
  );
}
