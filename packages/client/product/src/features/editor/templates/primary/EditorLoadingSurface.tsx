import type { CSSProperties } from 'react';
import { cn } from '@repo/ui-kit/utils/cn';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import {
  APP_SHELL_BAR_HEIGHT,
  CONTROL_HEIGHT,
  CONTROL_ROW_INSET,
  PROPERTIES_PANEL_DEFAULT_WIDTH,
  RIGHT_PANEL_MODULE_RADIUS,
  TOOLBAR_ACTION_HEIGHT,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
  WORK_SURFACE_PANE_INSET,
  WORK_SURFACE_TRAY_RADIUS,
} from '@/shared/app-shell';
import { PANE_TRAY_FILL } from '@/shared/app-shell/components/work-surface-frame/paneTray';
import {
  TOOLBAR_EDGE_GAP,
  TOOLBAR_SURFACE_RADIUS,
} from '@/features/editor/ui/toolbar/metrics';
import {
  EDITOR_BACK_BUTTON_LEADING_OFFSET,
  EditorBackButton,
} from '@/features/editor/ui/status/EditorBackButton';
import { EditorCanvasPlaceholder } from '@/features/editor/ui/status/EditorCanvasPlaceholder';
import {
  LoadingBar,
  useLoadingPulsePhase,
} from '@/features/editor/ui/status/LoadingBar';
import { PAGE_TAB_WIDTH_CLASS_NAME } from './page-tabs/styles';
import { SceneMirrorPreview } from './SceneMirrorPreview';
import { COLUMN_BOTTOM_INSET } from './SidebarHomeView';

/** A toolbar button's box in the unified horizontal toolbar (`h-10 w-10`). */
const TOOLBAR_CONTROL_SIZE = 40;
/** The toolbar's height: its controls plus the surface's own vertical inset. */
const TOOLBAR_HEIGHT = TOOLBAR_CONTROL_SIZE + 8;
/** A layer row in the Layers module. */
const LAYER_ROW_HEIGHT = 30;
/** Name widths for the placeholder rows, so the list reads as names, not a grid. */
const LAYER_ROW_WIDTHS = [
  112, 104, 120, 96, 112, 132, 148, 124, 140, 116, 152, 128, 108, 136, 120, 144,
  100, 132, 116, 124,
] as const;

const DRAG_REGION_STYLE: CSSProperties = { height: APP_SHELL_BAR_HEIGHT };

/**
 * The editor while a file opens: the editor's own shape, with every value it
 * does not know yet — the file's name, its pages, its layers, the canvas —
 * standing in as a quiet placeholder.
 *
 * It is the ONE loading state between the click that opened a file and the
 * canvas painting it. The editor route shows it while the document is acquired
 * and while the workspace boots; when the editor mounts, its real chrome takes
 * over and the canvas keeps this same placeholder (`EditorCanvasPlaceholder`)
 * until the renderer reports the document painted.
 *
 * Laid out from the metrics the real chrome uses — the bar height, the work
 * surface's gutter, tray and pane insets and radii, the control row, the
 * module and toolbar sizes — so the hand-off does not jump. The dashboard stays
 * one click away the whole time.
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
    <div
      role='status'
      aria-label='Opening file'
      aria-busy='true'
      className='relative h-screen min-h-screen w-full overflow-hidden bg-app-shell'
      style={phase}
    >
      <div
        aria-hidden='true'
        className='macos-titlebar-drag-region absolute inset-x-0 top-0'
        data-tauri-drag-region
        style={DRAG_REGION_STYLE}
      />
      <LoadingTitlebar onBack={onBack} />
      <div
        aria-hidden='true'
        className='absolute overflow-hidden'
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
          }}
        >
          <EditorCanvasPlaceholder>
            <SceneMirrorPreview workspaceId={workspaceId} />
          </EditorCanvasPlaceholder>
          <LoadingCanvasChrome />
        </div>
      </div>
    </div>
  );
}

function LoadingTitlebar({ onBack }: { readonly onBack: () => void }) {
  return (
    <div
      className='pointer-events-none absolute inset-x-0 top-0 flex items-center'
      style={{
        height: APP_SHELL_BAR_HEIGHT,
        paddingLeft: WORK_SURFACE_GUTTER,
      }}
    >
      <div
        className='flex h-full min-w-0 items-center gap-1'
        style={{ marginLeft: EDITOR_BACK_BUTTON_LEADING_OFFSET }}
      >
        <div className='pointer-events-auto'>
          <EditorBackButton onClick={onBack} />
        </div>
        <span aria-hidden='true' className='flex h-[30px] items-center px-1.5'>
          <LoadingBar className='h-2.5 w-28' />
        </span>
        <LoadingBar
          className='rounded-[9px]'
          style={{ height: TOOLBAR_ACTION_HEIGHT, width: 50 }}
        />
      </div>
      <div
        aria-hidden='true'
        className='ml-6 flex h-full min-w-0 grow items-center gap-1.5'
      >
        <div
          className={cn(
            'flex items-center self-end rounded-t-[12px] px-3',
            PAGE_TAB_WIDTH_CLASS_NAME,
          )}
          style={{
            height: APP_SHELL_BAR_HEIGHT - CONTROL_ROW_INSET,
            background: PANE_TRAY_FILL,
          }}
        >
          <LoadingBar className='h-2 w-12' />
        </div>
        <LoadingBar className='size-4 rounded-[5px]' />
        <LoadingBar className='size-4 rounded-[5px]' />
      </div>
      <div
        aria-hidden='true'
        className='mx-3 flex h-full shrink-0 items-center justify-end gap-3'
        style={{ minWidth: PROPERTIES_PANEL_DEFAULT_WIDTH }}
      >
        <LoadingBar className='size-5 rounded-[6px]' />
        <LoadingBar
          className='rounded-[9px]'
          style={{ height: TOOLBAR_ACTION_HEIGHT, width: 76 }}
        />
        <LoadingBar className='size-5 rounded-[6px]' />
        <LoadingBar
          style={{
            height: TOOLBAR_ACTION_HEIGHT,
            width: TOOLBAR_ACTION_HEIGHT,
          }}
        />
        <LoadingBar className='size-5 rounded-[6px]' />
      </div>
    </div>
  );
}

/** The chrome that floats over the canvas pane: Layers, view controls, tools. */
function LoadingCanvasChrome() {
  return (
    <>
      <div
        className='absolute flex flex-col'
        style={{
          left: WORK_SURFACE_GUTTER,
          top: CONTROL_ROW_INSET,
          bottom: COLUMN_BOTTOM_INSET,
          gap: CONTROL_ROW_INSET,
        }}
      >
        <div className='flex shrink-0 items-center gap-2'>
          <LoadingBar
            className='rounded-[9px]'
            style={{ width: CONTROL_HEIGHT, height: CONTROL_HEIGHT }}
          />
          <LoadingBar
            className='rounded-[9px]'
            style={{ width: 96, height: CONTROL_HEIGHT }}
          />
        </div>
        <FloatingContainer
          radius={RIGHT_PANEL_MODULE_RADIUS}
          className='flex min-h-0 flex-1 flex-col px-3 py-3'
          style={{ width: PROPERTIES_PANEL_DEFAULT_WIDTH }}
        >
          <LoadingBar className='mb-2.5 ml-0.5 h-2 w-24' />
          <div className='flex min-h-0 flex-col overflow-hidden'>
            {LAYER_ROW_WIDTHS.map((width, index) => (
              <div
                key={index}
                className='flex shrink-0 items-center gap-2 px-1'
                style={{ height: LAYER_ROW_HEIGHT }}
              >
                <LoadingBar className='size-3 rounded-[3px]' />
                <LoadingBar className='h-2' style={{ width }} />
              </div>
            ))}
          </div>
        </FloatingContainer>
      </div>

      <div
        className='absolute flex flex-col items-end gap-2'
        style={{ top: CONTROL_ROW_INSET, right: WORK_SURFACE_GUTTER }}
      >
        <div className='flex items-center gap-2'>
          <FloatingContainer
            radius={10}
            className='flex items-center px-3'
            style={{ height: CONTROL_HEIGHT, width: 78 }}
          >
            <LoadingBar className='h-2 w-full' />
          </FloatingContainer>
          <FloatingContainer
            radius={10}
            className='flex items-center justify-center'
            style={{ height: CONTROL_HEIGHT, width: CONTROL_HEIGHT }}
          >
            <LoadingBar className='size-3.5 rounded-[4px]' />
          </FloatingContainer>
        </div>
        <FloatingContainer
          radius={10}
          className='flex items-center px-3'
          style={{ height: CONTROL_HEIGHT, width: 116 }}
        >
          <LoadingBar className='h-2 w-full' />
        </FloatingContainer>
      </div>

      <div
        className='absolute inset-x-0 flex justify-center gap-2'
        style={{ bottom: TOOLBAR_EDGE_GAP }}
      >
        <FloatingContainer
          radius={TOOLBAR_SURFACE_RADIUS}
          className='flex items-center gap-2 px-1'
          style={{ height: TOOLBAR_HEIGHT }}
        >
          {[0, 1, 2, 3, 4, 5, 6].map((index) => (
            <span
              key={index}
              className='flex items-center justify-center'
              style={{
                width: TOOLBAR_CONTROL_SIZE,
                height: TOOLBAR_CONTROL_SIZE,
              }}
            >
              <LoadingBar className='size-[18px] rounded-[5px]' />
            </span>
          ))}
        </FloatingContainer>
        <FloatingContainer
          radius={TOOLBAR_SURFACE_RADIUS}
          className='flex items-center justify-center'
          style={{ height: TOOLBAR_HEIGHT, width: TOOLBAR_HEIGHT }}
        >
          <LoadingBar className='size-[18px] rounded-[5px]' />
        </FloatingContainer>
      </div>
    </>
  );
}
