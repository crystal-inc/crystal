import { useState } from 'react';
import { SlidersHorizontal } from '@repo/ui-kit/icons';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { cn } from '@repo/ui-kit/utils/cn';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { ZoomPanel } from './ZoomPanel';
import { CONTROL_HEIGHT } from '@/shared/app-shell';

/** Shared shape of both control tiles. */
const TILE_CLASS =
  'flex items-center rounded-xl transition-[color,background-color,transform] active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2';

/**
 * Editor-only zoom capsule. AppShell owns the control-row position and the
 * adjacent panel toggle; zoom deliberately remains an explicit editor child
 * rather than becoming a shared shell default.
 */
export function EditorZoomControl() {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomTrigger, setZoomTrigger] = useState<HTMLButtonElement | null>(
    null,
  );
  const scale = useViewportStore((viewport) => viewport.scale);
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
        style={{ height: CONTROL_HEIGHT }}
        className={cn(
          TILE_CLASS,
          'gap-2 px-2.5',
          zoomOpen
            ? 'bg-app-inverted text-app-inverted-foreground hover:bg-app-inverted'
            : 'bg-app-surface text-foreground-secondary hover:bg-app-surface [box-shadow:var(--app-surface-shadow)]',
        )}
      >
        <span
          className={cn(
            'min-w-8 text-section-label font-medium tabular-nums',
            zoomOpen
              ? 'text-app-inverted-foreground'
              : 'text-foreground-subtle',
          )}
        >
          {zoomPercent}
        </span>
        <SlidersHorizontal aria-hidden='true' size={14} strokeWidth={1.75} />
      </button>

      {zoomOpen && zoomTrigger ? (
        <Popover
          anchor={zoomTrigger}
          onClose={() => setZoomOpen(false)}
          placement='bottom-end'
          gap={6}
          surface='bare'
        >
          <ZoomPanel />
        </Popover>
      ) : null}
    </>
  );
}
