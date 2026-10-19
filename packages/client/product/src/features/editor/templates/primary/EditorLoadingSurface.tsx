import type { CSSProperties } from 'react';
import { Button } from '@repo/ui-kit/buttons/Button';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { ChevronDown, Plus } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  CONTROL_ROW_INSET,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_TRAY_RADIUS,
  type AppShellContextValue,
} from '@/shared/app-shell';

import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import { TOOLBAR_EDGE_GAP } from '@/features/editor/ui/toolbar/metrics';
import { Toolbar } from '@/features/editor/ui/toolbar';
import {
  EDITOR_BACK_BUTTON_LEADING_OFFSET,
  EditorBackButton,
} from '@/features/editor/ui/status/EditorBackButton';
import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import {
  LoadingBar,
  useLoadingPulsePhase,
} from '@/features/editor/ui/status/LoadingBar';
import {
  layerRowIndent,
  LAYER_ROW_SLOT_PX,
} from '@/features/editor/ui/layers/layerRowMetrics';
import {
  PAGE_STRIP_FOCUS_RING_CLASS_NAME,
  PAGE_TAB_CONNECTED_CENTER_CLASS_NAME,
  PAGE_TAB_WIDTH_CLASS_NAME,
} from './page-tabs/styles';
import {
  PageTabConnectedWorkSurfaceFrame,
  PageTabWorkSurfaceBridge,
  usePageTabWorkSurfaceCandidate,
} from './page-tabs/PageTabWorkSurfaceBridge';
import { SceneMirrorPreview } from './SceneMirrorPreview';
import { COLUMN_BOTTOM_INSET, WorkspaceActions } from './SidebarHomeView';
import { TitlebarSurface } from './TitlebarSurface';
import { TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME } from './topBarStyles';
import { WorkspaceNamePlaceholder } from './shell/WorkspaceNamePlaceholder';
import { PrimaryNavProvider } from './PrimaryNavProvider';
import { TopBarResources } from './TopBarResources';
import { TopBarModeSwitch } from './TopBarModeSwitch';
import { TopBarPlay } from './TopBarPlay';
import { OpenToolsButton, TopBarToolsSeparator } from './TopBarTools';
import { CanvasInspectorTrigger, ZoomCapsule } from './InspectorControls';
import { EditorToolBars } from './EditorToolBars';

/** Name widths for the placeholder rows, so the list reads as names, not a grid. */
const LAYER_ROW_WIDTHS = [
  112, 104, 120, 96, 112, 132, 148, 124, 140, 116, 152, 128, 108, 136, 120, 144,
  100, 132, 116, 124, 112, 140, 104, 128,
] as const;

/** A layer's type icon is a glyph, not a word: a rounded square, not a pill. */
const LAYER_ICON_STYLE: CSSProperties = { borderRadius: 3 };

/** The editor's panes inset before it measures them — and so, here, always. */
const PANE_INSETS = {
  top: WORK_SURFACE_PANE_INSET,
  right: WORK_SURFACE_PANE_INSET,
  bottom: WORK_SURFACE_PANE_INSET,
  left: WORK_SURFACE_PANE_INSET,
};

/** The editor's canvas-titlebar row and its work surface, as `Layout` sets them. */
const TITLEBAR_STYLE: CSSProperties = { backgroundColor: 'transparent' };
const WORK_SURFACE_STYLE = {
  '--app-shell-bg': 'var(--app-surface-bg)',
} as CSSProperties;

/** Nothing on the loading surface opens a panel; the shell only needs a state. */
const SHELL_STATE: AppShellContextValue['state'] = {
  leftCollapsed: true,
  rightCollapsed: true,
};
const noop = () => {};
const SHELL_ACTIONS: AppShellContextValue['actions'] = {
  toggleLeft: noop,
  toggleRight: noop,
  back: noop,
  forward: noop,
};
const SHELL_META = {};

/**
 * The editor while a file opens: the editor itself, drawn before it can act.
 *
 * It is the ONE loading state between the click that opened a file and the
 * canvas painting it. The editor route shows it while the document is acquired
 * and while the workspace boots; when the editor mounts, its real chrome takes
 * over and the canvas keeps this same placeholder (`EditorCanvasPlaceholder`)
 * until the renderer reports the document painted.
 *
 * Built from the editor's own parts rather than a picture of them: the shell,
 * the titlebar with its page-tab cutout, the work surface frame, the controls
 * that need no document (mode, Play, Share, the tools row, the zoom and canvas
 * triggers) are the editor's components, rendered `inert`; what does need one
 * — the file's name, its page, its layers, the zoom — stands in as a quiet
 * placeholder exactly where it will appear. So the hand-off does not move a
 * pixel, and a change to the chrome reaches both at once. The dashboard stays
 * one click away the whole time: the back button is the one live control.
 */
export function EditorLoadingSurface({
  onBack,
  workspaceId,
}: {
  readonly onBack: () => void;
  /** The file being opened, when known: its last picture stands in for the canvas. */
  readonly workspaceId?: string;
}) {
  const phase = useLoadingPulsePhase();
  return (
    <AppShell.Provider
      state={SHELL_STATE}
      actions={SHELL_ACTIONS}
      meta={SHELL_META}
    >
      <AppShell.Frame
        role='status'
        aria-label='Opening file'
        aria-busy='true'
        className='bg-app-shell'
        style={phase}
      >
        <LoadingCanvas workspaceId={workspaceId} />
        <AppShell.Main
          className='pointer-events-none'
          style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
        >
          <PageTabWorkSurfaceBridge
            frameCornerRadius={WORK_SURFACE_TRAY_RADIUS}
            canvasColor={PANE_TRAY_FILL}
          >
            <div className='flex min-w-0 flex-1 flex-col'>
              <AppShell.TopBar
                style={TITLEBAR_STYLE}
                backdrop={<TitlebarSurface silhouetteFill={PANE_TRAY_FILL} />}
              >
                <LoadingTitlebar onBack={onBack} />
              </AppShell.TopBar>
              <div className='flex min-h-0 min-w-0 flex-1'>
                <PageTabConnectedWorkSurfaceFrame
                  contentInset={PANE_INSETS}
                  leftInset={WORK_SURFACE_GUTTER}
                  shadow='inset'
                  style={WORK_SURFACE_STYLE}
                >
                  <LoadingCanvasChrome />
                </PageTabConnectedWorkSurfaceFrame>
              </div>
            </div>
          </PageTabWorkSurfaceBridge>
        </AppShell.Main>
        <LoadingInspectorControls />
      </AppShell.Frame>
    </AppShell.Provider>
  );
}

/**
 * The canvas layer under the shell: the panes' tray and, in the one pane, the
 * canvas placeholder — where the editor's canvases will be.
 */
function LoadingCanvas({ workspaceId }: { readonly workspaceId?: string }) {
  return (
    <div
      aria-hidden='true'
      className='absolute z-0 overflow-hidden'
      style={{
        top: APP_SHELL_BAR_HEIGHT,
        left: WORK_SURFACE_GUTTER,
        right: WORK_SURFACE_GUTTER,
        bottom: WORK_SURFACE_GUTTER,
        borderRadius: WORK_SURFACE_TRAY_RADIUS,
        background: PANE_TRAY_FILL,
      }}
    >
      <div
        className='absolute overflow-hidden'
        style={{
          inset: WORK_SURFACE_PANE_INSET,
          borderRadius: WORK_SURFACE_CORNER_RADIUS,
          boxShadow: 'var(--app-split-pane-shadow)',
        }}
      >
        <EditorCanvasPlaceholder workspaceId={workspaceId}>
          <SceneMirrorPreview workspaceId={workspaceId} />
        </EditorCanvasPlaceholder>
      </div>
    </div>
  );
}

/** The canvas titlebar's row, as `Layout` lays it out with its work space closed. */
function LoadingTitlebar({ onBack }: { readonly onBack: () => void }) {
  return (
    <div
      className='pointer-events-none flex h-full min-w-0 flex-1 items-center'
      data-editor-canvas-titlebar
      style={{ paddingLeft: WORK_SURFACE_GUTTER }}
    >
      <div className='flex h-full min-w-0 flex-1 items-center'>
        <div
          className='pointer-events-auto flex h-full min-w-0 items-center gap-1'
          style={{ marginLeft: EDITOR_BACK_BUTTON_LEADING_OFFSET }}
        >
          <EditorBackButton onClick={onBack} />
          <div inert className='contents'>
            <WorkspaceNamePlaceholder announce={false} />
            <Button>Share</Button>
          </div>
        </div>
        <div
          inert
          className='pointer-events-none ml-6 flex h-full min-w-0 grow items-center'
        >
          <div className='h-full min-w-0 max-w-[50vw]'>
            <LoadingPageStrip />
          </div>
        </div>
        <div
          inert
          className='mx-3 flex h-full shrink-0 translate-y-px items-center justify-end gap-1.5'
          style={{ minWidth: PROPERTIES_PANEL_DEFAULT_WIDTH }}
        >
          <PrimaryNavProvider>
            <TopBarResources />
          </PrimaryNavProvider>
          <TopBarModeSwitch />
          <TopBarPlay />
          <LoadingAccountAvatar />
          <div className='flex shrink-0 items-center gap-1'>
            <TopBarToolsSeparator />
            <OpenToolsButton />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The page strip with its one tab, connected to the work surface below exactly
 * as the editor's active tab is — through the same bridge — and the strip's
 * Add page and All pages buttons. The page's name is the placeholder.
 */
function LoadingPageStrip() {
  const { candidateRef } = usePageTabWorkSurfaceCandidate(true);
  return (
    <div className='flex h-full min-w-0 items-center gap-1.5'>
      <div className='-mb-px flex h-[calc(100%+1px)] min-w-0 items-center gap-1.5 overflow-hidden pb-[7px] pt-[6px]'>
        <span className={cn('h-full', PAGE_TAB_WIDTH_CLASS_NAME)}>
          <span
            ref={candidateRef}
            className='relative z-10 flex h-full w-full min-w-0 items-center'
          >
            <span
              className={cn(
                'flex w-full min-w-0 items-center px-4',
                PAGE_TAB_CONNECTED_CENTER_CLASS_NAME,
              )}
            >
              <LoadingBar className='h-2 w-12' />
            </span>
          </span>
        </span>
      </div>
      <span
        className={cn(
          TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <Plus aria-hidden='true' size={14} />
      </span>
      <span
        className={cn(
          TOP_BAR_ICON_BUTTON_BASE_CLASS_NAME,
          PAGE_STRIP_FOCUS_RING_CLASS_NAME,
        )}
      >
        <ChevronDown aria-hidden='true' size={14} />
      </span>
    </div>
  );
}

/** The account menu's compact trigger: its avatar disc, initials unknown yet. */
function LoadingAccountAvatar() {
  return (
    <span className='flex size-[30px] shrink-0 items-center justify-center'>
      <span className='flex size-[26px] items-center justify-center rounded-full bg-app-control'>
        <LoadingBar className='h-2 w-3' />
      </span>
    </span>
  );
}

/** What floats over the canvas pane: the canvas column and the tools row. */
function LoadingCanvasChrome() {
  return (
    <div inert className='contents'>
      <div
        className='pointer-events-none absolute z-40 flex flex-col'
        style={{
          left: WORK_SURFACE_GUTTER,
          top: CONTROL_ROW_INSET,
          bottom: COLUMN_BOTTOM_INSET,
          gap: CONTROL_ROW_INSET,
        }}
      >
        <WorkspaceActions tokensPressed={false} canCreateTask />
        <LoadingLayers />
      </div>
      <div
        className='pointer-events-none absolute inset-x-0 flex justify-center'
        style={{ bottom: `calc(${TOOLBAR_EDGE_GAP}px + var(--safe-bottom))` }}
      >
        <Toolbar.Provider orientation='horizontal'>
          <EditorToolBars />
        </Toolbar.Provider>
      </div>
    </div>
  );
}

/** The Layers module: its card and heading, the page's name and rows unknown. */
function LoadingLayers() {
  return (
    <FloatingContainer
      as='section'
      radius={RIGHT_PANEL_MODULE_RADIUS}
      className='flex min-h-0 flex-1 flex-col px-1 py-2'
      style={{ width: PROPERTIES_PANEL_DEFAULT_WIDTH }}
    >
      <div className='flex items-center gap-1 px-2 pb-2 text-section-label font-normal leading-[1.3] text-app-label-muted'>
        Layers
        <LoadingBar className='h-2 w-10' />
      </div>
      <div className='min-h-0 flex-1 overflow-hidden px-1'>
        {LAYER_ROW_WIDTHS.map((width, index) => (
          <div key={index} style={{ height: LAYER_ROW_SLOT_PX }}>
            <div
              className='flex h-7 items-center gap-1.5 pr-3'
              style={{ paddingLeft: layerRowIndent(0) }}
            >
              <LoadingBar className='size-3' style={LAYER_ICON_STYLE} />
              <LoadingBar className='h-2' style={{ width }} />
            </div>
          </div>
        ))}
      </div>
    </FloatingContainer>
  );
}

/**
 * The view controls over the canvas's top-right corner, where `Layout` puts
 * them before it has measured the panes: the zoom (its value unknown yet), the
 * inspector toggle, and the canvas-settings trigger.
 */
function LoadingInspectorControls() {
  return (
    <div
      inert
      className='pointer-events-none absolute inset-y-0 left-0'
      style={{
        right: WORK_SURFACE_PANE_INSET,
        top: WORK_SURFACE_PANE_INSET,
        bottom: WORK_SURFACE_PANE_INSET,
      }}
    >
      <AppShell.RightPanel.Controls className='flex-col items-stretch'>
        <div className='flex items-center gap-2'>
          <ZoomCapsule>
            <LoadingBar className='h-2 w-[35px]' />
          </ZoomCapsule>
          <AppShell.PanelToggle
            side='right'
            surface='raised'
            collapsedLabel='Show inspector'
            expandedLabel='Hide inspector'
          />
        </div>
        <CanvasInspectorTrigger expanded={false} onToggle={noop} />
      </AppShell.RightPanel.Controls>
    </div>
  );
}
