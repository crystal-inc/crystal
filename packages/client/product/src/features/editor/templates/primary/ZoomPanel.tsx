import type { ReactNode } from 'react';
import { FloatingContainer } from '@repo/ui-kit/containers/FloatingContainer';
import { useSelectedIds } from '@/features/editor/core/hooks';
import {
  fitCanvas,
  fitSelection,
  zoomIn,
  zoomOut,
  zoomTo100,
} from '@/features/editor/core/operations/viewport/zoomActions';

const APPLE_PLATFORM_PATTERN = /Mac|iPhone|iPad|iPod/;

export function formatZoomShortcut(
  key: string,
  userAgent = navigator.userAgent,
): string {
  const modifier = APPLE_PLATFORM_PATTERN.test(userAgent) ? '⌘' : 'Ctrl';
  return `${modifier}${key}`;
}

interface ZoomActionButtonProps {
  label: string;
  shortcut?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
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
      className='flex h-8 w-full items-center justify-between rounded-lg px-2.5 text-left text-section-label font-medium text-editor-inverted-foreground transition-colors hover:bg-editor-inverted-foreground/10 focus-visible:ring-2 focus-visible:ring-editor-inverted-foreground/30 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:active:bg-transparent'
    >
      <span>{label}</span>
      {shortcut !== undefined && (
        <span aria-hidden='true' className='text-editor-inverted-foreground/50'>
          {shortcut}
        </span>
      )}
    </button>
  );
}

/** The view menu behind the zoom capsule. Actions route through the shared
 *  `zoomActions` module, so the menu and the keyboard shortcuts can't drift. */
export function ZoomPanel() {
  const selectedIds = useSelectedIds();

  return (
    <FloatingContainer
      as='section'
      tone='inverted'
      id='zoom-panel'
      aria-label='View and zoom options'
      className='w-[220px] p-1.5'
    >
      <ZoomActionButton
        label='Zoom in'
        shortcut={formatZoomShortcut('+')}
        onClick={zoomIn}
      />
      <ZoomActionButton
        label='Zoom out'
        shortcut={formatZoomShortcut('−')}
        onClick={zoomOut}
      />
      <ZoomActionButton
        label='Zoom to 100%'
        shortcut={formatZoomShortcut('0')}
        onClick={zoomTo100}
      />
      <div
        aria-hidden='true'
        className='mx-2 my-1 h-px bg-editor-inverted-foreground/10'
      />
      <ZoomActionButton label='Fit canvas' onClick={fitCanvas} />
      <ZoomActionButton
        label='Fit selection'
        onClick={fitSelection}
        disabled={selectedIds.size === 0}
      />
    </FloatingContainer>
  );
}
