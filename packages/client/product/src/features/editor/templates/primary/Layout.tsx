import { useEditorAgentsPanel } from '@/features/editor/core/hooks/useEditorAgentsPanel';
import { useEditorLinkNavigation } from '@/features/editor/core/hooks/useEditorLinkNavigation';
import { DocumentPagesDialog } from './page-tabs/DocumentPagesDialog';
import { useEditorTabActions } from '@/features/editor/core/hooks/useEditorTabActions';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { useReducer, useRef, type CSSProperties } from 'react';
import { motion, useTransform } from 'framer-motion';
import {
  CodeModeProvider,
  useCodeModeCanvasEditable,
  useCodeModeFrameRef,
  useCodeModeOwner,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { PANEL_SPACE_TAB_HEIGHT } from '@/features/editor/core/editor-space/panelSpacePanes';
import { usePipCutoutRef } from '@/features/editor/core/code-mode/usePipCutoutRef';
import { EditorModeSwitch } from './EditorModeSwitch';
import { Editor } from '@/features/editor/ui/editor';
import { TokensTitlebarActions } from '@/features/tokens/panel';
import { Panel, usePanelRevealMotion } from '@/shared/panel';
import {
  AppShell,
  CONTROL_HEIGHT,
  RIGHT_CONTROLS_TOP,
  WORK_SURFACE_GUTTER,
  TRAFFIC_LIGHT_RESERVE,
  useAppShellRightOverlayPanelController,
  useAppShellWorkSpaceController,
} from '@/shared/app-shell';
import { SidebarHomeView } from './SidebarHomeView';
import { PrimaryToolbar } from './Toolbar';
import { CodeCanvasToolbar } from './CodeCanvasToolbar';
import { InspectorContent } from './Inspector';
import { EditorZoomControl } from './InspectorControls';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import {
  WorkspaceDocProvider,
  useOptionalWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { CanvasAutocomplete } from '@/features/canvas-autocomplete/CanvasAutocomplete';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import {
  useCanvasTokensActions,
  useDisableBrowserZoom,
  useInspectorContent,
  usePages,
  useSceneRootIds,
  useZoomKeyboard,
} from '@/features/editor/core/hooks';
import {
  EDITOR_STORAGE_KEYS,
  editorPanelPersistence,
} from '@/features/editor/core/storage/editorStorage';
import { useCatalogNavigation } from '@/features/workspace-catalog';
import {
  RequireWorkspaceCatalog,
  WorkspaceVisitRecorder,
} from '@/features/workspace-catalog';
import {
  RequireWorkspacePreviewRuntime,
  WorkspacePreviewLifecycle,
} from '@/features/workspace-preview';
import { LocalPagePreviewBaking } from '@/features/editor/core/page-previews/LocalPagePreviewBaking';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { WorkSpaceContext, useWorkSpaceValue } from './WorkSpaceContext';
import { PendingPromptBridge } from './PendingPromptBridge';
import { WorkSpaceTokens } from './WorkSpaceTokens';
import { WorkSpaceComponentsForFile } from './WorkSpaceComponents';
import { useMainTokensEligibility } from '../../core/hooks/useMainTokensEligibility';
import { useChatComposerShortcut } from './useChatComposerShortcut';
import {
  AGENTS_LIST_WIDTH,
  AgentsChatColumn,
  AgentsList,
  AgentsListToggle,
} from './AgentsSidePanel';
import { Comment, Component, SelectPoint3d } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { useAgentPanelAvailable } from '@/features/product-access/useProductAccess';
import { TopBarPages } from './TopBarPages';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { TopBarShare } from './TopBarShare';
import {
  TOP_BAR_ICON_BUTTON_CLASS_NAME,
  TOP_BAR_TEXT_BUTTON_CLASS_NAME,
  TOP_BAR_SEPARATOR_CLASS_NAME,
} from './topBarStyles';

import {
  WORK_SURFACE_TRAY_RADIUS,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell/metrics';
import { useWorkSurfaceLayout } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { TopBarResources } from './TopBarResources';
import { ImportJobNotice } from '@/features/import-jobs/ui/ImportJobNotice';
import { LandingNotice } from '@/features/editor/ui/editor/components/LandingNotice';
import { Collaborators } from '@/features/editor/core/workspace/collaboration/Collaborators';
import { TopBarWorkspace } from './TopBarWorkspace';
import { usePublishCanvasViewportRect } from './shell/usePublishCanvasViewportRect';
import {
  editorChromeEntranceProps,
  useEditorChromeEntrance,
} from './shell/useEditorChromeEntrance';
import {
  useWorkspaceChromeCapture,
  useWorkspaceSwitchChrome,
} from './shell/WorkspaceSwitchChrome';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import { CanvasPaneDecorations } from '@/features/editor/ui/editor/components/PageCanvas';
import { CodeCanvasReadyView } from '@/features/editor/ui/editor/components/CodeCanvasReadyView';
import { CodeCanvasReadyScope, useReadyForDevScope } from '@/features/editor/core/code-mode/CodeCanvasReadyScope';
import {
  PageTabConnectedWorkSurfaceFrame,
  PageTabWorkSurfaceBridge,
} from './page-tabs/PageTabWorkSurfaceBridge';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { RendererFatalOverlay } from '@/features/editor/ui/editor/components/RendererFatalOverlay';
import { EditorLoadingSurface } from './EditorLoadingSurface';
import { MainCanvasLoadingPlaceholder } from './MainCanvasLoadingPlaceholder';
import { SplitPaneTile } from '@/features/editor/ui/editor/components/SplitPaneTile';
import { useSplitPaneHalf } from '@/features/editor/core/hooks/useSplitPaneControl';
import { EditorFailureScreen } from '@/features/editor/ui/status/EditorFailureScreen';
import { useAgentModels } from '@/features/agent/queries/useAgentModels';
import { type AgentModelCatalogStatus } from '@/features/ai-agent/domain/aiNotices';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';

interface PrimaryLayoutProps {
  workspaceId: string;
  conversationId?: string;
}

interface NavigationActions {
  back(): void;
  forward(): void;
  returnToDashboard(): void;
}

const EMPTY_AGENT_MODELS = [] as const;
const LEFT_PANEL_TOGGLE_CLASS_NAME = cn(
  TOP_BAR_ICON_BUTTON_CLASS_NAME,
  'pointer-events-auto aria-pressed:bg-app-control aria-pressed:hover:bg-app-control-hover',
);

const UNMEASURED_PANE_INSETS = {
  top: WORK_SURFACE_PANE_INSET,
  right: WORK_SURFACE_PANE_INSET,
  bottom: WORK_SURFACE_PANE_INSET,
  left: WORK_SURFACE_PANE_INSET,
};
const CODE_CANVAS_CHROME_INSETS = {
  ...UNMEASURED_PANE_INSETS,
  top: WORK_SURFACE_PANE_INSET + PANEL_SPACE_TAB_HEIGHT,
};
const EMPTY_AGENT_DIAGNOSTICS = [] as const;

export function PrimaryLayout({
  workspaceId,
  conversationId,
}: PrimaryLayoutProps) {
  useDisableBrowserZoom();
  useZoomKeyboard();
  // On an authenticated host the editor route already opened the realtime
  // document; the local composition opens its own. Both go through one boot.
  const realtimeDocument = useOptionalWorkspaceDoc();
  const documentBinding = useOptionalWorkspaceDocumentBinding();
  const boot = useBootstrapWorkspace(
    workspaceId,
    realtimeDocument ?? undefined,
  );
  const { navigate, back, forward } = useCatalogNavigation();

  if (boot.state === 'error') {
    return (
      <EditorFailureScreen
        title='Workspace failed to load'
        message={boot.error}
        onBack={() => navigate({ screen: 'dashboard' })}
      />
    );
  }

  if (boot.state === 'loading') {
    return (
      <EditorLoadingSurface
        workspaceId={workspaceId}
        reference={documentBinding?.ref}
        onBack={() => navigate({ screen: 'dashboard' })}
      />
    );
  }

  const content = (
    <WorkspaceSurfaceProvider value={boot.surface}>
      {/*
        Two product-wide acquisitions this open document feeds. Each gate
        mounts its owner when its acquisition is ready — on a cold deep link
        that is after the editor is already on screen — and neither withholds
        the editor: a catalog that never opens leaves the name inert, and a
        host that cannot bake leaves the card without a picture.
      */}
      <RequireWorkspaceCatalog>
        <WorkspaceVisitRecorder workspaceId={workspaceId} />
        <LocalPagePreviewBaking doc={boot.doc} />
      </RequireWorkspaceCatalog>
      <RequireWorkspacePreviewRuntime>
        <WorkspacePreviewLifecycle workspace={boot.doc} />
      </RequireWorkspacePreviewRuntime>
      <ReactProfilerBoundary id='editor'>
        <PrimaryEditor
          conversationId={conversationId}
          back={back}
          forward={forward}
          returnToDashboard={() => navigate({ screen: 'dashboard' })}
        />
      </ReactProfilerBoundary>
    </WorkspaceSurfaceProvider>
  );
  return realtimeDocument === null ? (
    <WorkspaceDocProvider value={boot.doc}>{content}</WorkspaceDocProvider>
  ) : (
    content
  );
}

/** Inner component — only mounts after the doc is ready. */
function PrimaryEditor({
  conversationId,
  back,
  forward,
  returnToDashboard,
}: NavigationActions & { conversationId?: string }) {
  const { key: documentKey } = useWorkspaceViewIdentity();
  // Cached document navigation must also retire document-owned panel controllers.
  return (
    <PrimaryNavProvider key={documentKey}>
      <Editor.Provider>
        <CodeModeProvider>
          <PrimaryEditorBody
            documentKey={documentKey}
            back={back}
            forward={forward}
            returnToDashboard={returnToDashboard}
            initialSessionId={conversationId}
          />
        </CodeModeProvider>
      </Editor.Provider>
    </PrimaryNavProvider>
  );
}

/** The editor shell + canvas + chrome. */
function PrimaryEditorBody({
  documentKey,
  back,
  forward,
  returnToDashboard,
  initialSessionId,
}: NavigationActions & { documentKey: string; initialSessionId?: string }) {
  const { pages, activePageId } = usePages();
  const editorSpace = useEditorSpace();
  const { openLastCanvasPage } = useEditorTabActions();
  const codeMode = useCodeModeOwner();
  const editorMode = useEditorMode();
  const isCodeMode = editorMode === 'code';
  const codeCanvasEditable = useCodeModeCanvasEditable();
  const frameRef = useCodeModeFrameRef();
  const chromeCutoutRef = usePipCutoutRef();
  const inSpace = editorSpace?.panelSpace != null;
  const readyScope = useReadyForDevScope(isCodeMode && !inSpace);
  const splitActive = editorSpace?.splitActive === true;
  const mainIsBrowser =
    editorSpace?.mainContent?.adapter.descriptor.resource.kind === 'browser';
  const doc = useWorkspaceDoc();
  const modelQuery = useAgentModels();
  const modelDiscovery = modelQuery.data;
  const modelCatalogStatus: AgentModelCatalogStatus = modelDiscovery
    ? 'ready'
    : modelQuery.isError
      ? 'error'
      : 'loading';
  // Stable across renders (a TanStack observer method).
  const reloadModels = modelQuery.refetch;
  const availableModels = modelDiscovery?.models ?? EMPTY_AGENT_MODELS;
  const agentAvailabilityDiagnostics =
    modelDiscovery?.diagnostics ?? EMPTY_AGENT_DIAGNOSTICS;
  const rootIds = useSceneRootIds();
  const inspectorPanel = useAppShellRightOverlayPanelController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.inspectorWidth,
    }),
  });
  // The chrome enters once, as the opening file becomes the editor; the canvas
  // pane stays exactly where the loading surface had it.
  const switchingWorkspace = useWorkspaceSwitchChrome() !== null;
  const chromeEntrance = useEditorChromeEntrance(switchingWorkspace);
  const { titlebarRef, toolsRef } = useWorkspaceChromeCapture();

  // Everything floating over the canvases lays itself out in their box — the
  // pane(s) nested in the frame — rather than in the whole frame: the one box
  // both the frame's content and the right-hand overlay column below read.
  // Until the work area is measured, the panes' uniform inset stands in.
  const surfaceLayout = useWorkSurfaceLayout(WORK_SURFACE_PANE_INSET);
  const canvasChrome = isCodeMode
    ? CODE_CANVAS_CHROME_INSETS
    : (surfaceLayout?.chrome ?? UNMEASURED_PANE_INSETS);
  const mainCanvasShown =
    !editorSpace?.panelSpace &&
    !mainIsBrowser &&
    editorSpace?.layout.maximizedPaneId !== 'side';
  const sideCanvasShown = !!editorSpace?.side?.adapter.canvasSession;
  const canvasChromeHidden = isCodeMode
    ? !codeCanvasEditable
    : !mainCanvasShown && !sideCanvasShown && !surfaceLayout?.panelCanvas;
  // The canvas controls sit over the right-hand canvas, so in a split the
  // tile switching or closing a half belongs to that canvas's half.
  const controlsPaneId =
    sideCanvasShown && (!mainCanvasShown || editorSpace?.mainSide === 'left')
      ? 'side'
      : 'main';
  const splitTileShown = !!useSplitPaneHalf(controlsPaneId);
  // Below the tile when there is one, so it never covers the inspector.
  const controlsShift = splitTileShown ? CONTROL_HEIGHT + 6 : 0;
  const nonCanvasPaneShown =
    !!editorSpace?.panelSpace ||
    mainIsBrowser ||
    (!!surfaceLayout?.panes.side && !sideCanvasShown);
  // Keep chrome mounted, but confined to the visible canvas. Insets alone do
  // not stop a wide module from painting across a browser or a maximized view.
  const canvasChromeBoundaryStyle: CSSProperties = {
    overflow: nonCanvasPaneShown ? 'clip' : undefined,
    visibility: canvasChromeHidden ? 'hidden' : undefined,
  };

  const inspectorContent = useInspectorContent();
  const inspectorCollapsed = isCodeMode || inspectorContent === 'default';
  const workSpacePanel = useAppShellWorkSpaceController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
      collapsedKey: `${EDITOR_STORAGE_KEYS.tokensPanelCollapsed}:${documentKey}`,
    }),
  });
  // The Agents panel's chat card, docked right of the canvas: its width is
  // the reader's, the list beside it keeps the sidebar's. Which of the two is
  // open is the work space's.
  const agentsChatPanel = useEditorAgentsPanel();
  const mainTokens = useMainTokensEligibility();
  const chatTrigger = useRef<HTMLButtonElement>(null);
  const workSpace = useWorkSpaceValue({
    open: !workSpacePanel.state.collapsed,
    toggle: workSpacePanel.actions.toggle,
    documentId: doc.id,
    ...(initialSessionId ? { initialSessionId } : {}),
  });
  const aiAvailable = useAgentPanelAvailable();
  // The chat is a column inside the canvas frame, the list sits beside it:
  // both take their width out of the canvases' work area.
  const agentsChatReveal = usePanelRevealMotion(
    workSpace.chatOpen,
    agentsChatPanel.state.size,
  );
  const tokensReveal = usePanelRevealMotion(
    workSpace.leftOpen,
    workSpacePanel.state.size,
  );
  // The list and floating controls share one width throughout the reveal,
  // including when a quick second click reverses it.
  const agentsListReveal = usePanelRevealMotion(
    workSpace.listOpen,
    AGENTS_LIST_WIDTH,
  );
  const canvasControlsRight = useTransform(
    () =>
      (isCodeMode ? canvasChrome.right : (surfaceLayout?.chrome.right ?? 0)) +
      agentsChatReveal.width.get() +
      agentsListReveal.width.get(),
  );
  // The work space is the one panel that takes its width OUT of the canvas
  // frame, so the frame's own measurement no longer says where the shell put
  // the canvas. Handing its share over is what lets the frame publish both
  // answers — see `usePublishCanvasViewportRect`.
  const canvasViewportRef = usePublishCanvasViewportRect(tokensReveal.width);
  const chatComposer = useChatComposerShortcut(workSpace);
  const [toolbarResetVersion, resetToolbarTransientState] = useReducer(
    (version: number) => version + 1,
    0,
  );
  usePublishEditorTransientStateResetPort({
    resetWorkspace: workSpace.reset,
    resetPanel: () => {
      workSpacePanel.actions.reset();
      agentsChatPanel.actions.reset();
    },
    resetToolbarTransientState,
  });
  const { reveal: revealCanvasTokens } = useCanvasTokensActions();
  const activePage = pages.find((page) => page.id === activePageId);
  const showEmptyCanvasIntro =
    !readyScope &&
    !editorSpace?.panelSpace &&
    !mainIsBrowser &&
    mainTokens.eligible &&
    activePage?.emptyCanvasIntroPending === true &&
    rootIds.length === 0;
  const navigateLink = useEditorLinkNavigation();
  const changeMode = (mode: 'design' | 'code') => {
    if (!codeMode || codeMode.getMode() === mode) return;
    if (mode === 'code') {
      if (chatComposer.current) chatComposer.current.updateCanvasReference(null);
      else workSpace.discardLiveChatReference();
    }
    agentsChatPanel.actions.endResize?.();
    codeMode.setMode(mode);
    if (codeMode.getMode() === mode) workSpace.recordChatModeChange(mode);
  };

  const editor = (
    <AppShell.Provider
      state={{
        leftCollapsed: !workSpace.leftOpen,
        rightCollapsed: inspectorCollapsed,
      }}
      actions={{
        toggleLeft: workSpacePanel.actions.toggle,
        toggleRight: () => {},
        back,
        forward,
      }}
      meta={{}}
    >
      <WorkSpaceContext value={workSpace}>
        <PendingPromptBridge />
        <DocumentPagesDialog />
        <AppShell.Frame
          ref={frameRef}
          aria-label='Editor shell'
          onClick={navigateLink}
          {...editorChromeEntranceProps(chromeEntrance)}
        >
          {/*
              One full-window renderer layer under the whole shell, never inside
              AppShell.Main, Editor.Content, or the work-surface frame. The
              native Metal surface stays pinned to the window while the shared
              frame's inner box reports the visible hole left by opaque chrome.
              */}
          <EditorCanvases
            main={
              <>
                <Editor.Canvas
                  codeCanvas={
                    readyScope ? (
                      <CodeCanvasReadyView
                        scope={readyScope}
                        selectOnEntry
                        onOpenChat={
                          codeCanvasEditable ? workSpace.showSession : undefined
                        }
                      />
                    ) : undefined
                  }
                >
                  {editorSpace?.borrowedMainId ? (
                    <CanvasPaneDecorations />
                  ) : null}
                </Editor.Canvas>
                <MainCanvasLoadingPlaceholder
                  workspaceId={doc.id}
                  reference={getWorkspaceDocumentRef(doc)}
                />
              </>
            }
          />

          <AppShell.Main
            ref={chromeCutoutRef}
            className='pointer-events-none'
            style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
          >
            <Editor.Content>
              <PageTabWorkSurfaceBridge
                // The frame holds the canvases as nested panes, so its corners
                // grow by the inset and its curve and the panes' share a centre.
                frameCornerRadius={WORK_SURFACE_TRAY_RADIUS}
                // The connected tab merges into the panes' TRAY, never into a
                // canvas, so it takes the tray's colour.
                canvasColor={PANE_TRAY_FILL}
              >
                <div className='flex flex-col flex-1 min-w-0'>
                  <AppShell.TopBar
                    contentRef={titlebarRef}
                    aria-label='Editor titlebar'
                  >
                    <motion.div
                      aria-hidden={!workSpace.leftOpen}
                      inert={!workSpace.leftOpen}
                      className='pointer-events-auto h-full min-w-0 shrink-0 overflow-hidden'
                      data-editor-work-space-titlebar
                      style={{ width: tokensReveal.width }}
                    >
                      <div
                        className='flex h-full min-w-0 items-center gap-1.5'
                        style={{
                          width: workSpacePanel.state.size,
                          paddingLeft: TRAFFIC_LIGHT_RESERVE,
                          paddingRight: WORK_SURFACE_GUTTER,
                        }}
                      >
                        <h2 className='truncate text-title font-medium text-foreground'>
                          {workSpace.leftView === 'components'
                            ? 'Components'
                            : 'Tokens'}
                        </h2>
                        <div className='flex-1' />
                        {/* Pinning the Tokens to the canvas closes this
                         *  panel and records the ask — the only thing
                         *  that puts the module on the canvas. */}
                        {workSpace.leftView === 'tokens' ? (
                          <TokensTitlebarActions
                            onPinToCanvas={
                              mainTokens.eligible
                                ? () => {
                                    revealCanvasTokens();
                                    workSpacePanel.actions.toggle();
                                  }
                                : undefined
                            }
                          />
                        ) : null}
                        <AppShell.PanelToggle
                          side='left'
                          surface='raised'
                          expandedLabel={
                            workSpace.leftView === 'components'
                              ? 'Close Components'
                              : 'Close Tokens'
                          }
                        />
                      </div>
                    </motion.div>
                    <div
                      className='pointer-events-none flex h-full min-w-0 flex-1 items-center'
                      data-editor-canvas-titlebar
                      style={{ paddingLeft: WORK_SURFACE_GUTTER }}
                    >
                      <div className='flex h-full min-w-0 flex-1 items-center'>
                        <TopBarWorkspace
                          panelCloseVisible={workSpace.leftOpen}
                        />
                        <Tooltip label='Tokens'>
                          <button
                            type='button'
                            aria-pressed={workSpace.tokensOpen}
                            data-editor-chrome-enter='top'
                            className={cn(
                              LEFT_PANEL_TOGGLE_CLASS_NAME,
                              'group/tokens ml-1.5',
                            )}
                            onClick={workSpace.showTokens}
                          >
                            <SelectPoint3d
                              aria-hidden='true'
                              size={14}
                              strokeWidth={1.5}
                              className='text-[var(--page-tab-resource-icon)] transition-colors group-hover/tokens:text-foreground group-aria-pressed/tokens:text-foreground'
                            />
                          </button>
                        </Tooltip>
                        <Tooltip label='Components'>
                          <button
                            type='button'
                            aria-pressed={workSpace.componentsOpen}
                            data-editor-chrome-enter='top'
                            className={cn(
                              LEFT_PANEL_TOGGLE_CLASS_NAME,
                              'group/components ml-0.5',
                            )}
                            onClick={workSpace.showComponents}
                          >
                            <Component
                              aria-hidden='true'
                              size={14}
                              strokeWidth={1.5}
                              className='text-[var(--page-tab-resource-icon)] transition-colors group-hover/components:text-foreground group-aria-pressed/components:text-foreground'
                            />
                          </button>
                        </Tooltip>
                        <div
                          role='separator'
                          aria-orientation='vertical'
                          className={`pointer-events-none ml-3 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
                        />
                        {/* ml-1.5 + the strip's 12px paint gutter puts the
                          first tab 18px from the separator — the same as the
                          workspace name's chevron before it (its 6px padding
                          + the separator's ml-3). */}
                        <div
                          className='pointer-events-none ml-1.5 flex h-full min-w-0 grow items-center'
                          data-editor-chrome-enter='top'
                        >
                          <div className='pointer-events-auto h-full min-w-0 flex-1'>
                            <TopBarPages />
                          </div>
                        </div>
                        {/* Trailing controls take only their content width;
                          the page strip uses the remaining titlebar space. */}
                        <Collaborators />
                        <ImportJobNotice />
                        <LandingNotice />
                        {/* TODO(hosted): the sync status lived here; see useWorkspaceSyncStatus.ts. */}
                        <div
                          className='pointer-events-auto mx-3 flex h-full shrink-0 translate-y-px items-center justify-end gap-1.5'
                          data-editor-chrome-enter='top'
                        >
                          {splitActive ? null : (
                            <EditorModeSwitch
                              mode={editorMode}
                              onChange={changeMode}
                            />
                          )}
                          <TopBarResources />
                          <div className='flex shrink-0 items-center'>
                            <div
                              role='separator'
                              aria-orientation='vertical'
                              className={`editor-tab-overflow-separator mr-3 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
                            />
                            <TopBarShare />
                            {aiAvailable ? (
                              <Tooltip
                                description={
                                  workSpace.agentsOpen
                                    ? 'Hide Agents'
                                    : 'Show Agents'
                                }
                              >
                                <button
                                  ref={chatTrigger}
                                  type='button'
                                  aria-pressed={workSpace.agentsOpen}
                                  // Quiet like an inactive page tab: the
                                  // muted label and the tabs' icon ink, full
                                  // ink only on hover or while open.
                                  className={cn(
                                    TOP_BAR_TEXT_BUTTON_CLASS_NAME,
                                    'group/agents ml-1.5 gap-1.5 pl-1.5 font-[420] text-app-label-muted aria-pressed:bg-app-control aria-pressed:text-foreground',
                                  )}
                                  onClick={workSpace.toggleAgents}
                                >
                                  <Comment
                                    aria-hidden='true'
                                    size={14}
                                    strokeWidth={1.5}
                                    className='text-[var(--page-tab-resource-icon)] transition-colors group-hover/agents:text-foreground group-aria-pressed/agents:text-foreground'
                                  />
                                  Agents
                                </button>
                              </Tooltip>
                            ) : null}
                          </div>
                          <AccountMenu compact />
                        </div>
                      </div>
                    </div>
                  </AppShell.TopBar>
                  {/* The work row. The space and the canvas frame are flex
                      siblings, so opening the space narrows the canvas by
                      taking the width — the frame republishes its own rect. */}
                  <div className='relative flex min-h-0 min-w-0 flex-1'>
                    <Panel.Provider
                      {...workSpacePanel}
                      state={{
                        ...workSpacePanel.state,
                        collapsed: !workSpace.leftOpen,
                      }}
                    >
                      <AppShell.WorkSpace
                        aria-label={
                          workSpace.leftView === 'components'
                            ? 'Components'
                            : 'Tokens'
                        }
                        variant='flush'
                        reveal={tokensReveal}
                      >
                        {workSpace.leftView === 'components' ? (
                          <WorkSpaceComponentsForFile />
                        ) : (
                          <WorkSpaceTokens />
                        )}
                      </AppShell.WorkSpace>
                    </Panel.Provider>
                    <PageTabConnectedWorkSurfaceFrame
                      contentInset={canvasChrome}
                      leftInset={WORK_SURFACE_GUTTER}
                      surfaceRef={canvasViewportRef}
                      trailing={
                        <AgentsChatColumn
                          chatPanel={agentsChatPanel}
                          editorRef={chatComposer}
                          onOpenCodeMode={() => {
                            if (splitActive && !openLastCanvasPage())
                              throw new Error('Open a page to enter Code.');
                            changeMode('code');
                            codeMode?.focusCanvas();
                          }}
                          onOpenDesignMode={() => changeMode('design')}
                          reveal={agentsChatReveal}
                        />
                      }
                      trailingWidth={agentsChatReveal.width}
                    >
                      <div
                        className='pointer-events-none absolute inset-0'
                        style={canvasChromeBoundaryStyle}
                        aria-hidden={canvasChromeHidden || undefined}
                        inert={canvasChromeHidden}
                      >
                        {/* Holds the empty page's mark, which the renderer draws. */}
                        {showEmptyCanvasIntro ? <EmptyCanvasIntro /> : null}
                        {/* The column belongs to whichever canvas is on
                            screen: Main's, or the side canvas beside a browser
                            in Main, whose pane the chrome box then holds. */}
                        {isCodeMode || !mainIsBrowser || sideCanvasShown ? (
                          <div className='pointer-events-none absolute inset-0'>
                            <SidebarHomeView
                              mode={
                                isCodeMode ? 'code' : inSpace ? 'space' : 'page'
                              }
                            />
                          </div>
                        ) : null}
                        {/* A rail spanning the whole surface, ignoring the
                            pointer so the canvas under it stays live; the
                            cluster inside takes the pointer back over its own
                            box alone.

                            It spans the WHOLE surface deliberately, so the
                            toolbar's centre is the canvas's centre and stays
                            there. It used to stop where the inspector starts,
                            which re-centred the chrome every time that panel
                            opened — a control moving under the reader's hand
                            because something elsewhere appeared.

                            The two cannot both be had. The inspector FLOATS
                            over the surface rather than narrowing it, so a
                            centred toolbar that never moves is a centred
                            toolbar that can reach under the panel on a narrow
                            window; a toolbar guaranteed to clear the panel is
                            one that moves when the panel opens. This picks
                            still over clear, because the movement is felt on
                            every open and the overlap only at widths where the
                            two would meet.

                            If they do meet, the tall AI prompt stays below the
                            inspector while the compact tools row stays above
                            it. The inspector reserves a toolbar-height footer,
                            so both sets of controls remain reachable. */}
                        <div
                          className='pointer-events-none absolute inset-x-0 flex justify-center'
                          data-editor-chrome-enter='bottom'
                          style={{
                            bottom: `calc(${TOOLBAR_EDGE_GAP}px + var(--safe-bottom))`,
                          }}
                        >
                          {/*
                            The column takes no pointer events; each child claims them. As a single
                            `pointer-events-auto` box it would size to its widest child, so the gap
                            band and the flanks either side of the narrower toolbar became invisible
                            surface swallowing canvas clicks.

                            Prompt entry does NOT belong here. The editor already has two: the
                            toolbar's AI input and the left panel's AI surface, which is where
                            generation lives. A third floating box over the canvas duplicated both.
                          */}
                          <div
                            ref={toolsRef}
                            className='pointer-events-none flex flex-col items-center gap-2 [&>*]:pointer-events-auto'
                          >
                            {isCodeMode ? (
                              codeCanvasEditable && !inSpace ? (
                                <CodeCanvasToolbar
                                  key={activePageId ?? 'no-active-page'}
                                  onFocusChat={() => chatComposer.current?.focus('end')}
                                />
                              ) : null
                            ) : (
                              <PrimaryToolbar
                                key={`${activePageId ?? 'no-active-page'}:${toolbarResetVersion}`}
                                forceAiOpen={showEmptyCanvasIntro}
                                availableModels={availableModels}
                                agentAvailabilityDiagnostics={
                                  agentAvailabilityDiagnostics
                                }
                                modelCatalogStatus={modelCatalogStatus}
                                onReloadModels={reloadModels}
                                onSubmitAiPrompt={workSpace.startChat}
                              />
                            )}
                          </div>
                        </div>
                      </div>
                    </PageTabConnectedWorkSurfaceFrame>
                    <AgentsList reveal={agentsListReveal} />
                    <AgentsListToggle agentsTrigger={chatTrigger} />
                  </div>
                </div>
              </PageTabWorkSurfaceBridge>
            </Editor.Content>
          </AppShell.Main>

          <motion.div
            aria-hidden={canvasChromeHidden || undefined}
            inert={canvasChromeHidden}
            className='pointer-events-none absolute inset-y-0 left-0'
            style={{
              ...canvasChromeBoundaryStyle,
              // The work area ends where the Agents chat and list begin.
              right: canvasControlsRight,
              // Split, the column also starts and ends with the panes, so the
              // inspector and its controls keep their margins from them.
              top: canvasChrome.top,
              bottom: canvasChrome?.bottom ?? 0,
            }}
          >
            <Panel.Provider
              {...inspectorPanel}
              state={{
                ...inspectorPanel.state,
                topOffset: RIGHT_CONTROLS_TOP + controlsShift,
              }}
            >
              {/* The overlay spans the column; only the card takes the
                  pointer, so the canvas below a short inspector stays
                  clickable. The card and its resize edge share one box that
                  hugs the card, so the edge is exactly as tall as the panel. */}
              <AppShell.RightPanel.Overlay
                aria-label='Inspector'
                className='pointer-events-none'
              >
                <div
                  data-inspector-card
                  className='relative flex max-h-full min-h-0 flex-col'
                >
                  <AppShell.RightPanel.Surface height='content'>
                    <InspectorContent />
                  </AppShell.RightPanel.Surface>
                  <Panel.ResizeHandle />
                </div>
              </AppShell.RightPanel.Overlay>
            </Panel.Provider>

            <AppShell.RightPanel.Controls
              className='flex-col items-end gap-y-1.5'
              data-editor-chrome-enter='right'
            >
              <SplitPaneTile paneId={controlsPaneId} className='w-full' />
              {inspectorCollapsed ? (
                <EditorZoomControl key={activePageId} />
              ) : null}
            </AppShell.RightPanel.Controls>
          </motion.div>

          {/* Last, and in the shell rather than in the canvas layer: this is
                the only surface that says the canvas is dead and how to get it
                back, so nothing the shell draws may cover it. Sharing the
                frame's stacking context is what lets its foreground z-index
                outrank the empty-canvas mark (z-10) — from inside the canvas's
                own `z-0` layer no z-index could. */}
          <CanvasAutocomplete />
          {!editorSpace?.borrowedMainId ? (
            <RendererFatalOverlay onBack={returnToDashboard} />
          ) : null}
        </AppShell.Frame>
      </WorkSpaceContext>
    </AppShell.Provider>
  );
  return (
    <CodeCanvasReadyScope value={readyScope}>{editor}</CodeCanvasReadyScope>
  );
}
