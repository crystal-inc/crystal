import { useState, type ReactNode, type Ref } from 'react';
import { useStore } from 'zustand';
import { SlidersHorizontal } from '@repo/ui-kit/icons';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { cn } from '@repo/ui-kit/utils/cn';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { useEditorMode } from '@/features/editor/core/code-mode/CodeModeContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useSharedInspectorSession } from '@/features/editor/core/hooks/useSharedInspectorSession';
import {
  CanvasSessionProvider,
  useOptionalCanvasSession,
} from '@/features/editor/core/workspace/CanvasSessionContext';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { ZoomPanel } from './ZoomPanel';
import {
  CONTROL_HEIGHT,
  CONTROL_TILE_CLASS,
  CONTROL_TILE_RESTING_CLASS,
} from '@/shared/app-shell';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';

/** The zoom capsule's distance from the canvas's bottom: the toolbar's, so both rest on one line. */
export const ZOOM_CAPSULE_BOTTOM = TOOLBAR_EDGE_GAP;

export function EditorZoomControl() {
  const editor = useEditorSpace();
  const sharedSession = useSharedInspectorSession();
  const localSession = useOptionalCanvasSession();
  const code = useEditorMode() === 'code';
  const session = code && !editor?.panelSpace ? localSession : sharedSession;
  if (editor?.panelSpace && !session) return null;
  const control = <CanvasZoomControl key={session?.descriptor.viewId} />;
  return session ? (
    <WorkspaceDocProvider value={session.document}>
      <CanvasSessionProvider value={session}>{control}</CanvasSessionProvider>
    </WorkspaceDocProvider>
  ) : (
    control
  );
}

function CanvasZoomControl() {
  const ports = useCanvasPorts();
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomTrigger, setZoomTrigger] = useState<HTMLButtonElement | null>(
    null,
  );
  const scale = useStore(ports.viewport, (viewport) => viewport.scale);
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
        // A 30px capsule reads as a pill at the tiles' 12px; the toolbar's controls use 8px.
        'gap-2 rounded-[8px] px-2.5 aria-expanded:bg-app-control-hover aria-expanded:text-foreground aria-expanded:hover:bg-app-control-hover',
        CONTROL_TILE_RESTING_CLASS,
      )}
    >
      <span className='min-w-[37px] text-center text-section-label font-medium tabular-nums'>
        {children}
      </span>
      <SlidersHorizontal aria-hidden='true' size={14} strokeWidth={1.75} />
    </button>
  );
}
