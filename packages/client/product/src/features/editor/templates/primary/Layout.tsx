import { useReducer, type CSSProperties } from 'react';
import { ArrowRight } from '@repo/ui-kit/icons';
import { ToolIconButton } from '@repo/ui-kit/buttons/ToolIconButton';
import { Editor } from '@/features/editor/ui/editor';
import { Panel } from '@/shared/panel';
import {
  AppShell,
  CONTROL_HEIGHT,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_TOP,
  WORK_SURFACE_GUTTER,
  TRAFFIC_LIGHT_RESERVE,
  useAppShellRightOverlayPanelController,
  useAppShellWorkSpaceController,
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
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  DesignRunWorkspaceProvider,
  useDesignRunWorkspacePanel,
  type DesignRunWorkspacePanelV2,
} from '@/features/design-agent/DesignRunWorkspaceProvider';
import { createDesignRunCanvasGeneration } from '@/features/design-agent/canvas-work/designRunCanvasGeneration';
import { CanvasAutocomplete } from '@/features/canvas-autocomplete/CanvasAutocomplete';
import { DesignRunCanvasReview } from '@/features/design-agent/ui/DesignRunCanvasReview';
import { getCurrentDesignRunPanel } from '@/features/design-agent/currentDesignRunPanel';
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
import { useNavigation } from '@/navigation/RouterProvider';
import {
  RequireWorkspaceCatalog,
  WorkspaceVisitRecorder,
} from '@/features/workspace-catalog';
import {
  RequireWorkspacePreviewRuntime,
  WorkspacePreviewLifecycle,
} from '@/features/workspace-preview';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import { createAiFlowDemoCanvasSession } from '@/features/editor/ai-chat/aiFlowDemoCanvas';
import { AiFlowDemoPresenceProvider } from '@/features/editor/ai-chat/AiFlowDemoPresenceContext';
import { useAiFlowDemo } from '@/features/editor/ai-chat/useAiFlowDemo';
import {
  canvasGenerationDependencies,
  useCanvasWorkExecutor,
} from '@/features/canvas-work';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { WorkSpaceContext, useWorkSpaceValue } from './WorkSpaceContext';
import { WorkSpaceTokens } from './WorkSpaceTokens';
import { TopBarModeSwitch } from './TopBarModeSwitch';
import { TopBarPages } from './TopBarPages';
import { TopBarProfile } from '@/shared/components/TopBarProfile';
import { TopBarPlay } from './TopBarPlay';
import { TopBarResources } from './TopBarResources';
import { TopBarWorkspace } from './TopBarWorkspace';
import { TitlebarSurface } from './TitlebarSurface';
import { usePublishCanvasViewportRect } from './shell/usePublishCanvasViewportRect';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import {
  PageTabConnectedWorkSurfaceFrame,
  PageTabWorkSurfaceBridge,
} from './page-tabs/PageTabWorkSurfaceBridge';
import { EmptyCanvasIntro } from '@/features/editor/ui/empty-canvas/EmptyCanvasIntro';
import { ReactProfilerBoundary } from '@/features/editor/devtools/ReactProfilerBoundary';
import { RendererFatalOverlay } from '@/features/editor/ui/editor/components/RendererFatalOverlay';
import { EditorLoadingSkeleton } from './EditorLoadingSkeleton';
import { useAvailableAgentModels } from '@/features/ai-agent/queries/useAvailableAgentModels';
import { usePublishEditorTransientStateResetPort } from '@/features/editor/lifecycle/editorTransientStateResetPort';
import {
  useEditorConversationPersistence,
  WorkspaceConversationBoundary,
  type WorkspaceConversationSeed,
} from '@/features/conversations';

interface PrimaryLayoutProps {
  workspaceId: string;
  conversationId?: string;
}

interface NavigationActions {
  back(): void;
  forward(): void;
}

/* Transparent, because `TitlebarSurface` paints the bar instead — it is the
   only thing that knows where to stop for the active tab. `bg-app-shell` rides
   on the bar as a class, so the flat colour has to be cleared here or the
   shell's grey sits in the opening. */
const EDITOR_CHROME_SURFACE_STYLE = {
  backgroundColor: 'transparent',
} satisfies CSSProperties;

const EMPTY_AGENT_MODELS = [] as const;
const EMPTY_AGENT_DIAGNOSTICS = [] as const;

interface EditorWorkSurfaceStyle extends CSSProperties {
  '--app-shell-bg': string;
}

interface AppShellPanelEnterStyle extends CSSProperties {
  '--app-shell-panel-entry-width': string;
}

const EDITOR_WORK_SURFACE_STYLE: EditorWorkSurfaceStyle = {
  '--app-shell-bg': 'var(--app-surface-bg)',
};

const CANVAS_INSPECTOR_PANEL_TOP = RIGHT_PANEL_TOP + CONTROL_HEIGHT + 8;

/** The panel is bound for the document's lifetime; losing it mid-run is a bug, not a state. */
function requirePanel(
  panel: DesignRunWorkspacePanelV2 | null,
): DesignRunWorkspacePanelV2 {
  if (panel === null) throw new Error('DESIGN_RUN_PANEL_UNBOUND');
  return panel;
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
  const boot = useBootstrapWorkspace(
    workspaceId,
    realtimeDocument ?? undefined,
  );
  const { navigate, back, forward } = useNavigation();

  if (boot.state === 'error') {
    return (
      <div className='min-h-screen bg-bg flex flex-col items-center justify-center gap-4'>
        <p className='text-foreground-muted text-title'>
          Workspace failed to load
        </p>
        <p className='text-foreground-muted text-section-label'>{boot.error}</p>
        <button
          type='button'
          onClick={() => navigate({ screen: 'dashboard' })}
          className='px-4 py-2 rounded-lg bg-primary text-primary-foreground text-title font-medium hover:bg-primary/90 transition-colors cursor-pointer'
        >
          Back to workspaces
        </button>
      </div>
    );
  }

  if (boot.state === 'loading') {
    return <EditorLoadingSkeleton />;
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
      </RequireWorkspaceCatalog>
      <RequireWorkspacePreviewRuntime>
        <WorkspacePreviewLifecycle workspace={boot.doc} />
      </RequireWorkspacePreviewRuntime>
      {/*
        The document's design-run session. Bound per open document and above
        the editor body, so a run outlives panel switches and remounts; without
        a composed runtime it publishes no panel and the editor runs its
        client-side draft pipeline as before.
      */}
      <DesignRunWorkspaceProvider
        key={JSON.stringify([workspaceId, boot.doc.id])}
        workspaceId={workspaceId}
        documentId={boot.doc.id}
      >
        <ReactProfilerBoundary id='editor'>
          <PrimaryEditor
            workspaceId={workspaceId}
            conversationId={conversationId}
            back={back}
            forward={forward}
          />
        </ReactProfilerBoundary>
      </DesignRunWorkspaceProvider>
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
  workspaceId,
  conversationId,
  back,
  forward,
}: NavigationActions & { workspaceId: string; conversationId?: string }) {
  return (
    <PrimaryNavProvider>
      <WorkspaceConversationBoundary
        workspaceId={workspaceId}
        selectedConversationId={conversationId}
      >
        {(conversationPersistence) => (
          <PrimaryEditorBody
            back={back}
            forward={forward}
            conversationPersistence={conversationPersistence}
          />
        )}
      </WorkspaceConversationBoundary>
    </PrimaryNavProvider>
  );
}

/** The editor shell + canvas + chrome. */
function PrimaryEditorBody({
  back,
  forward,
  conversationPersistence,
}: NavigationActions & {
  conversationPersistence: WorkspaceConversationSeed;
}) {
  const { pages, activePageId } = usePages();
  const persistedConversations = useEditorConversationPersistence({
    ...conversationPersistence,
    canvasTargetId: activePageId,
  });
  const { data: modelDiscovery } = useAvailableAgentModels();
  const availableModels = modelDiscovery?.models ?? EMPTY_AGENT_MODELS;
  const agentAvailabilityDiagnostics =
    modelDiscovery?.diagnostics ?? EMPTY_AGENT_DIAGNOSTICS;
  const { background } = useCanvasPreferences();
  const rootIds = useSceneRootIds();
  const inspectorPanel = useAppShellRightOverlayPanelController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.inspectorWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.inspectorCollapsed,
    }),
  });
  const inspectorContent = useInspectorContent();
  const inspectorDisclosure = useCanvasInspectorDisclosure({
    content: inspectorContent,
    panelCollapsed: inspectorPanel.state.collapsed,
    togglePanel: inspectorPanel.actions.toggle,
  });
  const workSpacePanel = useAppShellWorkSpaceController({
    persistence: editorPanelPersistence({
      sizeKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
    }),
    openInitially: conversationPersistence.selectedConversationId !== undefined,
  });
  // The work space is the one panel that takes its width OUT of the canvas
  // frame, so the frame's own measurement no longer says where the shell put
  // the canvas. Handing its share over is what lets the frame publish both
  // answers — see `usePublishCanvasViewportRect`.
  const canvasViewportRef = usePublishCanvasViewportRect(
    workSpacePanel.state.collapsed ? 0 : workSpacePanel.state.size,
  );
  // With a composed design runtime the agent's canvas work runs as a durable
  // server-owned design run; the adapter reads the panel through a ref so the
  // run created on mount follows the binding's live snapshot.
  const designRunPanel = useDesignRunWorkspacePanel();
  const canvasWork = useCanvasWorkExecutor(
    canvasGenerationDependencies(),
    designRunPanel === null
      ? undefined
      : () =>
          createDesignRunCanvasGeneration({
            session: designRunPanel.session,
            // The provider publishes its live panel; reading it there keeps the
            // run created on mount on the binding's current snapshot.
            getSnapshot: () => requirePanel(getCurrentDesignRunPanel()),
            start: (input) =>
              requirePanel(getCurrentDesignRunPanel()).onStart(input),
          }),
  );
  // The space's own panel context is scoped to the work row. Chrome that lives
  // outside it (the left panel's nav) toggles the space through this value.
  const workSpace = useWorkSpaceValue({
    open: !workSpacePanel.state.collapsed,
    toggle: workSpacePanel.actions.toggle,
    availableModels,
    agentAvailabilityDiagnostics,
    conversationPersistence: persistedConversations,
    connectCanvasWorkScope: canvasWork.connectScope,
  });
  const activeView = workSpace.view;
  const activeTask =
    activeView.kind === 'chat'
      ? (workSpace.tasks.find((task) => task.id === activeView.taskId) ?? null)
      : null;
  const aiFlowDemo = useAiFlowDemo({
    createCanvasSession: createAiFlowDemoCanvasSession,
    postMessage: workSpace.recordAssistantMessage,
    updateAgentActivity: workSpace.updateAgentActivity,
    updateTimingActivity: workSpace.updateTimingActivity,
  });
  const [toolbarResetVersion, resetToolbarTransientState] = useReducer(
    (version: number) => version + 1,
    0,
  );
  usePublishEditorTransientStateResetPort({
    resetCanvasWork: async () => {
      aiFlowDemo.reset();
      await canvasWork.reset();
    },
    resetWorkspace: workSpace.reset,
    resetPanel: workSpacePanel.actions.reset,
    resetToolbarTransientState,
  });
  const removeTask = (taskId: string) =>
    workSpace.removeTask(taskId, () => {
      canvasWork.cancelOwnedBy(taskId);
      aiFlowDemo.cancel(taskId);
    });
  const ownedWorkSpace = { ...workSpace, removeTask };
  const { reveal: revealCanvasTokens } = useCanvasTokensActions();
  const activePage = pages.find((page) => page.id === activePageId);
  const showEmptyCanvasIntro =
    activePage?.emptyCanvasIntroPending === true &&
    rootIds.length === 0 &&
    designRunPanel?.checkpointPresentation?.status !== 'PROJECTED';
  const closeWorkSpaceLabel = activeTask ? 'Close AI chat' : 'Close Tokens';
  const workSpaceTitlebarEnterStyle: AppShellPanelEnterStyle = {
    width: workSpacePanel.state.size,
    '--app-shell-panel-entry-width': '0px',
  };
  const submitCanvasAiPrompt = (content: string): boolean => {
    const taskId = workSpace.createTask();
    if (taskId === null) return false;
    workSpace.recordPrompt(taskId, content);
    return true;
  };

  return (
    <Editor.Provider>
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
        <WorkSpaceContext value={ownedWorkSpace}>
          <AiFlowDemoPresenceProvider state={aiFlowDemo.state}>
            <AppShell.Frame aria-label='Editor shell'>
              {/*
              One full-window renderer layer under the whole shell, never inside
              AppShell.Main, Editor.Content, or the work-surface frame. The
              native Metal surface stays pinned to the window while the shared
              frame's inner box reports the visible hole left by opaque chrome.
              */}
              <div className='absolute inset-0 z-0'>
                <Editor.Canvas />
              </div>

              <AppShell.Main
                className='pointer-events-none'
                style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
              >
                <Editor.Content>
                  <PageTabWorkSurfaceBridge canvasColor={background.color}>
                    <div className='flex flex-col flex-1 min-w-0'>
                      <AppShell.TopBar
                        aria-label='Editor titlebar'
                        style={EDITOR_CHROME_SURFACE_STYLE}
                        backdrop={
                          <TitlebarSurface
                            // The contour is canvas-frame-local, while this
                            // backdrop spans the panel and canvas together.
                            frameLeftOffset={
                              workSpacePanel.state.collapsed
                                ? 0
                                : workSpacePanel.state.size
                            }
                          />
                        }
                      >
                        {workSpace.open ? (
                          <div
                            className='app-shell-panel-enter pointer-events-auto h-full min-w-0 shrink-0 overflow-hidden'
                            data-editor-work-space-titlebar
                            style={workSpaceTitlebarEnterStyle}
                          >
                            <div
                              className='flex h-full min-w-0 items-center gap-1.5'
                              style={{
                                width: workSpacePanel.state.size,
                                paddingLeft: TRAFFIC_LIGHT_RESERVE,
                                paddingRight: WORK_SURFACE_GUTTER,
                              }}
                            >
                              {activeTask ? (
                                <AiChatHeader
                                  task={activeTask}
                                  onRename={(title) =>
                                    workSpace.renameTask(activeTask.id, title)
                                  }
                                  onDuplicate={() =>
                                    workSpace.duplicateTask(activeTask.id)
                                  }
                                  onDelete={() => removeTask(activeTask.id)}
                                />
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
                                  {/* Sends the Tokens to the canvas: closes this
                                   *  panel and records the ask, which is the ONLY
                                   *  thing that puts the module on the canvas —
                                   *  pressing it IS asking to see them. Next to the
                                   *  name because it acts on what the name refers
                                   *  to, unlike the panel toggle at the far edge. */}
                                  <ToolIconButton
                                    icon={<ArrowRight aria-hidden='true' />}
                                    aria-label='Send Tokens to the canvas'
                                    title='Send Tokens to the canvas'
                                    onClick={() => {
                                      revealCanvasTokens();
                                      workSpacePanel.actions.toggle();
                                    }}
                                  />
                                  <div className='flex-1' />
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
                          <TopBarWorkspace panelCloseVisible={workSpace.open} />
                          {/* The strip needs a DEFINITE height: its tablist is
                          `h-[calc(100%+1px)]`, the 1px being how the active tab
                          overlaps the work surface below it. Against an
                          auto-height parent that percentage does not resolve,
                          the list falls back to its content height, and the tab
                          stops one pixel short of the bar — leaving a white
                          hairline between the tab and the canvas. */}
                          {/* The strip keeps a 24px gap from the workspace
                          name — the ACTIVE first tab flares a 12px shoulder
                          out to its left at the bar's bottom edge, so half of
                          any smaller gap is eaten by the flare. At 6px the
                          shoulder touched the name's zone and the white run
                          of bar around "‹ name" read as a raised tab of its
                          own, with the real active tab — a cutout to the
                          DARKER canvas — demoted to looking inactive beside
                          it. Weight alone did not break that reading; clear
                          space between the name and the first shoulder is
                          what does. */}
                          {/* It also takes the row's free space, which is what
                          pushes the trailing cluster to the right edge.
                          `ml-auto` on the cluster would say the same thing, but
                          it would say it from the side that can disappear:
                          growing a column that is ALWAYS here keeps the push
                          independent of what the cluster happens to contain. */}
                          <div className='pointer-events-none ml-6 flex h-full min-w-0 grow items-center'>
                            <div className='pointer-events-auto h-full min-w-0 max-w-[50vw]'>
                              <TopBarPages />
                            </div>
                          </div>
                          {/* Trailing cluster, sized to the properties-panel column
                          so it lines up with the inspector below. Identity
                          closes the bar — the trailing corner is where every
                          tool this audience uses keeps the profile — with Play
                          beside it and the mode switch, the standing choice of
                          what the editor is showing, leading the cluster.

                          The column is FIXED, so whatever it comes to hold has
                          to agree on who gives when it is tight. All current
                          children are `shrink-0` and keep their metrics, and
                          with the chips empty the row measures Play plus the
                          mode switch of 264 — nothing is asked to give yet. The
                          width is held for the alignment it buys, not for what
                          fills it. */}
                          <div
                            // `translate-y-px` is the same optical correction
                            // the workspace name carries: the active tab hangs
                            // a pixel into the canvas and the traffic lights
                            // centre on the bar's true middle, so a row
                            // centred by flex alone reads a pixel high beside
                            // both.
                            className='pointer-events-auto mr-3 flex h-full shrink-0 translate-y-px items-center justify-end gap-1.5'
                            style={{ width: PROPERTIES_PANEL_DEFAULT_WIDTH }}
                          >
                            <TopBarResources />
                            <TopBarModeSwitch />
                            <TopBarPlay />
                            <TopBarProfile />
                          </div>
                        </div>
                      </AppShell.TopBar>
                      {/* The work row. The space and the canvas frame are flex
                      siblings, so opening the space narrows the canvas by
                      taking the width — the frame republishes its own rect. */}
                      <div className='flex min-h-0 min-w-0 flex-1'>
                        <Panel.Provider {...workSpacePanel}>
                          <AppShell.WorkSpace
                            aria-label={activeTask ? 'AI chat' : 'Tokens'}
                            variant='flush'
                          >
                            {activeTask ? (
                              <AiChatSpace
                                key={activeTask.id}
                                task={activeTask}
                                availableModels={availableModels}
                                onSelectModel={(model) =>
                                  workSpace.selectTaskModel(
                                    activeTask.id,
                                    model,
                                  )
                                }
                                onSendMessage={(content) =>
                                  workSpace.sendMessage(activeTask.id, content)
                                }
                                onRecordLocalPrompt={(content, attachments) =>
                                  workSpace.recordPrompt(
                                    activeTask.id,
                                    content,
                                    attachments,
                                  )
                                }
                                pendingMessages={workSpace.pendingMessages(
                                  activeTask.id,
                                )}
                                agentRun={workSpace.agentRun(activeTask.id)}
                                demo={{
                                  running:
                                    aiFlowDemo.state.runningTaskIds.includes(
                                      activeTask.id,
                                    ),
                                  start: (onAccepted) =>
                                    aiFlowDemo.start(activeTask.id, onAccepted),
                                  cancel: () =>
                                    aiFlowDemo.cancel(activeTask.id),
                                }}
                              />
                            ) : (
                              <WorkSpaceTokens />
                            )}
                          </AppShell.WorkSpace>
                        </Panel.Provider>
                        <PageTabConnectedWorkSurfaceFrame
                          leftInset={WORK_SURFACE_GUTTER}
                          shadow='inset'
                          style={EDITOR_WORK_SURFACE_STYLE}
                          surfaceRef={canvasViewportRef}
                        >
                          {showEmptyCanvasIntro ? <EmptyCanvasIntro /> : null}
                          <SidebarHomeView />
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
                            <div className='pointer-events-none flex flex-col items-center gap-2 [&>*]:pointer-events-auto'>
                              <PrimaryToolbar
                                key={`${activePageId ?? 'no-active-page'}:${toolbarResetVersion}`}
                                forceAiOpen={showEmptyCanvasIntro}
                                onSubmitAiPrompt={submitCanvasAiPrompt}
                              />
                            </div>
                          </div>
                        </PageTabConnectedWorkSurfaceFrame>
                      </div>
                    </div>
                  </PageTabWorkSurfaceBridge>
                </Editor.Content>
              </AppShell.Main>

              <Panel.Provider
                {...inspectorPanel}
                state={{
                  ...inspectorPanel.state,
                  topOffset: inspectorDisclosure.showCanvasTrigger
                    ? CANVAS_INSPECTOR_PANEL_TOP
                    : inspectorPanel.state.topOffset,
                }}
              >
                <AppShell.RightPanel.Overlay
                  id={CANVAS_INSPECTOR_ID}
                  aria-label='Inspector'
                >
                  <AppShell.RightPanel.Surface height='content'>
                    <InspectorContent />
                  </AppShell.RightPanel.Surface>
                  <Panel.ResizeHandle />
                </AppShell.RightPanel.Overlay>
              </Panel.Provider>

              <AppShell.RightPanel.Controls className='flex-col items-stretch'>
                <div className='flex items-center gap-2'>
                  <EditorZoomControl />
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

              {/* Last, and in the shell rather than in the canvas layer: this is
                the only surface that says the canvas is dead and how to get it
                back, so nothing the shell draws may cover it. Sharing the
                frame's stacking context is what lets its foreground z-index
                outrank the empty-canvas mark (z-10) — from inside the canvas's
                own `z-0` layer no z-index could. */}
              <CanvasAutocomplete />
              <DesignRunCanvasReview />
              <RendererFatalOverlay />
            </AppShell.Frame>
          </AiFlowDemoPresenceProvider>
        </WorkSpaceContext>
      </AppShell.Provider>
    </Editor.Provider>
  );
}
