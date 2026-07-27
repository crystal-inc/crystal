import { useState } from 'react';
import {
  PanelRightClose,
  PanelRightOpen,
  SlidersHorizontal,
} from '@repo/ui-kit/icons';
import { Popover } from '@repo/ui-kit/containers/Popover';
import { cn } from '@repo/ui-kit/utils/cn';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { usePanelContext } from '@/features/editor/ui/panel/context/PanelContext';
import { ZoomPanel } from './ZoomPanel';
import { CONTROL_HEIGHT, INSPECTOR_CONTROLS_TOP } from './shell/metrics';

/** Shared shape of both control tiles. */
const TILE_CLASS =
  'flex items-center rounded-xl transition-[color,background-color,transform] active:scale-95 motion-reduce:active:scale-100 focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-2';

/**
 * The control row floating above the right inspector: a zoom capsule that opens
 * the view menu, and the inspector show/hide toggle. Positioned against the
 * inspector's own offsets so the two stay aligned at any panel width, and kept
 * mounted while the inspector is collapsed — the toggle is how it comes back.
 */
export function InspectorControls() {
  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomTrigger, setZoomTrigger] = useState<HTMLButtonElement | null>(
    null,
  );
  const scale = useViewportStore((viewport) => viewport.scale);
  const { state, actions } = usePanelContext();
  const zoomPercent = `${Math.round(scale * 100)}%`;

  return (
    <div
      data-testid='inspector-controls'
      className='fixed z-50 flex items-center gap-2'
      style={{ top: INSPECTOR_CONTROLS_TOP, right: state.offset }}
    >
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
            ? 'bg-editor-inverted text-editor-inverted-foreground hover:bg-editor-inverted'
            : 'bg-editor-control text-foreground-secondary hover:bg-editor-control-hover',
        )}
      >
        <span
          className={cn(
            'min-w-8 text-section-label font-medium tabular-nums',
            zoomOpen
              ? 'text-editor-inverted-foreground'
              : 'text-foreground-subtle',
          )}
        >
          {zoomPercent}
        </span>
        <SlidersHorizontal aria-hidden='true' size={14} strokeWidth={1.75} />
      </button>

      <button
        type='button'
        aria-label={state.collapsed ? 'Show inspector' : 'Hide inspector'}
        onClick={actions.toggle}
        style={{
          height: CONTROL_HEIGHT,
          width: CONTROL_HEIGHT,
          boxShadow: state.collapsed
            ? undefined
            : 'var(--editor-surface-shadow)',
        }}
        className={cn(
          TILE_CLASS,
          'justify-center text-foreground-secondary hover:text-foreground',
          state.collapsed
            ? 'bg-editor-control hover:bg-editor-control-hover'
            : 'bg-editor-surface hover:bg-editor-surface',
        )}
      >
        {state.collapsed ? (
          <PanelRightOpen aria-hidden='true' size={16} strokeWidth={1.75} />
        ) : (
          <PanelRightClose aria-hidden='true' size={16} strokeWidth={1.75} />
        )}
      </button>

      {zoomOpen && zoomTrigger ? (
        <Popover
          anchor={zoomTrigger}
          onClose={() => setZoomOpen(false)}
          placement='bottom-end'
          gap={6}
          className='!rounded-xl !p-0'
          surfaceStyle={{
            background: 'var(--editor-inverted-bg)',
            border: 'none',
            boxShadow: 'var(--editor-surface-shadow)',
          }}
        >
          <ZoomPanel />
        </Popover>
      ) : null}
    </div>
  );
}
