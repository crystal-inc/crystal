import { useState, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { ChevronDown, SlidersHorizontal } from '@repo/ui-kit/icons';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { FIELD_BUTTON_CLASS } from '@repo/ui-kit/inputs/fieldSurface';
import { cn } from '@repo/ui-kit/utils/cn';
import { useCanvasPorts } from '@/features/editor/core/hooks/useCanvasState';
import { HEADER_BUTTON_CLASS_NAME } from '@/shared/app-shell/controls/headerButton';
import { MainCanvasScope } from './MainCanvasScope';
import { ZoomPanel } from './ZoomPanel';
import {
  CONTROL_HEIGHT,
  CONTROL_TILE_CLASS,
  CONTROL_TILE_RESTING_CLASS,
} from '@/shared/app-shell';

/**
 * The canvas's zoom, which opens the view options: bare in the page header, and
 * a named field (`field`) among the canvas's other options.
 */
export function EditorZoomControl({ field = false }: { field?: boolean }) {
  return (
    <MainCanvasScope>
      <CanvasZoomControl field={field} />
    </MainCanvasScope>
  );
}

function CanvasZoomControl({ field }: { field: boolean }) {
  const ports = useCanvasPorts();
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomTrigger, setZoomTrigger] = useState<HTMLButtonElement | null>(
    null,
  );
  const scale = useStore(ports.viewport, (viewport) => viewport.scale);
  const zoomPercent = `${Math.round(scale * 100)}%`;

  return (
    <>
      <button
        ref={setZoomTrigger}
        type='button'
        aria-label={`${zoomOpen ? 'Close' : 'Open'} view options, ${zoomPercent}`}
        aria-expanded={zoomOpen}
        aria-controls='zoom-panel'
        onClick={() => setZoomOpen((open) => !open)}
        className={
          field
            ? cn(FIELD_BUTTON_CLASS, 'gap-1 pr-1.5 pl-2')
            : cn(
                HEADER_BUTTON_CLASS_NAME,
                'gap-1.5 px-2 text-foreground-subtle aria-expanded:bg-app-control aria-expanded:text-foreground aria-expanded:hover:bg-app-control-hover',
              )
        }
      >
        {field ? (
          <span className='flex-1 text-app-label-muted'>Zoom</span>
        ) : null}
        {/* As wide as "100%", so a changing zoom moves nothing beside it. */}
        <span
          className={cn(
            'min-w-8 text-right tabular-nums',
            !field && 'text-label font-[420]',
          )}
        >
          {zoomPercent}
        </span>
        {/* In a field, the chevron the selects end in. */}
        <ChevronDown
          aria-hidden='true'
          size={field ? 10 : 12}
          strokeWidth={1.75}
          className={cn(field && 'text-app-label-muted')}
        />
      </button>

      {zoomOpen && zoomTrigger ? (
        <Popover
          anchor={zoomTrigger}
          onClose={() => setZoomOpen(false)}
          placement='bottom-end'
          gap={6}
          className='w-[220px]'
        >
          <ZoomPanel />
        </Popover>
      ) : null}
    </>
  );
}

/** The zoom on a tile of its own, for a canvas without a page header. */
export function ZoomCapsule({
  label,
  onClick,
  children,
}: {
  label?: string;
  onClick?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type='button'
      aria-label={label}
      onClick={onClick}
      style={{ height: CONTROL_HEIGHT }}
      className={cn(
        CONTROL_TILE_CLASS,
        // A 30px capsule reads as a pill at the tiles' 12px; the toolbar's controls use 8px.
        'gap-2 rounded-[8px] px-2.5',
        CONTROL_TILE_RESTING_CLASS,
      )}
    >
      <span className='min-w-[37px] text-center text-section-label font-medium tabular-nums'>
        {children}
      </span>
      <SlidersHorizontal aria-hidden='true' size={14} strokeWidth={1.75} />
    </button>
  );
}
