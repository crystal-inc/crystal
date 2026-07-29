import { useEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { WORK_SURFACE_CORNER_RADIUS, WORK_SURFACE_GUTTER } from '@/shared/app-shell';

/**
 * Publish this box as the canvas's visible rect (see `canvasViewportSize`).
 *
 * The surface spans the window; this element is the hole the opaque chrome
 * leaves, so its rect is what fit-to-bounds and zoom-to-point must centre on.
 * Measuring beats hardcoding the insets — the panels are user-resizable. The
 * surface origin is the window origin, so the client rect is already
 * surface-relative.
 */
function useReportVisibleRect(ref: RefObject<HTMLDivElement | null>): void {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const publish = (): void => {
      const { x, y, width, height } = element.getBoundingClientRect();
      useCanvasViewportSizeStore.getState().setVisible({ x, y, width, height });
    };

    // A ResizeObserver misses a move at constant size (collapsing the left panel
    // shifts this box without resizing it), so the window listener covers that.
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    window.addEventListener('resize', publish);
    publish();

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', publish);
      // Drop the rect with the frame, or a shell that mounts without one would
      // inherit this stale occlusion instead of falling back to the surface.
      useCanvasViewportSizeStore
        .getState()
        .setVisible({ x: 0, y: 0, width: 0, height: 0 });
    };
  }, [ref]);
}

type Corner = 'tl' | 'tr' | 'br' | 'bl';

/** Where the gradient's circle sits — always the corner OPPOSITE the mask, so
 *  the transparent quarter-circle faces the canvas and the shell fill covers
 *  the pixels outside the rounded edge. */
const CORNER_CIRCLE_ORIGIN: Record<Corner, string> = {
  tl: 'bottom right',
  tr: 'bottom left',
  br: 'top left',
  bl: 'top right',
};

interface CanvasShellFrameProps {
  /** Whether the canvas is inset from the LEFT viewport edge. `false` while the
   *  left panel is docked — the panel itself already supplies that margin, so
   *  the canvas runs flush to its edge. */
  insetLeft: boolean;
}

/**
 * The shell chrome around the canvas: a gutter of shell background on three (or
 * four) sides, the rounded edge, and the decorative corner masks.
 *
 * This frame paints nothing of the canvas itself — the renderer is one
 * full-window layer under the whole shell (`PrimaryEditorBody` mounts it), so the
 * inset rounded canvas is really the shell painting over a full-bleed one.
 *
 * Everything here is decoration: the frame is `pointer-events-none` so clicks
 * fall through to the canvas below, and each mask is an inverse quarter-circle
 * (transparent inside the radius, shell fill outside).
 */
export function CanvasShellFrame({ insetLeft }: CanvasShellFrameProps) {
  const visibleRef = useRef<HTMLDivElement>(null);
  useReportVisibleRect(visibleRef);

  const left = insetLeft ? WORK_SURFACE_GUTTER : 0;
  const canvasBox: CSSProperties = {
    position: 'absolute',
    top: 0,
    left,
    right: WORK_SURFACE_GUTTER,
    bottom: WORK_SURFACE_GUTTER,
    borderRadius: WORK_SURFACE_CORNER_RADIUS,
  };

  return (
    <div className='relative flex-1 min-h-0 pointer-events-none'>
      <div
        ref={visibleRef}
        aria-hidden='true'
        className='pointer-events-none z-50'
        style={{ ...canvasBox, boxShadow: 'var(--app-surface-shadow)' }}
      />

      {insetLeft && (
        <GutterStrip
          style={{ top: 0, bottom: 0, left: 0, width: WORK_SURFACE_GUTTER }}
        />
      )}
      <GutterStrip
        style={{ top: 0, bottom: 0, right: 0, width: WORK_SURFACE_GUTTER }}
      />
      <GutterStrip
        style={{ left: 0, right: 0, bottom: 0, height: WORK_SURFACE_GUTTER }}
      />

      <CornerMask corner='tl' style={{ top: 0, left }} />
      <CornerMask corner='tr' style={{ top: 0, right: WORK_SURFACE_GUTTER }} />
      <CornerMask
        corner='br'
        style={{ bottom: WORK_SURFACE_GUTTER, right: WORK_SURFACE_GUTTER }}
      />
      <CornerMask corner='bl' style={{ bottom: WORK_SURFACE_GUTTER, left }} />
    </div>
  );
}

function GutterStrip({ style }: { style: CSSProperties }) {
  return (
    <div
      aria-hidden='true'
      className='pointer-events-none absolute z-20 bg-app-shell'
      style={style}
    />
  );
}

function CornerMask({
  corner,
  style,
}: {
  corner: Corner;
  style: CSSProperties;
}) {
  return (
    <div
      aria-hidden='true'
      className='pointer-events-none absolute z-20'
      style={{
        ...style,
        width: WORK_SURFACE_CORNER_RADIUS,
        height: WORK_SURFACE_CORNER_RADIUS,
        background: `radial-gradient(circle at ${CORNER_CIRCLE_ORIGIN[corner]}, transparent 0 ${WORK_SURFACE_CORNER_RADIUS}px, var(--app-shell-bg) ${WORK_SURFACE_CORNER_RADIUS}px)`,
      }}
    />
  );
}
