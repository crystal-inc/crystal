import { CanvasToaster } from '@repo/ui-kit/feedback/Toaster';
import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  workSurfacePanes,
  type PaneRect,
} from '@/features/editor/core/editor-space/workSurfacePanes';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import {
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_CORNER_RADIUS,
} from '@/shared/app-shell/metrics';
import { paneTraySurfaceLayers } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { CanvasOutlet } from './CanvasOutlet';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { getClientHost } from '@/platform';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';

/**
 * The window-pinned surface behind the Main opening, offset back by the
 * opening's origin. It also publishes where the opening sits on it
 * (`--canvas-opening-*`), so content drawn on the surface that belongs to the
 * PANE rather than the window — the loading bar, centred in the canvas — can
 * place itself without measuring anything.
 */
function canvasSurfaceStyle(
  left: number,
  top: number,
  pane: PaneRect,
): CSSProperties {
  return {
    left: -left,
    top: -top,
    '--canvas-opening-x': `${left}px`,
    '--canvas-opening-y': `${top}px`,
    '--canvas-opening-width': `${pane.width}px`,
    '--canvas-opening-height': `${pane.height}px`,
  } as CSSProperties;
}

/**
 * The canvas, in its own rounded pane NESTED in the work area (see
 * `workSurfacePanes`). Around it, the tray: the page's own container, painted
 * over the full-window canvas layer everywhere but the pane, with the pane's
 * shadow cast onto it.
 */
export function EditorCanvases({ main }: { main: ReactNode }) {
  const editor = useEditorSpace();
  const { theme } = useTheme();
  const [mainCanvasOutlet, setMainCanvasOutlet] =
    useState<HTMLDivElement | null>(null);
  const area = editor?.workArea;
  const rect =
    area && area.width > 0
      ? area
      : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  const panes = workSurfacePanes(
    rect.width,
    rect.height,
    WORK_SURFACE_PANE_INSET,
  );
  const mainLeft = rect.x + panes.main.left;
  const mainTop = rect.y + panes.main.top;
  const place = (pane: PaneRect) => ({
    left: rect.x + pane.left,
    top: rect.y + pane.top,
    width: pane.width,
    height: pane.height,
  });
  const nativeMainCanvas = getClientHost().renderer.kind === 'native';

  return (
    <>
      <CanvasOutlet outlet={mainCanvasOutlet}>
        <div
          data-canvas-surface='window'
          data-native-canvas-cover={nativeMainCanvas || undefined}
          className='absolute left-0 top-0 h-screen w-screen'
          style={{
            ...canvasSurfaceStyle(mainLeft, mainTop, panes.main),
            backgroundColor: nativeMainCanvas
              ? `var(--native-canvas-reveal, ${resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, theme)})`
              : undefined,
          }}
        >
          {main}
        </div>
      </CanvasOutlet>
      <div
        role='region'
        aria-label='Main canvas pane'
        data-canvas-opening
        className='absolute z-0 overflow-clip'
        style={place(panes.main)}
      >
        {/* The pane is only an opening over the same full-window surface used
        beneath Tokens. Resizing it never allocates a new Main drawable:
        the surface is offset back by the opening's own origin, so it stays
        pinned to the window wherever the opening moves. */}
        <div ref={setMainCanvasOutlet} className='absolute inset-0' />
        {/* Notifications about the canvas, at its top. */}
        <CanvasToaster />
      </div>
      {/* The tray: the page's own container, painted opaque over the canvas
      everywhere but the pane. The frame above rounds its outer corners;
      this rounds the pane's. Pointer-transparent — the margins are
      nobody's canvas. */}
      <div
        aria-hidden='true'
        data-pane-tray=''
        className='pointer-events-none absolute z-0'
        style={{
          left: rect.x,
          top: rect.y,
          width: rect.width,
          height: rect.height,
          ...paneTraySurfaceLayers({
            width: rect.width,
            height: rect.height,
            holes: [panes.main],
            radius: WORK_SURFACE_CORNER_RADIUS,
          }),
        }}
      />
      {/* The pane's shadow, cast onto the tray around it. A box shadow is
      never painted inside its own box, so this transparent box over the
      pane shades only the tray and leaves the canvas untouched. */}
      <div
        aria-hidden='true'
        data-pane-shadow=''
        className='pointer-events-none absolute z-0'
        style={{
          ...place(panes.main),
          borderRadius: WORK_SURFACE_CORNER_RADIUS,
          boxShadow: 'var(--app-split-pane-shadow)',
        }}
      />
    </>
  );
}
