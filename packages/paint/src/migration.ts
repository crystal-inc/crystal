import { generateId } from '@repo/shared/utils/id';
import type { Fill, Stroke, Effect } from './types';
import { hexToRgba } from './conversions/hex';

interface LegacyFill {
  type: 'solid' | 'gradient';
  color: string;
  opacity: number;
  visible: boolean;
}

interface LegacyStroke {
  color: string;
  width: number;
  opacity: number;
  position: 'inside' | 'outside' | 'center';
  visible: boolean;
}

export function isFillLegacy(fill: unknown): fill is LegacyFill {
  return (
    typeof fill === 'object' &&
    fill !== null &&
    'color' in fill &&
    typeof (fill as Record<string, unknown>).color === 'string' &&
    !('paint' in fill)
  );
}

export function isStrokeLegacy(stroke: unknown): stroke is LegacyStroke {
  return (
    typeof stroke === 'object' &&
    stroke !== null &&
    'color' in stroke &&
    typeof (stroke as Record<string, unknown>).color === 'string' &&
    !('paint' in stroke)
  );
}

export function migrateFill(fill: unknown): Fill {
  if (!isFillLegacy(fill)) {
    const f = fill as Fill;
    return f.id ? f : { ...f, id: generateId() };
  }
  return {
    id: generateId(),
    paint: { type: 'solid', color: hexToRgba(fill.color) },
    opacity: fill.opacity,
    visible: fill.visible,
  };
}

export function migrateStroke(stroke: unknown): Stroke {
  if (!isStrokeLegacy(stroke)) {
    const s = stroke as Stroke;
    return s.id ? s : { ...s, id: generateId() };
  }
  return {
    id: generateId(),
    paint: { type: 'solid', color: hexToRgba(stroke.color) },
    width: stroke.width,
    opacity: stroke.opacity,
    position: stroke.position,
    visible: stroke.visible,
  };
}

export function isEffectLegacy(effect: unknown): boolean {
  return (
    typeof effect === 'object' &&
    effect !== null &&
    'color' in effect &&
    typeof (effect as Record<string, unknown>).color === 'string'
  );
}

export function migrateEffect(effect: unknown): Effect {
  if (!isEffectLegacy(effect)) {
    const e = effect as Effect;
    return e.id ? e : { ...e, id: generateId() };
  }
  const legacy = effect as Record<string, unknown>;
  return {
    id: generateId(),
    type: legacy.type as Effect['type'],
    visible: legacy.visible as boolean,
    color: hexToRgba(legacy.color as string),
    offset: legacy.offset as { x: number; y: number } | undefined,
    radius: legacy.radius as number,
    spread: legacy.spread as number | undefined,
  };
}
