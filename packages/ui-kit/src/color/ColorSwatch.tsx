import type { Paint } from '@repo/paint';
import { paintToCss } from './paintToCss';
import { CHECKERBOARD_STYLE } from './checkerboard';

interface ColorSwatchProps {
  paint: Paint;
  size?: number;
  onClick?: (e: React.MouseEvent) => void;
  className?: string;
  /**
   * Multi-selection: paints diverge across the selection. Renders a checker-
   * board background with a "Mixed" label instead of the paint preview.
   */
  mixed?: boolean;
}

export function ColorSwatch({ paint, size = 20, onClick, className, mixed }: ColorSwatchProps) {
  const classes = `rounded-[5px] border border-border shrink-0 relative overflow-hidden transition-shadow hover:border-border-hover ${className ?? ''}`;
  const style = { width: size, height: size, boxShadow: '0 0.5px 2px rgba(0,0,0,0.06)' };
  const inner = (
    <>
      <span className="absolute inset-0" style={CHECKERBOARD_STYLE} />
      {mixed ? (
        <span className="absolute inset-0 flex items-center justify-center text-foreground-muted text-[8px] font-medium">
          Mixed
        </span>
      ) : (
        <span className="absolute inset-0" style={{ background: paintToCss(paint) }} />
      )}
    </>
  );

  // A swatch is a real <button> ONLY when it's interactive. Without an onClick it's
  // presentational — render a <span> so a swatch placed inside another <button>
  // (e.g. a color-row trigger) doesn't nest buttons (invalid HTML → hydration error).
  if (!onClick) {
    return (
      <span className={`inline-block ${classes}`} style={style}>
        {inner}
      </span>
    );
  }
  return (
    <button type="button" onClick={onClick} className={classes} style={style}>
      {inner}
    </button>
  );
}
