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
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-[5px] border border-border shrink-0 relative overflow-hidden transition-shadow hover:border-border-hover ${className ?? ''}`}
      style={{ width: size, height: size, boxShadow: '0 0.5px 2px rgba(0,0,0,0.06)' }}
    >
      <span className="absolute inset-0" style={CHECKERBOARD_STYLE} />
      {mixed ? (
        <span className="absolute inset-0 flex items-center justify-center text-foreground-muted text-[8px] font-medium">
          Mixed
        </span>
      ) : (
        <span className="absolute inset-0" style={{ background: paintToCss(paint) }} />
      )}
    </button>
  );
}
