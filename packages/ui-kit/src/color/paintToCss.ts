import { rgbaToCss, type Paint } from '@repo/paint';

export function paintToCss(paint: Paint): string {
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
  // Image paints aren't editable in the color picker — render a neutral preview
  // swatch (the live image is painted on canvas, not in this DOM preview).
  if (paint.type === 'image') {
    return rgbaToCss({ r: 0.91, g: 0.91, b: 0.91, a: 1 });
  }
  // angular/diamond — fallback to linear preview
  const stops = paint.stops;
  if (stops.length >= 2) {
    return `linear-gradient(${rgbaToCss(stops[0]!.color)}, ${rgbaToCss(stops[stops.length - 1]!.color)})`;
  }
  return 'transparent';
}
