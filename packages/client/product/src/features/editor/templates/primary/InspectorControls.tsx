import {
  useState,
  useSyncExternalStore,
  type ReactNode,
  type Ref,
} from 'react';
import { useStore } from 'zustand';
import { ChevronRight, Grid3X3, SlidersHorizontal } from '@repo/ui-kit/icons';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import type { InspectorContent } from '@/features/editor/core/hooks';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useEditorMode } from '@/features/editor/core/code-mode/CodeModeContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { panelCanvasChromeSession } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { ZoomPanel } from './ZoomPanel';
import {
  CONTROL_HEIGHT,
  CONTROL_TILE_ACTIVE_CLASS,
  CONTROL_TILE_CLASS,
  CONTROL_TILE_RESTING_CLASS,
} from '@/shared/app-shell';
import {
  TOOLBAR_EDGE_GAP,
  TOOLBAR_SURFACE_VERTICAL_INSET,
} from '@/features/editor/ui/toolbar/metrics';

/** The toolbar's height: its 40px controls plus the surface's inset. */
const TOOLBAR_HEIGHT = 40 + 2 * TOOLBAR_SURFACE_VERTICAL_INSET;
/** The zoom capsule's distance from the canvas's bottom, centred on the toolbar's row. */
export const ZOOM_CAPSULE_BOTTOM =
  TOOLBAR_EDGE_GAP + (TOOLBAR_HEIGHT - CONTROL_HEIGHT) / 2;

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
  const hint = `${expanded ? 'Hide' : 'Show'} canvas settings`;
  return (
    <Tooltip text={hint}>
      <button
        type='button'
        aria-label={hint}
        aria-expanded={expanded}
        aria-controls={CANVAS_INSPECTOR_ID}
        onClick={onToggle}
        style={{ height: CONTROL_HEIGHT }}
        className={cn(
          CONTROL_TILE_CLASS,
          'w-full justify-between gap-1.5 px-2.5 text-section-label font-medium',
          expanded ? CONTROL_TILE_ACTIVE_CLASS : CONTROL_TILE_RESTING_CLASS,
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
    </Tooltip>
  );
}

interface CanvasInspectorDisclosureOptions {
  content: InspectorContent;
}

/**
 * Keeps document settings opt-in behind the Canvas trigger. A selection's
 * inspector is always shown: hiding the one panel on its own bought nothing.
 */
export function useCanvasInspectorDisclosure({
  content,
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

  const collapsed = showCanvasTrigger && !canvasRequested;

  const toggleCanvas = () => {
    if (!showCanvasTrigger) return;
    setCanvasRequested(collapsed);
  };

  return {
    collapsed,
    showCanvasTrigger,
    toggleCanvas,
    toggleInspector: toggleCanvas,
  };
}

/**
 * Editor-only zoom capsule, in the canvas's bottom-right corner. Zoom
 * deliberately remains an explicit editor child rather than becoming a shared
 * shell default.
 */
const subscribeWithoutSpace = () => () => {};

export function EditorZoomControl({ session }: { session?: CanvasSession }) {
  const editor = useEditorSpace();
  const code = useEditorMode() === 'code';
  const localCanvas = useOptionalCanvasSession();
  const focused = useSyncExternalStore(
    editor?.space.subscribe ?? subscribeWithoutSpace,
    () =>
      session ??
      (editor?.panelSpace
        ? panelCanvasChromeSession(editor)
        : !code && editor
          ? editor.space.getFocusedCanvasSession()
          : localCanvas),
  );
  return editor && !focused ? null : (
    <CanvasZoomControl session={focused ?? undefined} />
  );
}

function CanvasZoomControl({ session }: { session?: CanvasSession }) {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomTrigger, setZoomTrigger] = useState<HTMLButtonElement | null>(
    null,
  );
  const scale = useStore(
    session?.binding.state.viewport ?? useViewportStore,
    (viewport) => viewport.scale,
  );
  const zoomPercent = `${Math.round(scale * 100)}%`;

  return (
    <>
      <ZoomCapsule
        triggerRef={setZoomTrigger}
        open={zoomOpen}
        label={`${zoomOpen ? 'Close' : 'Open'} view options, ${zoomPercent}`}
        onClick={() => setZoomOpen((open) => !open)}
      >
        {zoomPercent}
      </ZoomCapsule>

      {zoomOpen && zoomTrigger ? (
        <Popover
          anchor={zoomTrigger}
          onClose={() => setZoomOpen(false)}
          placement='top-end'
          gap={6}
          surface='bare'
        >
          <ZoomPanel session={session} />
        </Popover>
      ) : null}
    </>
  );
}

/**
 * The zoom capsule itself: the current zoom, then the view-options glyph. The
 * value is a slot so the loading surface can stand a placeholder in it before
 * the document's viewport is known.
 */
export function ZoomCapsule({
  open = false,
  label,
  triggerRef,
  onClick,
  children,
}: {
  open?: boolean;
  label?: string;
  triggerRef?: Ref<HTMLButtonElement>;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      ref={triggerRef}
      type='button'
      aria-label={label}
      aria-expanded={open}
      aria-controls='zoom-panel'
      onClick={onClick}
      style={{ height: CONTROL_HEIGHT }}
      className={cn(
        CONTROL_TILE_CLASS,
        'gap-2 px-2.5',
        open ? CONTROL_TILE_ACTIVE_CLASS : CONTROL_TILE_RESTING_CLASS,
      )}
    >
      <span
        className={cn(
          'min-w-8 text-section-label font-medium tabular-nums',
          open ? 'text-app-inverted-foreground' : 'text-foreground-subtle',
        )}
      >
        {children}
      </span>
      <SlidersHorizontal aria-hidden='true' size={14} strokeWidth={1.75} />
    </button>
  );
}
