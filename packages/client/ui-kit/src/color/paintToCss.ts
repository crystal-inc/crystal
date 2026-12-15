import {
  cssDegreesFromModelAngle,
  rgbaToCss,
  IMAGE_PAINT_PLACEHOLDER,
  isProgramPaint,
  type Paint,
} from '@repo/paint';

/** Neutral swatch for a program paint, which has no CSS equivalent. */
const PROGRAM_PAINT_PLACEHOLDER = '#888';

export function paintToCss(paint: Paint): string {
  if (paint.type === 'solid') {
    return rgbaToCss(paint.color);
  }
  if (paint.type === 'image') {
    return rgbaToCss(IMAGE_PAINT_PLACEHOLDER);
  }
  if (isProgramPaint(paint)) return PROGRAM_PAINT_PLACEHOLDER;
  if (paint.stops.length === 1) return rgbaToCss(paint.stops[0]!.color);
  if (paint.type === 'linear-gradient') {
    const stops = paint.stops
      .map((s) => `${rgbaToCss(s.color)} ${s.position * 100}%`)
      .join(', ');
    return `linear-gradient(${cssDegreesFromModelAngle(paint.type, paint.angle)}deg, ${stops})`;
  }
  if (paint.type === 'radial-gradient') {
    const stops = paint.stops
      .map((s) => `${rgbaToCss(s.color)} ${s.position * 100}%`)
      .join(', ');
    return `radial-gradient(circle at ${paint.center.x * 100}% ${paint.center.y * 100}%, ${stops})`;
  }
  // angular/diamond: fallback to linear preview
  const stops = paint.stops;
  if (stops.length >= 2) {
    return `linear-gradient(${rgbaToCss(stops[0]!.color)}, ${rgbaToCss(stops[stops.length - 1]!.color)})`;
  }
  return 'transparent';
}
