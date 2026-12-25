import { CanvasToaster } from '@repo/ui-kit/feedback/Toaster';
import { useState, type CSSProperties, type ReactNode } from 'react';
import {
  workSurfacePanes,
  type PaneRect,
} from '@/features/editor/core/editor-space/workSurfacePanes';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useBrowserTabs } from '@/features/editor/core/hooks/useBrowserTabs';
import { usePageHeader } from '@/features/editor/core/hooks/useEditorChrome';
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
 * PANE rather than the window (the loading bar, centred in the canvas) can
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
 * The canvas, in its pane of the work area (see `workSurfacePanes`): an opening
 * over one full-window canvas layer. Everything around it is opaque chrome, and
 * the frame above rounds the corners it shares with the container.
 */
export function EditorCanvases({ main }: { main: ReactNode }) {
  const editor = useEditorSpace();
  const { paneInsets } = usePageHeader();
  const { active: browserTab } = useBrowserTabs();
  const { theme } = useTheme();
  const [mainCanvasOutlet, setMainCanvasOutlet] =
    useState<HTMLDivElement | null>(null);
  const area = editor?.workArea;
  const rect =
    area && area.width > 0
      ? area
      : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  const panes = workSurfacePanes(rect.width, rect.height, paneInsets);
  const mainLeft = rect.x + panes.main.left;
  const mainTop = rect.y + panes.main.top;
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
        style={{
          left: mainLeft,
          top: mainTop,
          width: panes.main.width,
          height: panes.main.height,
        }}
      >
        {/* The pane is only an opening over the same full-window surface used
        beneath Tokens. Resizing it never allocates a new Main drawable:
        the surface is offset back by the opening's own origin, so it stays
        pinned to the window wherever the opening moves. */}
        <div ref={setMainCanvasOutlet} className='absolute inset-0' />
        {/* Notifications about the canvas, at its top. Under a browser tab
            they show in the app's corner instead. */}
        {browserTab ? null : <CanvasToaster />}
      </div>
    </>
  );
}
