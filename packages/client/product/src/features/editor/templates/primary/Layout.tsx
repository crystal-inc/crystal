import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { useEditorWorkSpacePanels } from '@/features/editor/core/hooks/useEditorWorkSpacePanels';
import { useEditorLinkNavigation } from '@/features/editor/core/hooks/useEditorLinkNavigation';
import { ProjectPreviewRecoveryBridge } from '@/features/editor/core/code-projects/ProjectPreviewRecoveryBridge';
import { DocumentPagesDialog } from './page-tabs/DocumentPagesDialog';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { useReducer, type CSSProperties } from 'react';
import {
  CodeModeProvider,
  useCodeModeFrameRef,
  useCodeModeOwner,
  useEditorMode,
} from '@/features/editor/core/code-mode/CodeModeContext';
import { usePipCutoutRef } from '@/features/editor/core/code-mode/usePipCutoutRef';
import { EditorModeSwitch } from './EditorModeSwitch';
import { useCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
import { Editor } from '@/features/editor/ui/editor';
import { TokensTitlebarActions } from '@/features/tokens/panel';
import { Panel } from '@/shared/panel';
import {
  AppShell,
  CONTROL_HEIGHT,
  RIGHT_PANEL_TOP,
  WORK_SURFACE_GUTTER,
  TRAFFIC_LIGHT_RESERVE,
  useAppShellRightOverlayPanelController,
} from '@/shared/app-shell';
import { SidebarHomeView } from './SidebarHomeView';
import { PrimaryToolbar } from './Toolbar';
import { InspectorContent } from './Inspector';
import {
  CanvasInspectorTrigger,
  CANVAS_INSPECTOR_ID,
  EditorZoomControl,
  useCanvasInspectorDisclosure,
} from './InspectorControls';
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
import { WorkSpaceTokens } from './WorkSpaceTokens';
import { useMainTokensEligibility } from '../../core/hooks/useMainTokensEligibility';
import { AgentChatPanel } from './AgentChatPanel';
import { useChatComposerShortcut } from './useChatComposerShortcut';
import { TaskHistory } from './TaskHistory';
import { IconButton } from '@repo/ui-kit/buttons/IconButton';
import { ChatAdd, Comment } from '@repo/ui-kit/icons';
import { useAgentPanelAvailable } from '@/features/product-access/useProductAccess';
import { TopBarPages } from './TopBarPages';
import { AccountMenu } from '@/features/auth/account-menu/AccountMenu';
import { TopBarPlay } from './TopBarPlay';
import { TopBarShare } from './TopBarShare';
import {
  TOP_BAR_ICON_BUTTON_CLASS_NAME,
  TOP_BAR_SEPARATOR_CLASS_NAME,
} from './topBarStyles';

import {
  WORK_SURFACE_TRAY_RADIUS,
  WORK_SURFACE_PANE_INSET,
} from '@/shared/app-shell/metrics';
import { useWorkSurfaceLayout } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { useCanvasChromeRightInset } from '@/features/editor/core/hooks/useCanvasChromeRightInset';
import { TopBarResources } from './TopBarResources';
import { TopBarSyncStatus } from './TopBarSyncStatus';
import { Collaborators } from '@/features/editor/core/workspace/collaboration/Collaborators';
import { TopBarWorkspace } from './TopBarWorkspace';
import { usePublishCanvasViewportRect } from './shell/usePublishCanvasViewportRect';
import { useWorkSpaceExitOnSpaceEntry } from './shell/useWorkSpaceExitOnSpaceEntry';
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
import {
  AGENT_SESSION_UNTITLED,
  type AgentModelCatalogStatus,
} from '@/features/ai-agent/domain/aiNotices';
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

const UNMEASURED_PANE_INSETS = {
  top: WORK_SURFACE_PANE_INSET,
  right: WORK_SURFACE_PANE_INSET,
  bottom: WORK_SURFACE_PANE_INSET,
  left: WORK_SURFACE_PANE_INSET,
};
const EMPTY_AGENT_DIAGNOSTICS = [] as const;

const CANVAS_INSPECTOR_PANEL_TOP = RIGHT_PANEL_TOP + CONTROL_HEIGHT + 8;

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
  return (
    <PrimaryNavProvider>
      <Editor.Provider>
        <CodeModeProvider>
          <PrimaryEditorBody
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
  back,
  forward,
  returnToDashboard,
  initialSessionId,
}: NavigationActions & { initialSessionId?: string }) {
  const { pages, activePageId } = usePages();
  const editorSpace = useEditorSpace();
  const codeMode = useCodeModeOwner();
  const canvasSession = useCanvasSession();
  const editorMode = useEditorMode();
  const isCodeMode = editorMode === 'code';
  const frameRef = useCodeModeFrameRef();
  const chromeCutoutRef = usePipCutoutRef();
  const agentService = useOptionalAgentSessionService();
  const inSpace = editorSpace?.panelSpace != null;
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
      collapsedKey: EDITOR_STORAGE_KEYS.inspectorCollapsed,
    }),
  });
  const canvasChromeRightInset = useCanvasChromeRightInset(
    WORK_SURFACE_PANE_INSET,
  );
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
  const canvasChrome = surfaceLayout?.chrome ?? UNMEASURED_PANE_INSETS;
  const mainCanvasShown =
    !editorSpace?.panelSpace &&
    !mainIsBrowser &&
    editorSpace?.layout.maximizedPaneId !== 'side';
  const sideCanvasShown = !!editorSpace?.side?.adapter.canvasSession;
  const canvasChromeHidden =
    isCodeMode ||
    (!mainCanvasShown && !sideCanvasShown && !surfaceLayout?.panelCanvas);
  const showChatInTitlebar = !isCodeMode && (inSpace || canvasChromeHidden);
  // The canvas controls sit over the right-hand canvas, so in a split the
  // tile switching or closing a half belongs to that canvas's half.
  const controlsPaneId =
    sideCanvasShown && (!mainCanvasShown || editorSpace?.mainSide === 'left')
      ? 'side'
      : 'main';
  const splitTileShown = !!useSplitPaneHalf(controlsPaneId);
  // Below the tile when there is one, so it never covers the zoom row.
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

  // The empty-page mark is Main's CANVAS, not shared chrome: it centres in
  // Main's own pane even where the chrome spans both canvases.
  const mainPane = surfaceLayout?.main ?? UNMEASURED_PANE_INSETS;
  const mainCanvasBox: CSSProperties = {
    top: mainPane.top - canvasChrome.top,
    left: mainPane.left - canvasChrome.left,
    right: mainPane.right - canvasChrome.right,
    bottom: mainPane.bottom - canvasChrome.bottom,
  };
  const inspectorContent = useInspectorContent();
  const inspectorDisclosure = useCanvasInspectorDisclosure({
    content: inspectorContent,
    panelCollapsed: inspectorPanel.state.collapsed,
    togglePanel: inspectorPanel.actions.toggle,
  });
  const workSpacePanels = useEditorWorkSpacePanels(editorMode, {
    openInitially: initialSessionId !== undefined,
    codeInitiallyOpen: agentService !== null,
  });
  const workSpacePanel = workSpacePanels.active;
  const mainTokens = useMainTokensEligibility();
  const {
    entering: workSpaceEntering,
    tokensAvailable,
    panel: workSpacePanelRef,
    chatTrigger,
    tokensTrigger,
  } = useWorkSpaceExitOnSpaceEntry(
    editorSpace?.panelSpace ? editorSpace.anchor : null,
    !isCodeMode && !workSpacePanel.state.collapsed,
    workSpacePanel.actions.toggle,
    mainTokens.availableInSpace,
  );
  const workSpace = useWorkSpaceValue({
    open: !workSpacePanel.state.collapsed,
    toggle: workSpacePanel.actions.toggle,
    documentId: doc.id,
    tokensAvailable,
    ...(initialSessionId ? { initialSessionId } : {}),
  });
  const aiAvailable = useAgentPanelAvailable();
  // The work space is the one panel that takes its width OUT of the canvas
  // frame, so the frame's own measurement no longer says where the shell put
  // the canvas. Handing its share over is what lets the frame publish both
  // answers — see `usePublishCanvasViewportRect`.
  const canvasViewportRef = usePublishCanvasViewportRect(
    workSpace.open ? workSpacePanel.state.size : 0,
  );
  const chatComposer = useChatComposerShortcut(
    workSpace,
    workSpacePanel.actions.toggle,
  );
  const chatView = workSpace.view.kind === 'tokens' ? null : workSpace.view;
  const titlebarChatVisible =
    showChatInTitlebar && aiAvailable && !(workSpace.open && chatView);
  const chatTitle =
    chatView?.kind === 'chat'
      ? (workSpace.sessions.find((session) => session.id === chatView.sessionId)
          ?.title ?? AGENT_SESSION_UNTITLED)
      : AGENT_SESSION_UNTITLED;
  const [toolbarResetVersion, resetToolbarTransientState] = useReducer(
    (version: number) => version + 1,
    0,
  );
  usePublishEditorTransientStateResetPort({
    resetWorkspace: workSpace.reset,
    resetPanel: workSpacePanels.reset,
    resetToolbarTransientState,
  });
  const { reveal: revealCanvasTokens } = useCanvasTokensActions();
  const activePage = pages.find((page) => page.id === activePageId);
  const showEmptyCanvasIntro =
    !editorSpace?.panelSpace &&
    !mainIsBrowser &&
    mainTokens.eligible &&
    activePage?.emptyCanvasIntroPending === true &&
    rootIds.length === 0;
  const navigateLink = useEditorLinkNavigation();
  const closeWorkSpaceLabel = chatView ? 'Close AI chat' : 'Close Tokens';
  const changeMode = (mode: 'design' | 'code') => {
    if (!codeMode || codeMode.getMode() === mode) return;
    workSpacePanel.actions.endResize?.();
    if (mode === 'code') {
      workSpace.showChat({ reveal: false });
      // A preview cannot retain a text-edit or selection gesture from Design.
      canvasSession.binding.state.editing.getState().exitEditing();
      canvasSession.binding.state.selection
        .getState()
        .cancelSelectionInteraction();
      codeMode.setMode('code');
    } else {
      codeMode.setMode('design');
    }
  };

  return (
    <AppShell.Provider
      state={{
        leftCollapsed: !workSpace.open,
        rightCollapsed: inspectorDisclosure.collapsed,
      }}
      actions={{
        toggleLeft: workSpacePanel.actions.toggle,
        toggleRight: inspectorDisclosure.toggleInspector,
        back,
        forward,
      }}
      meta={{}}
    >
      <WorkSpaceContext value={workSpace}>
        <ProjectPreviewRecoveryBridge key={doc.id} />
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
            canvasControls={<EditorZoomControl />}
            main={
              <>
                <Editor.Canvas>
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
                    {workSpace.open ? (
                      <div
                        className='pointer-events-auto h-full min-w-0 shrink-0 overflow-hidden'
                        data-editor-work-space-titlebar
                        style={{ width: workSpacePanel.state.size }}
                      >
                        <div
                          className={`flex h-full min-w-0 items-center gap-1.5 ${
                            chatView
                              ? 'app-shell-panel-content-reveal'
                              : 'app-shell-panel-content-enter'
                          }`}
                          style={{
                            width: workSpacePanel.state.size,
                            paddingLeft: TRAFFIC_LIGHT_RESERVE,
                            paddingRight: WORK_SURFACE_GUTTER,
                          }}
                        >
                          {chatView ? (
                            <>
                              <h2 className='translate-y-px min-w-0 flex-1 truncate text-title font-normal text-foreground'>
                                {chatTitle}
                              </h2>
                              {showChatInTitlebar ? (
                                <IconButton
                                  icon={ChatAdd}
                                  title='New chat'
                                  disabled={!workSpace.canCreateChat}
                                  onClick={() => workSpace.newChat()}
                                  size={16}
                                />
                              ) : null}
                              {inSpace || canvasChromeHidden ? (
                                <TaskHistory />
                              ) : null}
                            </>
                          ) : (
                            /* The work-space titlebar names whichever surface
                               the space holds. Tokens has no task to rename, so
                               it is the name alone — same element, same
                               typography and same slot as the chat's title, so
                               the two surfaces read as siblings. */
                            <>
                              <h2 className='truncate text-title font-medium text-foreground'>
                                Tokens
                              </h2>
                              <div className='flex-1' />
                              {/* Pinning the Tokens to the canvas closes this
                               *  panel and records the ask — the only thing
                               *  that puts the module on the canvas. */}
                              {mainTokens.eligible ? (
                                <TokensTitlebarActions
                                  onPinToCanvas={() => {
                                    revealCanvasTokens();
                                    workSpacePanel.actions.toggle();
                                  }}
                                />
                              ) : null}
                            </>
                          )}
                          <AppShell.PanelToggle
                            side='left'
                            surface='raised'
                            expandedLabel={closeWorkSpaceLabel}
                          />
                        </div>
                      </div>
                    ) : null}
                    <div
                      className='pointer-events-none flex h-full min-w-0 flex-1 items-center'
                      data-editor-canvas-titlebar
                      style={{ paddingLeft: WORK_SURFACE_GUTTER }}
                    >
                      <div className='flex h-full min-w-0 flex-1 items-center'>
                        <TopBarWorkspace panelCloseVisible={workSpace.open} />
                        <div
                          aria-hidden={!titlebarChatVisible || undefined}
                          inert={!titlebarChatVisible}
                          className={`pointer-events-none flex h-full shrink-0 items-center overflow-hidden transition-[width,opacity] duration-[80ms] ease-out motion-reduce:transition-none ${titlebarChatVisible ? 'w-[34px] opacity-100' : 'w-0 opacity-0'}`}
                        >
                          <button
                            ref={chatTrigger}
                            type='button'
                            aria-label='Open AI chat'
                            title='Open AI chat'
                            className={`pointer-events-auto ml-1 ${TOP_BAR_ICON_BUTTON_CLASS_NAME}`}
                            onClick={() => workSpace.showChat()}
                          >
                            <Comment aria-hidden='true' size={16} />
                          </button>
                        </div>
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
                        <TopBarSyncStatus />
                        <div
                          className='pointer-events-auto mx-3 flex h-full shrink-0 translate-y-px items-center justify-end gap-1.5'
                          data-editor-chrome-enter='top'
                        >
                          <EditorModeSwitch
                            mode={editorMode}
                            onChange={changeMode}
                          />
                          {isCodeMode && !workSpace.open && agentService ? (
                            <button
                              type='button'
                              onClick={() => workSpace.showChat()}
                              className='h-7 rounded-md px-2.5 text-label text-app-label-muted hover:bg-app-control hover:text-foreground'
                            >
                              Open chat
                            </button>
                          ) : null}
                          <TopBarResources />
                          <div className='flex shrink-0 items-center'>
                            <div
                              role='separator'
                              aria-orientation='vertical'
                              className={`editor-tab-overflow-separator mr-3 ${TOP_BAR_SEPARATOR_CLASS_NAME}`}
                            />
                            <TopBarShare />
                            <TopBarPlay />
                          </div>
                          <AccountMenu compact />
                        </div>
                      </div>
                    </div>
                  </AppShell.TopBar>
                  {/* The work row. The space and the canvas frame are flex
                      siblings, so opening the space narrows the canvas by
                      taking the width — the frame republishes its own rect. */}
                  <div className='flex min-h-0 min-w-0 flex-1'>
                    <Panel.Provider
                      {...workSpacePanel}
                      state={{
                        ...workSpacePanel.state,
                        collapsed: !workSpace.open,
                      }}
                    >
                      <AppShell.WorkSpace
                        aria-label={chatView ? 'AI chat' : 'Tokens'}
                        variant='flush'
                        revealFromLeft={chatView !== null}
                      >
                        {/* Switching between the chat and the Tokens fades the
                            new view in; changing session within the chat does
                            not, so this is keyed by the view, not the session. */}
                        <div
                          key={chatView ? 'chat' : 'tokens'}
                          ref={workSpacePanelRef}
                          data-workspace-panel={chatView ? 'chat' : 'tokens'}
                          className='flex min-h-0 min-w-0 flex-1 flex-col transition-opacity duration-[120ms] ease-[var(--motion-ease-out)] starting:opacity-0'
                        >
                          {chatView ? (
                            <AgentChatPanel
                              key={
                                chatView.kind === 'chat'
                                  ? chatView.sessionId
                                  : `new-chat:${chatView.error ?? ''}`
                              }
                              editorRef={chatComposer}
                              documentId={workSpace.documentId}
                              sessionId={
                                chatView.kind === 'chat'
                                  ? chatView.sessionId
                                  : null
                              }
                              draftModelId={
                                chatView.kind === 'new-chat'
                                  ? chatView.modelId
                                  : null
                              }
                              {...(chatView.kind === 'new-chat' &&
                              chatView.draft !== undefined
                                ? { initialDraft: chatView.draft }
                                : {})}
                              {...(chatView.kind === 'new-chat' &&
                              chatView.error !== undefined
                                ? { initialError: chatView.error }
                                : {})}
                              onOpenSession={workSpace.openSession}
                              onNewChat={workSpace.newChat}
                              onOpenCodeMode={() => changeMode('code')}
                              onOpenDesignMode={() => changeMode('design')}
                            />
                          ) : (
                            <WorkSpaceTokens
                              keepContentForExit={workSpaceEntering}
                            />
                          )}
                        </div>
                      </AppShell.WorkSpace>
                    </Panel.Provider>
                    <PageTabConnectedWorkSurfaceFrame
                      contentInset={canvasChrome}
                      leftInset={WORK_SURFACE_GUTTER}
                      surfaceRef={canvasViewportRef}
                    >
                      <div
                        className='pointer-events-none absolute inset-0'
                        style={canvasChromeBoundaryStyle}
                        aria-hidden={canvasChromeHidden || undefined}
                        inert={canvasChromeHidden}
                      >
                        {showEmptyCanvasIntro ? (
                          <div
                            className='pointer-events-none absolute'
                            style={mainCanvasBox}
                          >
                            <EmptyCanvasIntro />
                          </div>
                        ) : null}
                        {/* The column belongs to whichever canvas is on
                            screen: Main's, or the side canvas beside a browser
                            in Main, whose pane the chrome box then holds. */}
                        {!mainIsBrowser || sideCanvasShown ? (
                          <div className='pointer-events-none absolute inset-0'>
                            <SidebarHomeView
                              mode={inSpace ? 'space' : 'page'}
                              tokensTrigger={tokensTrigger}
                              tokensAvailable={tokensAvailable}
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
                          </div>
                        </div>
                      </div>
                    </PageTabConnectedWorkSurfaceFrame>
                  </div>
                </div>
              </PageTabWorkSurfaceBridge>
            </Editor.Content>
          </AppShell.Main>

          <div
            aria-hidden={canvasChromeHidden || undefined}
            inert={canvasChromeHidden}
            className='pointer-events-none absolute inset-y-0 left-0'
            data-editor-chrome-enter='right'
            style={{
              ...canvasChromeBoundaryStyle,
              right: canvasChromeRightInset,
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
                topOffset:
                  (inspectorDisclosure.showCanvasTrigger
                    ? CANVAS_INSPECTOR_PANEL_TOP
                    : inspectorPanel.state.topOffset) + controlsShift,
              }}
            >
              <AppShell.RightPanel.Overlay
                id={CANVAS_INSPECTOR_ID}
                aria-label='Inspector'
                className='pointer-events-auto'
              >
                <AppShell.RightPanel.Surface height='content'>
                  <InspectorContent />
                </AppShell.RightPanel.Surface>
                <Panel.ResizeHandle />
              </AppShell.RightPanel.Overlay>
            </Panel.Provider>

            <AppShell.RightPanel.Controls className='flex-col items-stretch gap-y-1.5'>
              <SplitPaneTile paneId={controlsPaneId} className='w-full' />
              <div className='flex items-center gap-1.5'>
                {!isCodeMode ? <EditorZoomControl /> : null}
                <AppShell.PanelToggle
                  side='right'
                  surface='raised'
                  collapsedLabel='Show inspector'
                  expandedLabel='Hide inspector'
                />
              </div>
              {inspectorDisclosure.showCanvasTrigger ? (
                <CanvasInspectorTrigger
                  expanded={!inspectorDisclosure.collapsed}
                  onToggle={inspectorDisclosure.toggleCanvas}
                />
              ) : null}
            </AppShell.RightPanel.Controls>
          </div>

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
}
