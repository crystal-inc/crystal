import { AiFlowCursorGlyph } from '@/features/editor/ai-chat/AiFlowCursorGlyph';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewport } from '@/features/editor/core/hooks/useViewport';
import {
  activeDesignRegions,
  designRunActivityMessage,
  latestChangedDesignElements,
} from './designRunActivity';
import type { DesignRunWorkspacePanelV2 } from '../composition/DesignRunWorkspaceProvider';
import { useDesignRun } from './useDesignRun';
import { DesignRunElementHighlights } from './DesignRunElementHighlights';

/** Presence is presentation only; the renderer owns all verified draft changes. */
export function DesignRunCanvasActivity({
  panel,
}: Readonly<{ panel: DesignRunWorkspacePanelV2 }>) {
  const state = useDesignRun(panel.session);
  const visible = useCanvasViewportSizeStore((store) => store.visible);
  const { x, y, scale } = useViewport();
  const view = state.viewState;
  if (
    !view ||
    state.phase !== 'ACTIVE' ||
    view.outcome ||
    view.authoritativeCommit ||
    view.pendingInteraction ||
    view.status === 'PAUSED' ||
    view.status === 'PAUSE_REQUESTED' ||
    state.connectionStatus !== 'STREAMING' ||
    !view.activity.fresh
  )
    return null;
  const presentation = panel.checkpointPresentation;
  const projected =
    presentation?.status === 'PROJECTED' && presentation.runId === view.runId
      ? presentation
      : null;
  if (!projected) return null;
  const regions = activeDesignRegions(
    view,
    projected.regionBounds ?? {},
    projected.activityTargets,
  );
  const changedElements = latestChangedDesignElements(
    projected.activityTargets ?? {},
  );
  const latestElement = changedElements[0];
  const fallbackBounds = latestElement?.bounds ?? projected.bounds;
  const cursors =
    regions.length > 0
      ? regions.slice(0, 8).map((region) => {
          const anchor = region.activityTarget?.bounds ?? region.bounds;
          return {
            id: region.workUnitId,
            label: region.label,
            targetNodeId: region.activityTarget?.nodeId,
            x: anchor.x + Math.min(24, anchor.width / 2),
            y: anchor.y + Math.min(24, anchor.height / 2),
          };
        })
      : fallbackBounds
        ? [
            {
              id: 'design',
              targetNodeId: latestElement?.nodeId,
              label: designRunActivityMessage(view, false),
              x: fallbackBounds.x + Math.min(24, fallbackBounds.width / 2),
              y: fallbackBounds.y + Math.min(24, fallbackBounds.height / 2),
            },
          ]
        : [];
  if (cursors.length === 0) return null;
  return (
    <div
      aria-hidden='true'
      data-design-run-presence
      className='pointer-events-none absolute z-30 overflow-hidden text-[#3b82f6]'
      style={{
        left: visible.x,
        top: visible.y,
        width: visible.width,
        height: visible.height,
      }}
    >
      {changedElements.length > 0 ? (
        <DesignRunElementHighlights
          key={`${view.runId}:${changedElements[0]!.sequence}`}
          elements={changedElements}
          transform={`translate(${x - visible.x} ${y - visible.y}) scale(${scale})`}
        />
      ) : null}
      <div
        className='absolute left-0 top-0 origin-top-left'
        style={{
          transform: `translate3d(${x - visible.x}px, ${y - visible.y}px, 0) scale(${scale})`,
        }}
      >
        {cursors.map((cursor) => (
          <div
            key={cursor.id}
            data-design-work-unit={cursor.id}
            data-design-checkpoint-node={cursor.targetNodeId}
            className='absolute left-0 top-0 transition-transform duration-300 ease-out motion-reduce:transition-none'
            style={{
              transform: `translate3d(${cursor.x}px, ${cursor.y}px, 0)`,
            }}
          >
            <div
              className='origin-top-left'
              style={{ transform: `scale(${1 / scale})` }}
            >
              <div className='relative h-6 w-6 drop-shadow-sm'>
                <AiFlowCursorGlyph
                  size={24}
                  strokeWidth={4.5}
                  className='absolute inset-0 text-white dark:text-[#111318]'
                />
                <AiFlowCursorGlyph
                  size={24}
                  strokeWidth={1.5}
                  className='absolute inset-0'
                />
              </div>
              <span className='ml-4 block max-w-40 truncate rounded bg-[#3b82f6] px-2 py-1 text-caption text-white shadow-sm'>
                {cursor.label}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
