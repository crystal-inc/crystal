import type { RGBA } from '@repo/paint';

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function effectiveSolidOpacity(color: RGBA, opacity: number): number {
  return clamp01(color.a * opacity);
}

export function normalizeSolidOpacity(
  color: RGBA,
  opacity: number,
): { color: RGBA; opacity: number } {
  return { color: { ...color, a: 1 }, opacity: clamp01(opacity) };
}
