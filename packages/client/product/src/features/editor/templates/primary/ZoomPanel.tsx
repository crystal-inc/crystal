import type { ReactNode } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { formatShortcutKeys, modKeySymbol } from '@/shared/utils/keyboard';
// import { useCanvasSelectionStore } from '@/features/editor/core/hooks/useCanvasState';
import { useOptionalCanvasSession } from '@/features/editor/core/workspace/CanvasSessionContext';
// import { sceneSelectionNodeIds } from '@/features/editor/core/selection/sceneSelection';
import { useOptionalWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CanvasColorControl } from '@/features/editor/ui/values/color/CanvasColorControl';
import {
  fitCanvas,
  // fitSelection,
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';

export function formatZoomShortcut(
  key: string,
  userAgent = navigator.userAgent,
): string {
  return `${modKeySymbol(userAgent)}${key}`;
}

interface ZoomActionButtonProps {
  label: string;
  shortcut?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
}

const VIEW_OPTION_ROW =
  'flex h-8 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-section-label font-medium text-foreground transition-colors hover:bg-app-control-hover focus-visible:ring-2 focus-visible:ring-foreground/30';

function ViewOptionSeparator() {
  return (
    <div
      aria-hidden='true'
      className='mx-2 my-1 h-px bg-[var(--panel-separator)]'
    />
  );
}

function ZoomActionButton({
  label,
  shortcut,
  onClick,
  disabled = false,
}: ZoomActionButtonProps) {
  return (
    <button
      type='button'
      disabled={disabled}
      onClick={onClick}
      className={`${VIEW_OPTION_ROW} disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:active:bg-transparent`}
    >
      <span>{label}</span>
      {shortcut !== undefined && (
        <span aria-hidden='true' className='text-foreground-subtle'>
          {shortcut}
        </span>
      )}
    </button>
  );
}

/** The view menu behind the zoom capsule. Actions route through the shared
 *  `zoomActions` module, so the menu and the keyboard shortcuts can't drift. */
export function ZoomPanel() {
  const doc = useOptionalWorkspaceDoc();
  const canvas = useOptionalCanvasSession() ?? undefined;
  // const hasSelection = useCanvasSelectionStore(
  //   ({ selection }) => sceneSelectionNodeIds(selection).size > 0,
  // );

  return (
    <FloatingContainer
      as='section'
      id='zoom-panel'
      aria-label='View and zoom options'
      className='w-[220px] p-1.5'
    >
      <ZoomActionButton
        label='Zoom in'
        shortcut={formatZoomShortcut('+')}
        onClick={() => zoomIn(canvas?.binding)}
      />
      <ZoomActionButton
        label='Zoom out'
        shortcut={formatZoomShortcut('−')}
        onClick={() => zoomOut(canvas?.binding)}
      />
      <ZoomActionButton
        label='Zoom to 100%'
        shortcut={formatZoomShortcut('0')}
        onClick={() => zoomTo100(canvas?.binding)}
      />
      <ViewOptionSeparator />
      <ZoomActionButton
        label='Fit canvas'
        shortcut={formatShortcutKeys(['shift', '1'])}
        onClick={() => fitCanvas(canvas)}
      />
      {/* The zoom control is hidden while a layer is selected, so this item
          could never be enabled; Shift+2 zooms to the selection instead.
      <ZoomActionButton
        label='Fit selection'
        onClick={() => fitSelection(canvas)}
        disabled={!hasSelection}
      /> */}
      {doc ? (
        <>
          <ViewOptionSeparator />
          <CanvasColorControl className={VIEW_OPTION_ROW} />
        </>
      ) : null}
    </FloatingContainer>
  );
}
