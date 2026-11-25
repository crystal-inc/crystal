import type { WorkspaceRef } from '@repo/workspace';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_TRAY_RADIUS,
  type AppShellContextValue,
} from '@/shared/app-shell';

import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import {
  EDITOR_BACK_BUTTON_LEADING_OFFSET,
  EditorBackButton,
} from '@/features/editor/ui/status/EditorBackButton';
import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import {
  PageTabConnectedWorkSurfaceFrame,
  PageTabWorkSurfaceBridge,
} from './page-tabs/PageTabWorkSurfaceBridge';
import { SceneMirrorPreview } from './SceneMirrorPreview';
import { useOpeningNote } from '@/features/editor/core/hooks/useOpeningNote';
import {
  useMountChromeSnapshot,
  useWorkspaceSwitchChrome,
} from './shell/WorkspaceSwitchChrome';

/** The editor's panes inset before it measures them — and so, here, always. */
const PANE_INSETS = {
  top: WORK_SURFACE_PANE_INSET,
  right: WORK_SURFACE_PANE_INSET,
  bottom: WORK_SURFACE_PANE_INSET,
  left: WORK_SURFACE_PANE_INSET,
};

/** The editor's canvas-titlebar row, as `Layout` sets it. */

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
 * The editor while a file opens.
 *
 * It is the ONE loading state between the click that opened a file and the
 * editor taking over. The editor route shows it while the document is
 * acquired and while the workspace boots. It draws the shell's frame and, in
 * the canvas pane, the canvas placeholder (`EditorCanvasPlaceholder`): the
 * file's last picture with the opening bar over it. Between workspaces the
 * outgoing titlebar and tools stay visible while the new document opens.
 * The mounted editor keeps the canvas placeholder in the same box until the
 * renderer paints.
 *
 * The frame and the canvas pane sit on the editor's own shell metrics, so the
 * canvas does not move when the editor arrives. The dashboard stays one click
 * away the whole time: the back button, where the editor's own will be, is the
 * one control.
 */
export function EditorLoadingSurface({
  onBack,
  workspaceId,
  reference,
}: {
  readonly onBack: () => void;
  /** The file being opened, when known: its last picture stands in for the canvas. */
  readonly workspaceId?: string;
  readonly reference?: WorkspaceRef;
}) {
  const openingKey =
    workspaceId === undefined
      ? undefined
      : workspaceViewIdentity(workspaceId, reference).key;
  // An import into the file says so (`Importing e2e.com…`), under the bar too.
  const note = useOpeningNote(openingKey);
  const chrome = useWorkspaceSwitchChrome();
  const mountTools = useMountChromeSnapshot(chrome?.tools?.row);
  return (
    <AppShell.Provider
      state={SHELL_STATE}
      actions={SHELL_ACTIONS}
      meta={SHELL_META}
    >
      <AppShell.Frame
        role='status'
        aria-label={note ?? 'Opening file'}
        aria-busy='true'
        className='bg-app-shell'
      >
        <LoadingCanvas workspaceId={openingKey} />
        {chrome?.tools ? (
          <div
            ref={mountTools}
            inert
            className='pointer-events-none absolute z-10 -translate-x-1/2'
            style={{ left: chrome.tools.center, top: chrome.tools.top }}
          />
        ) : null}
        <AppShell.Main
          className='pointer-events-none'
          style={{ gridColumn: '1 / 4', gridRow: '1 / 3' }}
        >
          <PageTabWorkSurfaceBridge
            frameCornerRadius={WORK_SURFACE_TRAY_RADIUS}
            canvasColor={PANE_TRAY_FILL}
          >
            <div className='flex min-w-0 flex-1 flex-col'>
              <AppShell.TopBar>
                <LoadingTitlebar onBack={onBack} />
              </AppShell.TopBar>
              <div className='flex min-h-0 min-w-0 flex-1'>
                <PageTabConnectedWorkSurfaceFrame
                  contentInset={PANE_INSETS}
                  leftInset={WORK_SURFACE_GUTTER}
                />
              </div>
            </div>
          </PageTabWorkSurfaceBridge>
        </AppShell.Main>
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

/**
 * The canvas titlebar's row with nothing in it but the way back, which sits
 * exactly where the editor's own back button will.
 */
function LoadingTitlebar({ onBack }: { readonly onBack: () => void }) {
  const chrome = useWorkspaceSwitchChrome();
  const mount = useMountChromeSnapshot(chrome?.header);
  if (chrome?.back)
    return (
      <>
        <div
          ref={mount}
          className='absolute inset-0 pointer-events-none'
          inert
        />
        <div className='absolute pointer-events-auto' style={chrome.back}>
          <EditorBackButton onClick={onBack} />
        </div>
      </>
    );
  return (
    <div
      className='pointer-events-none flex h-full min-w-0 flex-1 items-center'
      data-editor-canvas-titlebar
      style={{ paddingLeft: WORK_SURFACE_GUTTER }}
    >
      <div
        className='pointer-events-auto flex h-full min-w-0 items-center'
        style={{ marginLeft: EDITOR_BACK_BUTTON_LEADING_OFFSET }}
      >
        <EditorBackButton onClick={onBack} />
      </div>
    </div>
  );
}
