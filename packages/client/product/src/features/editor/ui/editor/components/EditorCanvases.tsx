import { useCallback, type CSSProperties, type ReactNode } from 'react';
import {
  workSurfacePanes,
  type PaneRect,
} from '@/features/editor/core/editor-space/workSurfacePanes';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasSplitGeometry } from '@/features/editor/core/workspace/useCanvasSplitGeometry';
import { Panel } from '@/shared/panel';
import { useCanvasSplitResize } from '@/features/editor/core/hooks/useCanvasSplitResize';
import {
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_CORNER_RADIUS,
} from '@/shared/app-shell/metrics';
import { paneTraySurfaceLayers } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { SpacePicker } from './SpacePicker';
import { SplitDropPlaceholder } from './SplitDropPlaceholder';
import { editorWorkSurfacePanes } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import { SplitPaneTile } from './SplitPaneTile';
import { createPortal } from 'react-dom';
import { useSplitPaneTileSlots } from '@/features/editor/core/hooks/useSplitPaneControl';
import {
  useEditorMode,
  useCodeModeMainScreen,
  useCodeModeOwner,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { usePipCutoutRef } from '@/features/editor/core/code-mode/usePipCutoutRef';
import { CodeModeOpening } from './CodeModeOpening';
import { CodeModeStartingProject } from './CodeModeStartingProject';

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
 * The canvases, each in its own rounded pane NESTED in the work area — one
 * pane while Main is alone, two while split, the side's alone while it is
 * maximized (see `workSurfacePanes`). Around them, the tray: the page's own
 * container, painted over the full-window canvas layer everywhere but the
 * panes, with each pane's shadow cast onto it.
 */
export function EditorCanvases({
  main,
  canvasControls,
}: {
  main: ReactNode;
  canvasControls?: ReactNode;
}) {
  const editor = useEditorSpace();
  const code = useEditorMode() === 'code';
  const codeMode = useCodeModeOwner();
  const mainScreen = useCodeModeMainScreen();
  const browserCutout = usePipCutoutRef();
  const trayCutout = usePipCutoutRef();
  const tileSlots = useSplitPaneTileSlots();
  const visible = useCanvasSplitGeometry();
  const side = editor?.side;
  const mainContent = code
    ? editor?.presentation?.content
    : editor?.mainContent;
  const publishOutlet = editor?.publishOutlet;
  const outlet = useCallback(
    (element: HTMLDivElement | null) => publishOutlet?.('side', element),
    [publishOutlet],
  );
  const mainOutlet = useCallback(
    (element: HTMLDivElement | null) => {
      const releaseCutout = browserCutout(element);
      const target = code ? 'presentation' : 'main';
      publishOutlet?.(target, element);
      return () => {
        releaseCutout?.();
        publishOutlet?.(target, null);
      };
    },
    [publishOutlet, browserCutout, code],
  );
  const rect =
    visible.width > 0
      ? visible
      : { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight };
  const { side: presentation, panes } =
    editor && !code
      ? editorWorkSurfacePanes(
          editor,
          rect.width,
          rect.height,
          WORK_SURFACE_PANE_INSET,
        )
      : {
          side: 'none' as const,
          panes: workSurfacePanes(
            rect.width,
            rect.height,
            undefined,
            'none',
            WORK_SURFACE_PANE_INSET,
          ),
        };
  const resize = useCanvasSplitResize(panes.contentWidth);
  const hidden = !panes.mainVisible;
  const mainLeft = rect.x + panes.main.left;
  const mainTop = rect.y + panes.main.top;
  const place = (pane: PaneRect) => ({
    left: rect.x + pane.left,
    top: rect.y + pane.top,
    width: pane.width,
    height: pane.height,
  });
  // An empty side half shows the picker straight on the tray, so it cuts no
  // pane out of it and casts no pane shadow.
  const pickerShown =
    !side || side.adapter.descriptor.resource.kind === 'tools';
  const mainIsCanvas = !code && panes.mainVisible && !mainContent;
  const sideIsCanvas = !!side?.adapter.canvasSession;
  const leftCanvas =
    presentation === 'split' && mainIsCanvas && sideIsCanvas && panes.side
      ? editor?.mainSide === 'right'
        ? { id: 'side', pane: panes.side }
        : { id: 'main', pane: panes.main }
      : null;
  const holes = [
    ...(panes.mainVisible ? [panes.main] : []),
    ...(panes.side && !pickerShown ? [panes.side] : []),
  ];

  return (
    <>
      <CodeModeOpening
        controls={canvasControls}
        hidden={hidden || !!mainContent}
        designRect={{
          x: mainLeft,
          y: mainTop,
          width: panes.main.width,
          height: panes.main.height,
        }}
      >
        {(_floating, opening) => {
          const canvasTransform =
            code && codeMode ? codeMode.getCanvasTransform() : null;
          return (
            <div
              data-canvas-surface='window'
              data-canvas-presentation={code ? '' : undefined}
              className='absolute left-0 top-0 h-screen w-screen'
              inert={!!mainContent || code}
              aria-hidden={!!mainContent || code || undefined}
              style={{
                ...canvasSurfaceStyle(code ? 0 : mainLeft, code ? 0 : mainTop, {
                  left: 0,
                  top: 0,
                  width: code ? panes.main.width : opening.width,
                  height: code ? panes.main.height : opening.height,
                }),
                visibility: mainContent && !code ? 'hidden' : undefined,
                transformOrigin: 'top left',
                transform: canvasTransform
                  ? `translate(${canvasTransform.offsetX}px, ${canvasTransform.offsetY}px) scale(${canvasTransform.scale})`
                  : undefined,
              }}
            >
              {main}
            </div>
          );
        }}
      </CodeModeOpening>
      <CodeModeOpening
        content='app'
        hidden={hidden || !mainContent}
        designRect={{
          x: mainLeft,
          y: mainTop,
          width: panes.main.width,
          height: panes.main.height,
        }}
      >
        {(_floating, opening) => (
          <div
            ref={mainOutlet}
            inert={code && mainScreen === 'canvas'}
            className='absolute inset-0 overflow-hidden'
            style={{ pointerEvents: mainContent || code ? 'auto' : 'none' }}
          >
            {code && !mainContent ? (
              <div
                data-code-mode-project-viewport
                className='absolute left-0 top-0'
                style={{
                  width: panes.main.width,
                  height: panes.main.height,
                  transformOrigin: 'top left',
                  transform: `scale(${opening.width / Math.max(1, panes.main.width)})`,
                }}
              >
                <CodeModeStartingProject />
              </div>
            ) : null}
          </div>
        )}
      </CodeModeOpening>
      {panes.side && editor ? (
        <div
          id='side-canvas-pane'
          role='region'
          // Its canvas follows this opening wherever the pane is placed.
          data-canvas-opening
          aria-label='Side canvas pane'
          // The picker cuts no hole in the tray, so it stands above it.
          className={pickerShown ? 'absolute z-[1]' : 'absolute z-0'}
          style={place(panes.side)}
        >
          <div
            // The picker's cards cast their shadows past the pane's edge.
            className={
              pickerShown
                ? 'absolute inset-0 overflow-visible'
                : 'absolute inset-0 overflow-hidden'
            }
            ref={outlet}
          >
            {editor.splitDropPreview ? (
              <SplitDropPlaceholder side={editor.splitDropPreview} />
            ) : pickerShown ? (
              <SpacePicker />
            ) : null}
          </div>
        </div>
      ) : null}
      {/* The tray: the page's own container, painted opaque over the canvases
          everywhere but the panes. The frame above rounds its outer corners;
          this rounds the panes'. Pointer-transparent — the margins are
          nobody's canvas. */}
      <div
        ref={trayCutout}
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
            holes,
            radius: WORK_SURFACE_CORNER_RADIUS,
          }),
        }}
      />
      {/* Each pane's shadow, cast onto the tray around it. A box shadow is
          never painted inside its own box, so these transparent boxes over the
          panes shade only the tray and leave the canvases — and a browser's
          native page — untouched. */}
      {holes.map((pane, index) => (
        <div
          key={index}
          aria-hidden='true'
          data-pane-shadow=''
          className='pointer-events-none absolute z-0'
          style={{
            ...place(pane),
            borderRadius: WORK_SURFACE_CORNER_RADIUS,
            boxShadow: 'var(--app-split-pane-shadow)',
          }}
        />
      ))}
      {[...tileSlots].map(([paneId, slot]) =>
        createPortal(<SplitPaneTile paneId={paneId} />, slot, paneId),
      )}
      {leftCanvas ? (
        // Both halves are canvases: the canvas controls, and the tile above
        // them, stand over the right one; the left one gets its own tile at
        // the same place in its pane.
        <div
          className='pointer-events-none absolute z-[2] flex justify-end'
          style={{
            left: place(leftCanvas.pane).left,
            top: place(leftCanvas.pane).top + WORK_SURFACE_PANE_INSET,
            width: leftCanvas.pane.width - WORK_SURFACE_PANE_INSET,
          }}
        >
          <SplitPaneTile paneId={leftCanvas.id} />
        </div>
      ) : null}
      {panes.gap ? (
        // After the tray, so the handle's hover line shows over it; centred
        // in the gap the user sees between the two panes.
        <div
          className='absolute z-0 w-0'
          style={{
            left: rect.x + panes.gap.left + panes.gap.width / 2,
            top: rect.y + panes.main.top,
            height: panes.main.height,
          }}
        >
          <Panel.Provider {...resize}>
            <Panel.ResizeHandle
              label='Resize side canvas'
              controls='side-canvas-pane'
            />
          </Panel.Provider>
        </div>
      ) : null}
    </>
  );
}
