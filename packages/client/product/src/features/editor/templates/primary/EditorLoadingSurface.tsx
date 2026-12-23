import { motion, useTransform, type MotionValue } from 'framer-motion';
import type { WorkspaceRef } from '@repo/workspace';
import {
  usePageHeader,
  useProjectsSidebar,
} from '@/features/editor/core/hooks/useEditorChrome';
import { workspaceViewIdentity } from '@/features/editor/core/workspace/workspaceViewIdentity';
import {
  AppShell,
  APP_SHELL_BAR_HEIGHT,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '@/shared/app-shell';

import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import { PageHeaderRow } from './PageHeader';
import { OpeningNewChatRow } from './projects-sidebar/NewChatRow';
import { ProjectsSidebar } from './projects-sidebar/ProjectsSidebar';
import { useProjectsSidebarPanel } from './projects-sidebar/useProjectsSidebarPanel';
import { SceneMirrorPreview } from './SceneMirrorPreview';
import { TitlebarDivider } from './shell/TitlebarDivider';
import {
  useMountChromeSnapshot,
  useWorkspaceSwitchChrome,
} from './shell/WorkspaceSwitchChrome';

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
 * canvas does not move when the editor arrives. The way out stays one click
 * away the whole time, where the editor has it: in the projects sidebar, with
 * the other files.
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
  const chrome = useWorkspaceSwitchChrome();
  const mountTools = useMountChromeSnapshot(chrome?.tools?.row);
  const { open: sidebarOpen } = useProjectsSidebar();
  const sidebar = useProjectsSidebarPanel();
  const { paneInsets } = usePageHeader();
  return (
    <AppShell.Frame
      aria-label='Opening file'
      aria-busy='true'
      className='bg-app-shell'
    >
      {/* The one line announced; the sidebar beside it is not part of it. */}
      <p role='status' aria-label='Opening file' className='sr-only'>
        Opening file
      </p>
      <LoadingCanvas
        workspaceId={workspaceId}
        reference={reference}
        leadingWidth={sidebar.reveal.width}
        paneInsets={paneInsets}
      />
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
        <div className='relative flex min-h-0 min-w-0 flex-1'>
          <ProjectsSidebar
            workspaceId={workspaceId}
            sidebar={sidebar}
            onHome={onBack}
            actions={<OpeningNewChatRow />}
          />
          <TitlebarDivider sidebar={sidebar.reveal} />
          <div className='flex min-w-0 flex-1 flex-col'>
            <AppShell.TopBar>
              <LoadingTitlebar sidebarOpen={sidebarOpen} />
            </AppShell.TopBar>
            <div className='flex min-h-0 min-w-0 flex-1'>
              <AppShell.WorkSurfaceFrame
                contentInset={paneInsets}
                header={<PageHeaderRow />}
                leftInset={WORK_SURFACE_GUTTER}
              />
            </div>
          </div>
        </div>
      </AppShell.Main>
    </AppShell.Frame>
  );
}

/**
 * The canvas layer under the shell: the canvas placeholder, in the container
 * where the editor's canvas will be.
 */
function LoadingCanvas({
  workspaceId,
  reference,
  leadingWidth,
  paneInsets,
}: {
  readonly workspaceId?: string;
  readonly reference?: WorkspaceRef;
  readonly leadingWidth: MotionValue<number>;
  readonly paneInsets: ReturnType<typeof usePageHeader>['paneInsets'];
}) {
  const left = useTransform(
    leadingWidth,
    (width) => width + WORK_SURFACE_GUTTER,
  );
  const openingKey =
    workspaceId === undefined
      ? undefined
      : workspaceViewIdentity(workspaceId, reference).key;
  return (
    <motion.div
      aria-hidden='true'
      className='absolute z-0 overflow-hidden'
      style={{
        top: APP_SHELL_BAR_HEIGHT,
        left,
        right: WORK_SURFACE_GUTTER,
        bottom: WORK_SURFACE_GUTTER,
        borderRadius: WORK_SURFACE_CORNER_RADIUS,
      }}
    >
      <div className='absolute overflow-hidden' style={paneInsets}>
        <EditorCanvasPlaceholder workspaceId={openingKey}>
          <SceneMirrorPreview workspaceId={workspaceId} reference={reference} />
        </EditorCanvasPlaceholder>
      </div>
    </motion.div>
  );
}

/** The canvas titlebar's row: what the outgoing file left there. */
function LoadingTitlebar({ sidebarOpen }: { readonly sidebarOpen: boolean }) {
  const chrome = useWorkspaceSwitchChrome();
  const mount = useMountChromeSnapshot(chrome?.header);
  // The picture is of the row beside the sidebar as it was: with the sidebar
  // opened or hidden since, its tabs would stand in the wrong place.
  if (!chrome || chrome.sidebarOpen !== sidebarOpen) return null;
  return (
    <div ref={mount} className='absolute inset-0 pointer-events-none' inert />
  );
}
