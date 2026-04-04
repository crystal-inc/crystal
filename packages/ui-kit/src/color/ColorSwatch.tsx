import type { Paint } from '@repo/paint';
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
      className={`rounded-[5px] border border-border shrink-0 relative overflow-hidden transition-shadow hover:border-border-hover ${className ?? ''}`}
      style={{ width: size, height: size, boxShadow: '0 0.5px 2px rgba(0,0,0,0.06)' }}
    >
      <span className="absolute inset-0" style={CHECKERBOARD_STYLE} />
      <span className="absolute inset-0" style={{ background: paintToCss(paint) }} />
    </button>
  );
}
