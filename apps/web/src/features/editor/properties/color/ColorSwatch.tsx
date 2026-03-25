import { rgbaToCss } from '@repo/engine';
import type { Paint } from '@repo/engine';

interface ColorSwatchProps {
  paint: Paint;
  size?: number;
  onClick?: (e: React.MouseEvent) => void;
  className?: string;
}

function paintToCss(paint: Paint): string {
  if (paint.type === 'solid') {
    return rgbaToCss(paint.color);
  }
  if (paint.type === 'linear-gradient') {
    const stops = paint.stops.map((s) => `${rgbaToCss(s.color)} ${s.position * 100}%`).join(', ');
    return `linear-gradient(${paint.angle}deg, ${stops})`;
  }
  if (paint.type === 'radial-gradient') {
    const stops = paint.stops.map((s) => `${rgbaToCss(s.color)} ${s.position * 100}%`).join(', ');
    return `radial-gradient(circle at ${paint.center.x * 100}% ${paint.center.y * 100}%, ${stops})`;
  }
  const stops = paint.stops;
  if (stops.length >= 2) {
    return `linear-gradient(${rgbaToCss(stops[0]!.color)}, ${rgbaToCss(stops[stops.length - 1]!.color)})`;
  }
  return 'transparent';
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
