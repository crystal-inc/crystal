import { useState } from 'react';
import { ChevronRight, Grid3X3, SlidersHorizontal } from '@repo/ui-kit/icons';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { cn } from '@repo/ui-kit/utils/cn';
import type { InspectorContent } from '@/features/editor/core/hooks';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { ZoomPanel } from './ZoomPanel';
import { CONTROL_HEIGHT } from '@/shared/app-shell';

/** Shared shape of both control tiles. */
const TILE_CLASS =
  'flex items-center rounded-xl transition-[color,background-color,transform] active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2';

interface CanvasInspectorTriggerProps {
  expanded: boolean;
  onToggle(): void;
}

export const CANVAS_INSPECTOR_ID = 'canvas-inspector';

/** Compact entry point for the document-level inspector shown with no selection. */
export function CanvasInspectorTrigger({
  expanded,
  onToggle,
}: CanvasInspectorTriggerProps) {
  return (
    <button
      type='button'
      aria-label={`${expanded ? 'Hide' : 'Show'} canvas settings`}
      aria-expanded={expanded}
      aria-controls={CANVAS_INSPECTOR_ID}
      onClick={onToggle}
      style={{ height: CONTROL_HEIGHT }}
      className={cn(
        TILE_CLASS,
        'w-full justify-between gap-1.5 px-2.5 text-section-label font-medium',
        expanded
          ? 'bg-app-inverted text-app-inverted-foreground hover:bg-app-inverted'
          : 'bg-app-surface text-foreground-secondary hover:bg-app-surface [box-shadow:var(--app-surface-shadow)]',
      )}
    >
      <Grid3X3 aria-hidden='true' size={14} strokeWidth={1.75} />
      <span>Canvas</span>
      <ChevronRight
        aria-hidden='true'
        size={12}
        strokeWidth={1.75}
        className={cn(
          'transition-transform',
          expanded ? 'rotate-90' : 'rotate-0',
        )}
      />
    </button>
  );
}

interface CanvasInspectorDisclosureOptions {
  content: InspectorContent;
  panelCollapsed: boolean;
  togglePanel(): void;
}

/**
 * Keeps document settings opt-in while preserving the regular persisted panel
 * behavior for paths, presets, and selected objects.
 */
export function useCanvasInspectorDisclosure({
  content,
  panelCollapsed,
  togglePanel,
}: CanvasInspectorDisclosureOptions) {
  const [canvasRequested, setCanvasRequested] = useState(false);
  const showCanvasTrigger = content === 'default';
  const [previousContent, setPreviousContent] = useState(content);

  // Reset derived disclosure state during the content transition itself. This
  // is React's guarded previous-value pattern; no synchronization effect is
  // needed because the state belongs exclusively to this render decision.
  if (content !== previousContent) {
    setPreviousContent(content);
    if (content === 'default') setCanvasRequested(false);
  }

  const collapsed = showCanvasTrigger ? !canvasRequested : panelCollapsed;

  const openCanvas = () => {
    setCanvasRequested(true);
  };

  const toggleCanvas = () => {
    if (!showCanvasTrigger) return;

    if (collapsed) {
      openCanvas();
      return;
    }

    setCanvasRequested(false);
  };

  const toggleInspector = () => {
    if (!showCanvasTrigger) {
      togglePanel();
      return;
    }

    if (collapsed) {
      openCanvas();
      return;
    }

    setCanvasRequested(false);
  };

  return {
    collapsed,
    showCanvasTrigger,
    toggleCanvas,
    toggleInspector,
  };
}

/**
 * Editor-only zoom capsule. AppShell owns the control-row position and the
 * adjacent panel toggle; zoom deliberately remains an explicit editor child
 * rather than becoming a shared shell default.
 */
export function EditorZoomControl() {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomTrigger, setZoomTrigger] = useState<HTMLButtonElement | null>(
    null,
  );
  const scale = useViewportStore((viewport) => viewport.scale);
  const zoomPercent = `${Math.round(scale * 100)}%`;

  return (
    <>
      <button
        ref={setZoomTrigger}
        type='button'
        aria-label={`${zoomOpen ? 'Close' : 'Open'} view options, ${zoomPercent}`}
        aria-expanded={zoomOpen}
        aria-controls='zoom-panel'
        onClick={() => setZoomOpen((open) => !open)}
        style={{ height: CONTROL_HEIGHT }}
        className={cn(
          TILE_CLASS,
          'gap-2 px-2.5',
          zoomOpen
            ? 'bg-app-inverted text-app-inverted-foreground hover:bg-app-inverted'
            : 'bg-app-surface text-foreground-secondary hover:bg-app-surface [box-shadow:var(--app-surface-shadow)]',
        )}
      >
        <span
          className={cn(
            'min-w-8 text-section-label font-medium tabular-nums',
            zoomOpen
              ? 'text-app-inverted-foreground'
              : 'text-foreground-subtle',
          )}
        >
          {zoomPercent}
        </span>
        <SlidersHorizontal aria-hidden='true' size={14} strokeWidth={1.75} />
      </button>

      {zoomOpen && zoomTrigger ? (
        <Popover
          anchor={zoomTrigger}
          onClose={() => setZoomOpen(false)}
          placement='bottom-end'
          gap={6}
          surface='bare'
        >
          <ZoomPanel />
        </Popover>
      ) : null}
    </>
  );
}
