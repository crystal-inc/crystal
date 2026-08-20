import type { CSSProperties } from 'react';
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
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import {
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
import { ModeSwitcher } from '@/features/variables/mode-switcher/components/ModeSwitcher';
import { VariableManager } from '@/features/variables/manager/components/VariableManager';
import {
  VariableManagerVisibilityProvider,
  useVariableManagerVisibilityValue,
} from '@/features/variables/manager/hooks/useVariableManagerVisibility';
import { VariablesSpace } from '@/features/variables/space';
import { CanvasSyncPanel } from '@/features/canvas-sync';
import { AiChatHeader, AiChatSpace } from '@/features/editor/ai-chat';
import { liveDraftDependencies, useLiveDraft } from '@/features/live-draft';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { WorkSpaceContext, useWorkSpaceValue } from './WorkSpaceContext';
import { TopBarPages } from './TopBarPages';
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

interface PrimaryLayoutProps {
  workspaceId: string;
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

interface EditorWorkSurfaceStyle extends CSSProperties {
  '--app-shell-bg': string;
}

const EDITOR_WORK_SURFACE_STYLE: EditorWorkSurfaceStyle = {
  '--app-shell-bg': 'var(--app-surface-bg)',
};

const CANVAS_INSPECTOR_PANEL_TOP = RIGHT_PANEL_TOP + CONTROL_HEIGHT + 8;

/**
 * Everything that follows from WHICH surface the work space is showing.
 *
 * One row per surface, so the region's accessible name, the control that closes
 * it and the frame it wears cannot disagree — a region labelled "Variables"
 * over a canvas-sync panel is the failure this replaces.
 */
const WORK_SPACE_SURFACES = {
  chat: { label: 'AI chat', variant: 'flush' },
  sync: { label: 'Canvas sync', variant: 'framed' },
  variables: { label: 'Variables', variant: 'framed' },
} as const satisfies Record<string, { label: string; variant: 'flush' | 'framed' }>;

export function PrimaryLayout({ workspaceId }: PrimaryLayoutProps) {
  useDisableBrowserZoom();
  useZoomKeyboard();
  const boot = useBootstrapWorkspace(workspaceId);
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
          onClick={() => navigate({ screen: 'agent' })}
          className='px-4 py-2 rounded-lg bg-primary text-primary-foreground text-title font-medium hover:bg-primary/90 transition-colors cursor-pointer'
        >
          Back to workspaces
        </button>
      </div>
    );
  }

  if (boot.state === 'loading') {
    return (
      <div className='min-h-screen bg-bg flex items-center justify-center'>
        <p className='text-foreground-muted text-title'>Loading...</p>
      </div>
    );
  }

  return (
    <WorkspaceDocProvider value={boot.doc}>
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
        <PrimaryEditor back={back} forward={forward} />
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

/** Inner component — only mounts after the doc is ready. Wraps the editor
 *  with `VariableManagerVisibilityProvider` so BOTH the sidebar and the
 *  inspector can trigger the manager open/close — without this lift, only the
 *  sidebar could open it. The `<VariableManager />` renders here once (a
 *  portal-mounted dialog, position independent of its render parent). */
function PrimaryEditor({ back, forward }: NavigationActions) {
  const visibility = useVariableManagerVisibilityValue();
  return (
    <VariableManagerVisibilityProvider value={visibility}>
      <PrimaryNavProvider>
        <PrimaryEditorBody back={back} forward={forward} />
        <VariableManager />
      </PrimaryNavProvider>
    </VariableManagerVisibilityProvider>
  );
}

/** The editor shell + canvas + chrome. */
function PrimaryEditorBody({ back, forward }: NavigationActions) {
  const canvasViewportRef = usePublishCanvasViewportRect();
  const { background } = useCanvasPreferences();
  const { pages, activePageId } = usePages();
  const rootIds = useSceneRootIds();
  const inspectorPanel = useAppShellRightOverlayPanelController({
    persistence: editorPanelPersistence({
      widthKey: EDITOR_STORAGE_KEYS.inspectorWidth,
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
      widthKey: EDITOR_STORAGE_KEYS.workSpaceWidth,
      collapsedKey: EDITOR_STORAGE_KEYS.workSpaceCollapsed,
    }),
  });
  // The space's own panel context is scoped to the work row. Chrome that lives
  // outside it (the left panel's nav) toggles the space through this value.
  const workSpace = useWorkSpaceValue({
    open: !workSpacePanel.state.collapsed,
    toggle: workSpacePanel.actions.toggle,
  });
  /*
   * ONE run for the whole editor, created here rather than inside the panel.
   * `AiChatSpace` is keyed by task id and unmounts when the panel closes, and a
   * draft projects onto the CANVAS — a run owned by the panel would be disposed
   * mid-stream by switching tasks or collapsing the panel, abandoning a draft the
   * user can still see.
   *
   * DEV-only, like the editor devtools: the draft route answers 403 outside
   * development by design, so offering generation in a shipped build would promise
   * something that cannot happen. `AiChatSpace` renders chat alone without it.
   */
  const liveDraft = useLiveDraft(liveDraftDependencies());
  const draft = import.meta.env.DEV ? liveDraft : undefined;
  const activeView = workSpace.view;
  const activeTask =
    activeView.kind === 'chat'
      ? (workSpace.tasks.find((task) => task.id === activeView.taskId) ?? null)
      : null;
  const activePage = pages.find((page) => page.id === activePageId);
  const showEmptyCanvasIntro =
    activePage?.emptyCanvasIntroPending === true && rootIds.length === 0;
  // WHICH surface the work space is showing, decided ONCE. Its name and its
  // content are two questions about one answer, and asking the view twice is
  // how a region ends up labelled "Variables" over a canvas-sync panel.
  //
  // The chat is not a `kind` of its own here because it is a view of a TASK: it
  // shows only while that task still exists, which is a fact about the task list
  // rather than about the view.
  const workSpaceSurface: keyof typeof WORK_SPACE_SURFACES =
    activeTask !== null ? 'chat' : activeView.kind === 'sync' ? 'sync' : 'variables';
  const { label: workSpaceLabel, variant: workSpaceVariant } = WORK_SPACE_SURFACES[workSpaceSurface];
  const closeWorkSpaceLabel = `Close ${workSpaceLabel}`;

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
        <WorkSpaceContext value={workSpace}>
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
                      backdrop={<TitlebarSurface />}
                    >
                      {workSpace.open ? (
                        <div
                          className='pointer-events-auto flex h-full min-w-0 shrink-0 items-center gap-1.5'
                          data-editor-work-space-titlebar
                          style={{
                            width: workSpacePanel.state.width,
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
                              onDelete={() =>
                                workSpace.removeTask(activeTask.id)
                              }
                            />
                          ) : (
                            <div className='min-w-0 flex-1' />
                          )}
                          <AppShell.PanelToggle
                            side='left'
                            surface='raised'
                            expandedLabel={closeWorkSpaceLabel}
                          />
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
                        {/* The strip stands well clear of the workspace name:
                          an ACTIVE first tab flares a 10px shoulder out to its
                          left at the bar's bottom edge, so whatever gap is set
                          here is 10px smaller than it looks in the markup. */}
                        <div className='pointer-events-none ml-6 flex h-full min-w-0 items-center'>
                          <div className='pointer-events-auto h-full min-w-0 max-w-[50vw]'>
                            <TopBarPages />
                          </div>
                        </div>
                        <ModeSwitcher />
                        {/* Trailing cluster, sized to the properties-panel column so
                          it lines up with the inspector below. Play closes the bar. */}
                        <div
                          className='pointer-events-auto ml-auto mr-3 flex h-full shrink-0 items-center justify-end gap-1.5'
                          style={{ width: PROPERTIES_PANEL_DEFAULT_WIDTH }}
                        >
                          <TopBarResources />
                          <TopBarPlay />
                        </div>
                      </div>
                    </AppShell.TopBar>
                    {/* The work row. The space and the canvas frame are flex
                      siblings, so opening the space narrows the canvas by
                      taking the width — the frame republishes its own rect. */}
                    <div className='flex min-h-0 min-w-0 flex-1'>
                      <Panel.Provider {...workSpacePanel}>
                        <AppShell.WorkSpace
                          aria-label={workSpaceLabel}
                          variant={workSpaceVariant}
                        >
                          {/* Branching on the TASK rather than on the surface
                              because the chat needs the task itself, and only
                              this test narrows it away from null. The surface is
                              derived from exactly the same fact. */}
                          {activeTask !== null ? (
                            <AiChatSpace
                              key={activeTask.id}
                              task={activeTask}
                              onSendMessage={(content) =>
                                workSpace.sendMessage(activeTask.id, content)
                              }
                              draft={draft}
                            />
                          ) : workSpaceSurface === 'sync' ? (
                            // The ONE place canvas sync is mounted in the
                            // shipped app. It is not in `SIDEBAR_VIEWS`: that
                            // registry's only renderer is `Sidebar.tsx`, which
                            // this layout does not use, so a view registered
                            // there is a view nobody can reach.
                            <CanvasSyncPanel />
                          ) : (
                            <VariablesSpace />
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
                        <div
                          className='pointer-events-none absolute inset-x-0 z-50 flex justify-center'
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
                              key={activePageId ?? 'no-active-page'}
                              forceAiOpen={showEmptyCanvasIntro}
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
          </AppShell.Frame>
        </WorkSpaceContext>
      </AppShell.Provider>
    </Editor.Provider>
  );
}
