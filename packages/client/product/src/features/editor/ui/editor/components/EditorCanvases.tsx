import {
  useCallback,
  useRef,
  useId,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefCallback,
} from 'react';
import {
  workSurfacePanes,
  type PaneRect,
} from '@/features/editor/core/editor-space/workSurfacePanes';
import type { PipRect } from '@/shared/picture-in-picture/pipGeometry';
import { panelSpaceContentRect } from '@/features/editor/core/editor-space/panelSpacePanes';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useCanvasSplitGeometry } from '@/features/editor/core/workspace/useCanvasSplitGeometry';
import { Panel } from '@/shared/panel';
import { useCanvasSplitResize } from '@/features/editor/core/hooks/useCanvasSplitResize';
import {
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_CORNER_RADIUS,
} from '@/shared/app-shell/metrics';
import {
  PANE_TRAY_FILL,
  paneTraySurfaceLayers,
} from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { SpacePicker } from './SpacePicker';
import { editorWorkSurfacePanes } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import { SplitPaneTile } from './SplitPaneTile';
import { PanelSpaceSurface } from './PanelSpaceSurface';
import { CanvasOutlet } from './CanvasOutlet';
import { createPortal } from 'react-dom';
import { useSplitPaneTileSlots } from '@/features/editor/core/hooks/useSplitPaneControl';
import {
  useEditorMode,
  useCodeModeCanvasTransform,
  useCodeModeCanvasEditable,
  useCodeModeBounds,
  useCodeModeDockLayout,
  useCodeModeOwner,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { useEditorTabs } from '@/features/editor/core/hooks/useEditorTabs';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import type { CanvasSession } from '@/features/editor/core/workspace/canvasSession';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useMountEffect } from '@repo/shared/react';
import { PageCanvas } from './PageCanvas';
import type { CanvasResourceDescriptor } from '@/features/editor/core/editor-space/editorSpace';
import type { WorkspacePage } from '@repo/workspace';
import { useCodeModeDockActions } from '@/features/editor/core/code-mode/useCodeModeDockActions';
import { usePipCutoutRef } from '@/features/editor/core/code-mode/usePipCutoutRef';
import { CodeModeOpening } from './CodeModeOpening';
import { CodeModeStartingProject } from './CodeModeStartingProject';
import { CodePreviewTabs } from './CodePreviewTabs';
import { useTheme } from '@/features/editor/core/hooks/useTheme';
import { getClientHost } from '@/platform';
import {
  DEFAULT_WORK_SURFACE_COLOR,
  resolveWorkSurfaceColor,
} from '@/shared/work-surface';

function fitPreviewStyle(area: PipRect, opening: PipRect): CSSProperties {
  // Fit the full layout uniformly, preserving it through the swap.
  const scale = Math.min(
    opening.width / Math.max(1, area.width),
    opening.height / Math.max(1, area.height),
  );
  return {
    width: area.width,
    height: area.height,
    left: (opening.width - area.width * scale) / 2,
    top: (opening.height - area.height * scale) / 2,
    transform: scale === 1 ? undefined : `scale(${scale})`,
    transformOrigin: 'top left',
    // Fill only the margins. The native canvases need transparent pane holes.
    boxShadow: scale === 1 ? undefined : '0 0 0 100vmax var(--app-surface-bg)',
  };
}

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
  onFocusChat,
}: {
  main: ReactNode;
  onFocusChat?: () => void;
}) {
  const editor = useEditorSpace();
  const code = useEditorMode() === 'code';
  const canvasEditable = useCodeModeCanvasEditable();
  const canvasTransform = useCodeModeCanvasTransform();
  const previewBounds = useCodeModeBounds()?.preview;
  const dock = useCodeModeDockLayout();
  const owner = useCodeModeOwner();
  const { closePip } = useCodeModeDockActions();
  const [previewCanvasSession, setPreviewCanvasSession] =
    useState<CanvasSession>();
  const appPanelId = useId();
  const canvasPanelId = `${appPanelId}-canvas`;
  const alternatePanelId = `${appPanelId}-alternate`;
  const browserCutout = usePipCutoutRef();
  const trayCutout = usePipCutoutRef();
  const tileSlots = useSplitPaneTileSlots();
  const visible = useCanvasSplitGeometry();
  const { theme } = useTheme();
  const side = editor?.side;
  const mainContent = editor?.mainContent;
  const appView = code
    ? (dock?.views?.app ?? owner?.getScreenView('app'))
    : undefined;
  const canvasView = code
    ? (dock?.views?.canvas ?? owner?.getScreenView('canvas'))
    : undefined;
  const appContent = editor?.codeAppBrowser;
  const alternate = canvasView?.kind === 'browser' ? canvasView : null;
  const alternateContent = editor?.codeCanvasBrowser;
  const projectTabId = `${appPanelId}-project`;
  const publishOutlet = editor?.publishOutlet;
  const outlet = useCallback(
    (element: HTMLDivElement | null) => publishOutlet?.('side', element),
    [publishOutlet],
  );
  const mainOutlet = useCallback(
    (element: HTMLDivElement | null) => publishOutlet?.('main', element),
    [publishOutlet],
  );
  const appOutlet = useCallback(
    (element: HTMLDivElement | null) =>
      publishOutlet?.('presentation', element),
    [publishOutlet],
  );
  const alternateOutlet = useCallback(
    (element: HTMLDivElement | null) =>
      publishOutlet?.('presentation-alternate', element),
    [publishOutlet],
  );
  const [mainCanvasOutlet, setMainCanvasOutlet] =
    useState<HTMLDivElement | null>(null);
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
  const panelSpace = editor?.panelSpace;
  const borrowedPane = editor?.borrowedMainId
    ? panelSpace?.find(
        (pane) =>
          pane.activeViewId === editor.borrowedMainId &&
          (editor.layout.maximizedPaneId === null ||
            editor.layout.maximizedPaneId === pane.id),
      )
    : undefined;
  const hidden = !panes.mainVisible;
  const mainLeft = rect.x + panes.main.left;
  const mainTop = rect.y + panes.main.top;
  const mainRect = {
    x: mainLeft,
    y: mainTop,
    width: panes.main.width,
    height: panes.main.height,
  };

  const mainObscured = !!mainContent && !code && !borrowedPane;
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
  const mainIsCanvas = panes.mainVisible && !mainContent;
  const nativeMainCanvas =
    !mainObscured && getClientHost().renderer.kind === 'native';
  const sideIsCanvas = !!side?.adapter.canvasSession;
  const leftCanvas =
    presentation === 'split' && mainIsCanvas && sideIsCanvas && panes.side
      ? editor?.mainSide === 'right'
        ? { id: 'side', pane: panes.side }
        : { id: 'main', pane: panes.main }
      : null;
  const codePane = panelSpaceContentRect(panes.main, 0);
  const codeViewport = previewBounds ?? {
    x: rect.x + codePane.left,
    y: rect.y + codePane.top,
    width: codePane.width,
    height: codePane.height,
  };
  const holes = [
    ...(panes.mainVisible ? [code ? codePane : panes.main] : []),
    ...(panes.side && !pickerShown ? [panes.side] : []),
  ];

  const renderMainCanvas = (
    outlet: HTMLElement | null,
    transform = code && !panelSpace ? canvasTransform : undefined,
  ) => (
    <CanvasOutlet outlet={outlet}>
      <div
        data-canvas-surface={borrowedPane ? undefined : 'window'}
        data-canvas-presentation={code && !borrowedPane ? '' : undefined}
        data-native-canvas-cover={nativeMainCanvas || undefined}
        className={
          borrowedPane
            ? 'absolute inset-0'
            : 'absolute left-0 top-0 h-screen w-screen'
        }
        inert={mainObscured || (!canvasEditable && !borrowedPane)}
        aria-hidden={
          mainObscured || (!canvasEditable && !borrowedPane) || undefined
        }
        style={{
          ...(borrowedPane
            ? undefined
            : canvasSurfaceStyle(
                code ? 0 : mainLeft,
                code ? 0 : mainTop,
                panes.main,
              )),
          backgroundColor: nativeMainCanvas
            ? `var(--native-canvas-reveal, ${resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, theme)})`
            : undefined,
          visibility: mainObscured || alternate ? 'hidden' : undefined,
          transformOrigin: 'top left',
          transform:
            transform && !borrowedPane
              ? `translate(${transform.offsetX}px, ${transform.offsetY}px) scale(${transform.scale})`
              : undefined,
        }}
      >
        {main}
      </div>
    </CanvasOutlet>
  );

  const paneTray = (
    <>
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
      {/* In Code mode the panel below the tabs owns its shadow. */}
      {!code &&
        holes.map((pane, index) => (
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
    </>
  );

  const alternatePanel = (floating: boolean, opening: PipRect) =>
    alternate ? (
      <CodeBrowserPanel
        panelId={alternatePanelId}
        tabId={alternate.id ?? projectTabId}
        floating={floating}
        outlet={alternateOutlet}
        background={resolveWorkSurfaceColor(DEFAULT_WORK_SURFACE_COLOR, theme)}
        opening={opening}
        viewport={codeViewport}
        showProject={!alternateContent && alternate.id === null}
        onFocusChat={onFocusChat}
      />
    ) : null;

  const standardPanes = (
    <>
      <CodeModeOpening
        id={canvasPanelId}
        hidden={hidden}
        designRect={mainRect}
        browser={!!alternate}
        onClose={closePip}
      >
        {(floating, opening) => (
          <>
            <div ref={setMainCanvasOutlet} className='absolute inset-0' />
            {alternatePanel(floating, opening)}
            {!code ? (
              <div
                ref={mainOutlet}
                className='absolute inset-0 overflow-hidden'
                style={{ pointerEvents: mainContent ? 'auto' : 'none' }}
              />
            ) : null}
          </>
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
            {pickerShown ? <SpacePicker /> : null}
          </div>
        </div>
      ) : null}
      {paneTray}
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
  const spaceArea = code ? (previewBounds ?? mainRect) : rect;
  const spaceSurface = panelSpace ? (
    <PanelSpaceSurface
      key={editor.anchor}
      editor={editor}
      area={spaceArea}
      embedded
    />
  ) : null;

  return (
    <>
      {!panelSpace || borrowedPane
        ? renderMainCanvas(
            borrowedPane
              ? (editor?.outlets.get(borrowedPane.id) ?? null)
              : mainCanvasOutlet,
          )
        : null}
      {panelSpace ? (
        <CodeModeOpening
          id={canvasPanelId}
          space
          browser={!!alternate}
          hidden={false}
          designRect={rect}
          onClose={closePip}
        >
          {(floating, opening, concealed) => (
            <>
              <div className='absolute inset-0' inert={floating || !!alternate}>
                <div
                  className='absolute'
                  data-scaled-browser-layout={
                    code && !concealed && !alternate ? '' : undefined
                  }
                  data-code-canvas-group={
                    code
                      ? concealed || alternate
                        ? 'tucked'
                        : 'code'
                      : 'design'
                  }
                  style={{
                    ...fitPreviewStyle(spaceArea, opening),
                    visibility: alternate ? 'hidden' : undefined,
                  }}
                >
                  {spaceSurface}
                </div>
              </div>
              {alternatePanel(floating, opening)}
            </>
          )}
        </CodeModeOpening>
      ) : (
        standardPanes
      )}
      {code && panelSpace ? paneTray : null}
      {code && editor?.presentation ? (
        <div
          className='pointer-events-auto absolute z-[52]'
          data-code-preview-strip=''
          style={{
            left: mainRect.x,
            top: mainRect.y,
            width: mainRect.width,
          }}
        >
          <CodePreviewTabs
            projectTabId={projectTabId}
            panelId={appPanelId}
            alternatePanelId={alternatePanelId}
            canvasPanelId={canvasPanelId}
          />
        </div>
      ) : null}
      {code ? (
        <CodeModeOpening
          content='app'
          browser={appView?.kind !== 'design'}
          previewSession={
            appView?.kind === 'design' ? previewCanvasSession : undefined
          }
          hidden={false}
          designRect={mainRect}
          onClose={closePip}
        >
          {(floating, opening, concealed) =>
            appView?.kind === 'design' ? (
              !concealed ? (
                <CodeCanvasPage
                  tabId={appView.id ?? dock?.canvasSourceId ?? null}
                  opening={opening}
                  viewport={codeViewport}
                  onSession={setPreviewCanvasSession}
                />
              ) : null
            ) : (
              <CodeBrowserPanel
                cutout={browserCutout}
                panelId={appPanelId}
                tabId={appContent?.adapter.descriptor.viewId ?? projectTabId}
                floating={floating}
                outlet={appOutlet}
                background={resolveWorkSurfaceColor(
                  DEFAULT_WORK_SURFACE_COLOR,
                  theme,
                )}
                opening={opening}
                viewport={codeViewport}
                showProject={!appContent && appView?.id === null}
                onFocusChat={onFocusChat}
              />
            )
          }
        </CodeModeOpening>
      ) : null}
    </>
  );
}

function CodeCanvasPage({
  tabId,
  opening,
  viewport,
  onSession,
}: {
  tabId: string | null;
  opening: PipRect;
  viewport: PipRect;
  onSession(session: CanvasSession | undefined): void;
}) {
  const doc = useWorkspaceDoc();
  const { tabs, activeTabId } = useEditorTabs();
  const tab = tabs.find(({ id }) => id === (tabId ?? activeTabId));
  const page =
    tab?.resource.kind === 'canvas'
      ? doc.getPage(tab.resource.pageId)
      : undefined;
  if (!page) return null;
  return (
    <div
      className='absolute overflow-hidden'
      style={fitPreviewStyle(viewport, opening)}
      data-code-canvas-group='code'
      data-canvas-opening
    >
      <CodeCanvasPageView key={page.id} page={page} onSession={onSession} />
    </div>
  );
}

function CodeCanvasPageView({
  page,
  onSession,
}: {
  page: WorkspacePage;
  onSession(session: CanvasSession | undefined): void;
}) {
  const doc = useWorkspaceDoc();
  const [owned] = useState(() => {
    const resource: CanvasResourceDescriptor = {
      kind: 'canvas',
      key: page.id,
      workspaceId: doc.id,
      pageId: page.id,
    };
    return createPageCanvasSession(
      doc,
      page,
      {
        viewId: crypto.randomUUID(),
        paneId: 'presentation',
        resource,
      },
      () => false,
    );
  });
  const lifetime = useRef(0);
  useMountEffect(() => {
    const current = ++lifetime.current;
    onSession(owned.session);
    return () => {
      onSession(undefined);
      queueMicrotask(() => {
        if (lifetime.current === current) owned.close();
      });
    };
  });
  return <PageCanvas owned={owned} />;
}

function CodeBrowserPanel({
  cutout,
  panelId,
  tabId,
  floating,
  outlet,
  background,
  opening,
  viewport,
  showProject,
  onFocusChat,
}: {
  cutout?: RefCallback<HTMLDivElement>;
  panelId: string;
  tabId: string;
  floating: boolean;
  outlet: RefCallback<HTMLDivElement>;
  background: string;
  opening: PipRect;
  viewport: PipRect;
  showProject: boolean;
  onFocusChat?: () => void;
}) {
  const fitted =
    !showProject &&
    (opening.width !== viewport.width || opening.height !== viewport.height);
  return (
    <div
      ref={cutout}
      inert={floating}
      className='absolute inset-0 flex flex-col overflow-hidden'
      style={
        {
          backgroundColor: PANE_TRAY_FILL,
          '--code-preview-background': background,
        } as CSSProperties
      }
    >
      <div
        ref={outlet}
        id={panelId}
        role={floating ? undefined : 'tabpanel'}
        aria-labelledby={floating ? undefined : tabId}
        data-scaled-browser-layout={fitted ? '' : undefined}
        className={
          fitted
            ? 'absolute overflow-hidden'
            : 'relative min-h-0 flex-1 overflow-hidden'
        }
        style={{
          ...(fitted ? fitPreviewStyle(viewport, opening) : undefined),
          borderRadius: WORK_SURFACE_CORNER_RADIUS,
          backgroundColor: 'var(--code-preview-background)',
          boxShadow: 'var(--app-split-pane-shadow)',
        }}
      >
        {showProject ? (
          <div
            data-code-mode-project-viewport
            className='absolute left-0 top-0'
            style={{
              width: viewport.width,
              height: viewport.height,
              transformOrigin: 'top left',
              transform: `scale(${opening.width / Math.max(1, viewport.width)})`,
            }}
          >
            <CodeModeStartingProject onFocusChat={onFocusChat} />
          </div>
        ) : null}
      </div>
    </div>
  );
}
