import type { Paint } from '@repo/engine';
import { paintToCss } from './paintToCss';
import { CHECKERBOARD_STYLE } from './checkerboard';

interface ColorSwatchProps {
  paint: Paint;
  size?: number;
  onClick?: (e: React.MouseEvent) => void;
  className?: string;
}

export function ColorSwatch({ paint, size = 20, onClick, className }: ColorSwatchProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-sm border border-border shrink-0 relative overflow-hidden ${className ?? ''}`}
      style={{ width: size, height: size }}
    >
      <span className="absolute inset-0" style={CHECKERBOARD_STYLE} />
      <span className="absolute inset-0" style={{ background: paintToCss(paint) }} />
    </button>
  );
}
