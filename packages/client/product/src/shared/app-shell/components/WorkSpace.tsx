import type { CSSProperties, ReactNode } from 'react';
import { Panel, usePanelContext } from '@/shared/panel';
import {
  APP_SHELL_FOREGROUND_Z_INDEX,
  WORK_SURFACE_CORNER_RADIUS,
  WORK_SURFACE_GUTTER,
  WORK_SPACE_LEADING_INSET,
} from '../metrics';

interface AppShellWorkSpaceProps {
  children: ReactNode;
  'aria-label': string;
  variant?: 'framed' | 'flush';
}

const WORK_SPACE_SURFACE_BOUNDS = {
  top: 0,
  left: WORK_SPACE_LEADING_INSET,
  right: WORK_SURFACE_GUTTER,
  bottom: WORK_SURFACE_GUTTER,
  borderRadius: WORK_SURFACE_CORNER_RADIUS,
} satisfies CSSProperties;

const FLUSH_WORK_SPACE_SURFACE_BOUNDS = {
  top: 0,
  right: 0,
  bottom: 0,
  // Flush means no FRAME, not flush to the shell's edge: the leading gutter is
  // the slot's, and every occupant keeps it.
  left: WORK_SPACE_LEADING_INSET,
  borderRadius: 0,
} satisfies CSSProperties;

/**
 * A work space: an opaque, resizable section docked beside the canvas in the
 * work row below the shared top bar.
 *
 * It deliberately does NOT reuse `WorkSurfaceFrameSurface`. That surface is a
 * hole — the renderer is a full-window layer underneath it, so it hardcodes
 * `pointerEvents: 'none'` and anything drawn "in" it is really drawn behind it.
 * A space is the opposite: opaque, and it takes input. The framed variant
 * shares the radius, gutter and a subtle border so the two still read as one
 * family; the flush variant deliberately omits all three. The outer section
 * also paints its background because framed right and bottom gutters otherwise
 * expose the full-window renderer underneath the shell.
 *
 * Narrowing the canvas is a side effect of occupying the row, not something
 * this component does to the canvas: the canvas frame measures whatever width
 * the row leaves it and republishes its own rect.
 */
export function AppShellWorkSpace({
  children,
  'aria-label': ariaLabel,
  variant = 'framed',
}: AppShellWorkSpaceProps) {
  const {
    state: { collapsed, size: width },
  } = usePanelContext();
  const surfaceBounds =
    variant === 'flush'
      ? FLUSH_WORK_SPACE_SURFACE_BOUNDS
      : WORK_SPACE_SURFACE_BOUNDS;

  if (collapsed) return null;

  return (
    <section
      aria-label={ariaLabel}
      className='relative min-h-0 shrink-0 pointer-events-auto'
      // No background of its own: the gutter must show the shell through it,
      // and the surface inside already paints everything to the right of it.
      // The gutter comes OUT of the panel's width rather than being added to
      // it, so the titlebar above — which is that same width — still ends where
      // the space does.
      style={{ width }}
    >
      <div
        className='absolute flex min-h-0 min-w-0 flex-col overflow-hidden bg-app-surface'
        style={surfaceBounds}
      >
        {children}
      </div>
      {variant === 'framed' ? (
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
      ) : null}
      <Panel.ResizeHandle />
    </section>
  );
}
