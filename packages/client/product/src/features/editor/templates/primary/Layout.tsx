import { useEditorLinkNavigation } from '@/features/editor/core/hooks/useEditorLinkNavigation';
import { DocumentPagesDialog } from './page-tabs/DocumentPagesDialog';
import { useWorkspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import { useReducer } from 'react';
import { motion, useTransform } from 'framer-motion';
import { Editor } from '@/features/editor/ui/editor';
import { usePanelController, usePanelRevealMotion } from '@/shared/panel';
import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  WORK_SURFACE_GUTTER,
  useAppShellRightOverlayPanelController,
  useAppShellWorkSpaceController,
} from '@/shared/app-shell';
import { SidebarHomeView } from './SidebarHomeView';
import { PrimaryToolbar } from './Toolbar';
import { CanvasColumn } from './CanvasColumn';
import { HiddenWhilePlaying } from './HiddenWhilePlaying';
import { PageHeader } from './PageHeader';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import {
  WorkspaceDocProvider,
  useOptionalWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import {
  useDisableBrowserZoom,
  useInspectorContent,
  usePages,
  useSceneHasRootNodes,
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
import { useChatComposerShortcut } from './useChatComposerShortcut';
import {
  AGENTS_CHAT_DEFAULT_WIDTH,
  AGENTS_CHAT_MAX_WIDTH,
  AGENTS_CHAT_MIN_WIDTH,
  AgentsChatColumn,
} from './AgentsSidePanel';
import { FilePanelColumn } from './FilePanelColumn';
import { TopBarFilePanels } from './TopBarFilePanels';
import { cn } from '@repo/ui-kit/utils/cn';
import { TopBarChats } from './TopBarChats';
import { TopBarPages } from './TopBarPages';
import { TopBarShare } from './TopBarShare';
import { TITLEBAR_SEPARATOR_CLASS_NAME } from '@/shared/app-shell/titlebarStyles';

import { useBrowserTabs } from '@/features/editor/core/hooks/useBrowserTabs';
import {
  usePageHeader,
  useProjectsSidebar,
} from '@/features/editor/core/hooks/useEditorChrome';
import { BrowserPane } from '@/features/editor/ui/editor/components/browser/BrowserPane';
import { useWorkSurfaceLayout } from '@/features/editor/core/workspace/useWorkSurfacePanes';
import { TopBarResources } from './TopBarResources';
import { ImportJobNotice } from '@/features/import-jobs/ui/ImportJobNotice';
import { LandingNotice } from '@/features/editor/ui/editor/components/LandingNotice';
import { Collaborators } from '@/features/editor/core/workspace/collaboration/Collaborators';
import { NewChatRow } from './projects-sidebar/NewChatRow';
import { OpenFileChats } from './projects-sidebar/OpenFileChats';
import { ProjectsSidebar } from './projects-sidebar/ProjectsSidebar';
import { useProjectsSidebarPanel } from './projects-sidebar/useProjectsSidebarPanel';
import { useTitlebarStart } from './projects-sidebar/useTitlebarStart';
import { TitlebarDivider } from './shell/TitlebarDivider';
import { usePublishCanvasViewportRect } from './shell/usePublishCanvasViewportRect';
import {
  editorChromeEntranceProps,
  useEditorChromeEntrance,
} from './shell/useEditorChromeEntrance';
import {
  useWorkspaceChromeCapture,
  useWorkspaceSwitchChrome,
} from './shell/WorkspaceSwitchChrome';
import { PrototypeModeChip } from '@/features/editor/ui/editor/canvas/PrototypeModeChip';
import { ManyConnectionsNote } from '@/features/editor/ui/prototype/ManyConnectionsNote';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { RendererFatalOverlay } from '@/features/editor/ui/editor/components/RendererFatalOverlay';
import { EditorLoadingSurface } from './EditorLoadingSurface';
import { MainCanvasLoadingPlaceholder } from './MainCanvasLoadingPlaceholder';
import { useCanvasLoadingPlaceholderLifted } from '@/features/editor/core/hooks/useRendererStatus';
import { EditorFailureScreen } from '@/features/editor/ui/status/EditorFailureScreen';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';

interface PrimaryLayoutProps {
  workspaceId: string;
  conversationId?: string;
}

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
  const { navigate } = useCatalogNavigation();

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
        mounts its owner when its acquisition is ready (on a cold deep link
        that is after the editor is already on screen) and neither withholds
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

/** Inner component: only mounts after the doc is ready. */
function PrimaryEditor({
  conversationId,
  returnToDashboard,
}: {
  conversationId?: string;
  returnToDashboard(): void;
}) {
  const { key: documentKey } = useWorkspaceViewIdentity();
  return (
    <PrimaryNavProvider key={documentKey}>
      <Editor.Provider>
        <PrimaryEditorBody
          documentKey={documentKey}
          returnToDashboard={returnToDashboard}
          initialSessionId={conversationId}
        />
      </Editor.Provider>
    </PrimaryNavProvider>
  );
}

/** The editor shell + canvas + chrome. */
function PrimaryEditorBody({
  documentKey,
  returnToDashboard,
  initialSessionId,
}: {
  documentKey: string;
  returnToDashboard(): void;
  initialSessionId?: string;
}) {
  const { pages, activePageId } = usePages();
  const doc = useWorkspaceDoc();
  const hasRootNodes = useSceneHasRootNodes();
  const inspectorPanel = useAppShellRightOverlayPanelController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.inspectorWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.inspectorCollapsed,
    }),
  });
  // The chrome enters once, as the opening file becomes the editor; the canvas
  // pane stays exactly where the loading surface had it.
  const switchingWorkspace = useWorkspaceSwitchChrome() !== null;
  const chromeEntrance = useEditorChromeEntrance(switchingWorkspace);
  const { titlebarRef, toolsRef } = useWorkspaceChromeCapture(
    useProjectsSidebar().open,
  );

  // Everything floating over the canvas lays itself out in its box (what the
  // page header leaves of the frame): the one box both the frame's content and
  // the right-hand overlay column below read.
  const { paneInsets } = usePageHeader();
  const canvasChrome = useWorkSurfaceLayout(paneInsets)?.chrome ?? paneInsets;

  const browsing = useBrowserTabs().active !== null;
  const inspecting = useInspectorContent() !== 'default';
  const workSpacePanel = useAppShellWorkSpaceController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
      collapsedKey: `${EDITOR_STORAGE_KEYS.tokensPanelCollapsed}:${documentKey}`,
    }),
  });
  // The chat, docked left of the canvas: its width is the reader's, whether
  // it is open is the work space's.
  const agentsChatPanel = usePanelController({
    side: 'left',
    defaultSize: AGENTS_CHAT_DEFAULT_WIDTH,
    minSize: AGENTS_CHAT_MIN_WIDTH,
    maxSize: AGENTS_CHAT_MAX_WIDTH,
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.agentsPanelWidth,
    }),
  });
  const workSpace = useWorkSpaceValue({
    open: !workSpacePanel.state.collapsed,
    toggle: workSpacePanel.actions.toggle,
    documentId: doc.id,
    ...(initialSessionId ? { initialSessionId } : {}),
  });
  // The chat and the file's Tokens or Components are columns inside the canvas
  // frame, either side of the canvases, whose work area gives them their width.
  const agentsChatReveal = usePanelRevealMotion(
    workSpace.chatOpen,
    agentsChatPanel.state.size,
  );
  const filePanelReveal = usePanelRevealMotion(
    workSpace.filePanelOpen,
    workSpacePanel.state.size,
  );
  const projectsSidebar = useProjectsSidebarPanel();
  const leadingWidth = useTransform(
    () => projectsSidebar.reveal.width.get() + agentsChatReveal.width.get(),
  );
  const canvasRight = useTransform(
    () =>
      WORK_SURFACE_GUTTER + canvasChrome.right + filePanelReveal.width.get(),
  );
  const titlebarStart = useTitlebarStart(projectsSidebar.reveal.width);
  const chatTitlebarWidth = useTransform(
    () =>
      `max(0px, calc(${WORK_SURFACE_GUTTER + agentsChatReveal.width.get()}px - ${titlebarStart.get()}))`,
  );
  // Past the line between the chats' tabs and the pages', as far as the chats
  // start past theirs. A closed chat leaves the line after the window's controls.
  const pagesStart = useTransform(
    agentsChatReveal.progress,
    (progress) => progress * 6.5,
  );
  // The sidebar and the chat take their width OUT of the canvas's work area,
  // so its own measurement no longer says where the shell put the canvas.
  // Handing their share over is what lets the frame publish both answers; see
  // `usePublishCanvasViewportRect`.
  const canvasViewportRef = usePublishCanvasViewportRect(leadingWidth);
  const chatComposer = useChatComposerShortcut(workSpace);
  const [toolbarResetVersion, resetToolbarTransientState] = useReducer(
    (version: number) => version + 1,
    0,
  );
  usePublishEditorTransientStateResetPort({
    resetWorkspace: workSpace.reset,
    resetPanel: () => {
      workSpacePanel.actions.reset();
    },
    resetToolbarTransientState,
  });
  const activePage = pages.find((page) => page.id === activePageId);
  const showEmptyCanvasIntro =
    activePage?.emptyCanvasIntroPending === true && !hasRootNodes;
  // The mark shows once the document has painted, never under the loading bar.
  const canvasLoaded = useCanvasLoadingPlaceholderLifted();
  const navigateLink = useEditorLinkNavigation();

  return (
    <WorkSpaceContext value={workSpace}>
      <PendingPromptBridge />
      <DocumentPagesDialog />
      <AppShell.Frame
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
              <Editor.Canvas />
              <MainCanvasLoadingPlaceholder
                workspaceId={doc.id}
                reference={getWorkspaceDocumentRef(doc)}
              />
            </>
          }
        />

        <AppShell.Main
          className='pointer-events-none'
          style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
        >
          <Editor.Content>
            <div className='relative flex min-h-0 min-w-0 flex-1'>
              <ProjectsSidebar
                workspaceId={doc.id}
                sidebar={projectsSidebar}
                onHome={returnToDashboard}
                actions={<NewChatRow />}
              >
                <OpenFileChats />
              </ProjectsSidebar>
              <TitlebarDivider sidebar={projectsSidebar.reveal} />
              <div className='flex min-w-0 flex-1 flex-col'>
                <AppShell.TopBar
                  contentRef={titlebarRef}
                  aria-label='Editor titlebar'
                >
                  <motion.div
                    className='pointer-events-none flex h-full min-w-0 flex-1 items-center'
                    data-editor-canvas-titlebar
                    style={{ paddingLeft: titlebarStart }}
                  >
                    <div className='flex h-full min-w-0 flex-1 items-center'>
                      {/* As far as the chat's column reaches, so the chats'
                            tabs stand over the chat and the pages' over the
                            canvas. */}
                      <motion.div
                        className='flex h-full min-w-max shrink items-center'
                        style={{ flexBasis: chatTitlebarWidth }}
                      >
                        <TopBarChats reveal={agentsChatReveal} />
                      </motion.div>
                      <motion.div
                        className='pointer-events-none relative flex h-full min-w-[120px] flex-1 items-center'
                        data-editor-chrome-enter='top'
                        data-titlebar-pages
                        style={{ paddingLeft: pagesStart }}
                      >
                        {/* Continues the line between the chat and the canvas. */}
                        <motion.div
                          aria-hidden='true'
                          className='absolute inset-y-0 -left-px flex items-center'
                          style={{ opacity: agentsChatReveal.progress }}
                        >
                          <span className={TITLEBAR_SEPARATOR_CLASS_NAME} />
                        </motion.div>
                        <div className='pointer-events-auto h-full min-w-0 flex-1'>
                          <TopBarPages />
                        </div>
                      </motion.div>
                      {/* Trailing controls take only their content width;
                          the page strip uses the remaining titlebar space. */}
                      <Collaborators />
                      <ImportJobNotice />
                      <LandingNotice />
                      <div
                        className='pointer-events-auto mx-3 flex h-full shrink-0 items-center justify-end gap-1.5'
                        data-editor-chrome-enter='top'
                      >
                        <TopBarResources />
                        <div className='flex shrink-0 items-center'>
                          <div
                            role='separator'
                            aria-orientation='vertical'
                            className={`editor-tab-overflow-separator mr-3 ${TITLEBAR_SEPARATOR_CLASS_NAME}`}
                          />
                          <TopBarShare />
                          <TopBarFilePanels />
                        </div>
                      </div>
                    </div>
                  </motion.div>
                </AppShell.TopBar>
                <div className='relative flex min-h-0 min-w-0 flex-1'>
                  <AppShell.WorkSurfaceFrame
                    contentInset={canvasChrome}
                    header={<PageHeader />}
                    leftInset={WORK_SURFACE_GUTTER}
                    surfaceRef={canvasViewportRef}
                    leading={
                      <AgentsChatColumn
                        chatPanel={agentsChatPanel}
                        editorRef={chatComposer}
                        reveal={agentsChatReveal}
                      />
                    }
                    leadingWidth={agentsChatReveal.width}
                    trailing={
                      <FilePanelColumn
                        panel={workSpacePanel}
                        reveal={filePanelReveal}
                      />
                    }
                    trailingWidth={filePanelReveal.width}
                  >
                    {/* Everything in it acts on the canvas, so a browser tab
                          covering the canvas puts it out of reach too. */}
                    <div
                      className={cn(
                        'pointer-events-none absolute inset-0',
                        browsing && 'invisible',
                      )}
                      inert={browsing}
                    >
                      {/* The empty page's mark, laid over the canvas. */}
                      {showEmptyCanvasIntro && canvasLoaded ? (
                        <EmptyCanvasIntro />
                      ) : null}
                      <HiddenWhilePlaying>
                        <div className='pointer-events-none absolute inset-0'>
                          <SidebarHomeView />
                        </div>
                      </HiddenWhilePlaying>
                      {/* A rail over the whole surface, so the toolbar keeps the
                            canvas's centre whichever panel opens beside it. The
                            rail ignores the pointer, and the cluster takes it
                            back over its own box alone. */}
                      <div
                        className='pointer-events-none absolute inset-x-0 flex justify-center'
                        data-editor-chrome-enter='bottom'
                        style={{
                          bottom: `calc(${TOOLBAR_EDGE_GAP}px + var(--safe-bottom))`,
                        }}
                      >
                        <div
                          ref={toolsRef}
                          className='pointer-events-none flex flex-col items-center gap-2 [&>*]:pointer-events-auto'
                        >
                          <ManyConnectionsNote />
                          <PrototypeModeChip />
                          <PrimaryToolbar
                            key={`${activePageId ?? 'no-active-page'}:${toolbarResetVersion}`}
                          />
                        </div>
                      </div>
                    </div>
                    <BrowserPane />
                  </AppShell.WorkSurfaceFrame>
                </div>
              </div>
            </div>
          </Editor.Content>
        </AppShell.Main>

        <motion.div
          className={cn(
            'pointer-events-none absolute inset-y-0 left-0',
            browsing && 'invisible',
          )}
          inert={browsing}
          style={{
            // The canvas ends where the file's panel begins.
            right: canvasRight,
            // The column also starts and ends with the canvas, so its
            // cards keep their margins from it.
            top: APP_SHELL_BAR_HEIGHT + canvasChrome.top,
            bottom: WORK_SURFACE_GUTTER + canvasChrome.bottom,
          }}
        >
          <HiddenWhilePlaying>
            <CanvasColumn panel={inspectorPanel} inspecting={inspecting} />
          </HiddenWhilePlaying>
        </motion.div>

        {/* Last, and in the shell rather than in the canvas layer: this is
                the only surface that says the canvas is dead and how to get it
                back, so nothing the shell draws may cover it. Sharing the
                frame's stacking context is what lets its foreground z-index
                outrank the empty-canvas mark (z-10); from inside the canvas's
                own `z-0` layer no z-index could. */}
        <RendererFatalOverlay onBack={returnToDashboard} />
      </AppShell.Frame>
    </WorkSpaceContext>
  );
}
