import type { FigmaPaint } from './parseFigFile';
import { solidFill, type Fill, type Stroke, type Paint, type RGBA, type ColorStop } from '@repo/paint';
import { convertBlendMode } from './convertBlendMode';

function convertColor(color: { r: number; g: number; b: number; a: number }): RGBA {
  return { r: color.r, g: color.g, b: color.b, a: color.a };
}

function convertStops(stops: Array<{ color: { r: number; g: number; b: number; a: number }; position: number }>): ColorStop[] {
  return stops.map((s) => ({
    position: s.position,
    color: convertColor(s.color),
  }));
}

// engine has no gradient transform; gradient stops use angle/center only
function convertPaintType(paint: FigmaPaint): Paint | undefined {
  const type = paint.type;

  if (type === 'SOLID') {
    if (!paint.color) return undefined;
    return { type: 'solid', color: convertColor(paint.color) };
  }

  if (type === 'GRADIENT_LINEAR') {
    if (!paint.stops?.length) return undefined;
    return {
      type: 'linear-gradient',
      stops: convertStops(paint.stops),
      angle: paint.rotation ?? 0,
    };
  }

  if (type === 'GRADIENT_RADIAL') {
    if (!paint.stops?.length) return undefined;
    return {
      type: 'radial-gradient',
      stops: convertStops(paint.stops),
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
    };
  }

  if (type === 'GRADIENT_ANGULAR') {
    if (!paint.stops?.length) return undefined;
    return {
      type: 'angular-gradient',
      stops: convertStops(paint.stops),
      center: { x: 0.5, y: 0.5 },
      angle: paint.rotation ?? 0,
    };
  }

  if (type === 'GRADIENT_DIAMOND') {
    if (!paint.stops?.length) return undefined;
    return {
      type: 'diamond-gradient',
      stops: convertStops(paint.stops),
      center: { x: 0.5, y: 0.5 },
      radius: { x: 0.5, y: 0.5 },
    };
  }

  return undefined;
}

export function convertFills(paints: FigmaPaint[] | undefined): Fill[] {
  if (!paints) return [];

  const fills: Fill[] = [];
  for (const p of paints) {
    // image fills handled via node type promotion, see convertNode
    if (p.type === 'IMAGE' || p.type === 'EMOJI') continue;

    const paint = convertPaintType(p);
    if (!paint) continue;

    const opacity = p.opacity ?? 1;
    const visible = p.visible !== false;
    const blendMode = convertBlendMode(p.blendMode);

    if (paint.type === 'solid') {
      fills.push(solidFill(paint.color, { opacity, visible, blendMode }));
      continue;
    }

    fills.push({ paint, opacity, visible, blendMode });
  }
  return fills;
}

export function convertStrokes(
  paints: FigmaPaint[] | undefined,
  strokeWeight: number | undefined,
  strokeAlign: string | undefined,
): Stroke[] {
  if (!paints) return [];

  const positionMap: Record<string, 'inside' | 'outside' | 'center'> = {
    INSIDE: 'inside',
    OUTSIDE: 'outside',
    CENTER: 'center',
  };

  const strokes: Stroke[] = [];
  for (const p of paints) {
    if (p.type === 'IMAGE' || p.type === 'EMOJI') continue;

    const paint = convertPaintType(p);
    if (!paint) continue;

    strokes.push({
      paint,
      width: strokeWeight ?? 1,
      opacity: p.opacity ?? 1,
      position: positionMap[strokeAlign ?? 'CENTER'] ?? 'center',
      visible: p.visible !== false,
      blendMode: convertBlendMode(p.blendMode),
    });
  }
  return strokes;
}

export function hasImageFill(paints: FigmaPaint[] | undefined): FigmaPaint | undefined {
  if (!paints) return undefined;
  return paints.find((p) => p.type === 'IMAGE');
}
