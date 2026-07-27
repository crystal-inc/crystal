import type { CSSProperties, ReactNode } from 'react';
import { CANVAS_CORNER_RADIUS, CANVAS_GUTTER } from './metrics';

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
  children: ReactNode;
}

/**
 * The shell frame around the canvas: a gutter of shell background on three (or
 * four) sides, the rounded clip the canvas renders into, and the decorative
 * corner masks.
 *
 * The masks exist because the real renderer is a native Metal layer BELOW the
 * transparent webview — `overflow: hidden` on the DOM wrapper can't clip it.
 * Each mask is an inverse quarter-circle (transparent inside the radius, shell
 * fill outside) painted above the renderer but below interactive overlays.
 */
export function CanvasShellFrame({
  insetLeft,
  children,
}: CanvasShellFrameProps) {
  const left = insetLeft ? CANVAS_GUTTER : 0;
  const canvasBox: CSSProperties = {
    position: 'absolute',
    top: 0,
    left,
    right: CANVAS_GUTTER,
    bottom: CANVAS_GUTTER,
    borderRadius: CANVAS_CORNER_RADIUS,
  };

  return (
    <div className='relative flex-1 min-h-0'>
      <div className='z-10 overflow-hidden' style={canvasBox}>
        {children}
      </div>
      <div
        aria-hidden='true'
        className='pointer-events-none z-50'
        style={{ ...canvasBox, boxShadow: 'var(--editor-surface-shadow)' }}
      />

      {insetLeft && (
        <GutterStrip
          style={{ top: 0, bottom: 0, left: 0, width: CANVAS_GUTTER }}
        />
      )}
      <GutterStrip
        style={{ top: 0, bottom: 0, right: 0, width: CANVAS_GUTTER }}
      />
      <GutterStrip
        style={{ left: 0, right: 0, bottom: 0, height: CANVAS_GUTTER }}
      />

      <CornerMask corner='tl' style={{ top: 0, left }} />
      <CornerMask corner='tr' style={{ top: 0, right: CANVAS_GUTTER }} />
      <CornerMask
        corner='br'
        style={{ bottom: CANVAS_GUTTER, right: CANVAS_GUTTER }}
      />
      <CornerMask corner='bl' style={{ bottom: CANVAS_GUTTER, left }} />
    </div>
  );
}

function GutterStrip({ style }: { style: CSSProperties }) {
  return (
    <div
      aria-hidden='true'
      className='pointer-events-none absolute z-20 bg-editor-shell'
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
        width: CANVAS_CORNER_RADIUS,
        height: CANVAS_CORNER_RADIUS,
        background: `radial-gradient(circle at ${CORNER_CIRCLE_ORIGIN[corner]}, transparent 0 ${CANVAS_CORNER_RADIUS}px, var(--editor-shell-bg) ${CANVAS_CORNER_RADIUS}px)`,
      }}
    />
  );
}
