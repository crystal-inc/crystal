import type { CSSProperties } from 'react';
import { WORK_SURFACE_CORNER_RADIUS } from '../../metrics';

export type CornerGradientOrigin =
  | 'bottom right'
  | 'bottom left'
  | 'top right'
  | 'top left';

export function inverseCornerGradient(
  origin: CornerGradientOrigin,
  radius: number = WORK_SURFACE_CORNER_RADIUS,
): string {
  return `radial-gradient(circle at ${origin}, transparent ${radius}px, var(--app-shell-bg) ${radius}px)`;
}

export const decorationStyle: CSSProperties = {
  position: 'absolute',
  pointerEvents: 'none',
};

export function cornerMaskStyle(
  radius: number = WORK_SURFACE_CORNER_RADIUS,
): CSSProperties {
  return { ...decorationStyle, width: radius, height: radius };
}
