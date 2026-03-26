import type { Paint } from '@repo/engine';
import { paintToCss } from './paintToCss';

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
      <span
        className="absolute inset-0"
        style={{
          backgroundImage: 'linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%), linear-gradient(45deg, #ccc 25%, transparent 25%, transparent 75%, #ccc 75%)',
          backgroundSize: '6px 6px',
          backgroundPosition: '0 0, 3px 3px',
        }}
      />
      <span className="absolute inset-0" style={{ background: paintToCss(paint) }} />
    </button>
  );
}
