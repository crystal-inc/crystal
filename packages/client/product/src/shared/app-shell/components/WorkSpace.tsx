import type { CSSProperties, ReactNode } from 'react';
import { Panel, usePanelContext } from '@/shared/panel';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
} from '../metrics';

interface AppShellWorkSpaceProps {
  children: ReactNode;
  'aria-label': string;
}

const WORK_SPACE_SURFACE_BOUNDS = {
  top: 0,
  left: 0,
  right: WORK_SURFACE_GUTTER,
  bottom: WORK_SURFACE_GUTTER,
  borderRadius: WORK_SURFACE_CORNER_RADIUS,
} satisfies CSSProperties;

/**
 * A work space: an opaque, resizable section docked beside the canvas in the
 * work row below the shared top bar.
 *
 * It deliberately does NOT reuse `WorkSurfaceFrameSurface`. That surface is a
 * hole — the renderer is a full-window layer underneath it, so it hardcodes
 * `pointerEvents: 'none'` and anything drawn "in" it is really drawn behind it.
 * A space is the opposite: opaque, and it takes input. It shares the radius,
 * gutter and a subtle border so the two still read as one family. The outer
 * section also paints its background because its right and bottom gutters
 * otherwise expose the full-window renderer underneath the shell.
 *
 * Narrowing the canvas is a side effect of occupying the row, not something
 * this component does to the canvas: the canvas frame measures whatever width
 * the row leaves it and republishes its own rect.
 */
export function AppShellWorkSpace({
  children,
  'aria-label': ariaLabel,
}: AppShellWorkSpaceProps) {
  const {
    state: { collapsed, width },
  } = usePanelContext();

  if (collapsed) return null;

  return (
    <section
      aria-label={ariaLabel}
      className='relative min-h-0 shrink-0 pointer-events-auto'
      style={{ width, backgroundColor: 'var(--app-surface-bg)' }}
    >
      <div
        className='absolute flex min-h-0 min-w-0 flex-col overflow-hidden bg-app-surface'
        style={WORK_SPACE_SURFACE_BOUNDS}
      >
        {children}
      </div>
      <div
        aria-hidden='true'
        data-app-shell-work-space-border=''
        className='pointer-events-none absolute'
        style={{
          ...WORK_SPACE_SURFACE_BOUNDS,
          border: '1px solid var(--panel-border)',
          zIndex: APP_SHELL_FOREGROUND_Z_INDEX,
        }}
      />
      <Panel.ResizeHandle />
    </section>
  );
}
