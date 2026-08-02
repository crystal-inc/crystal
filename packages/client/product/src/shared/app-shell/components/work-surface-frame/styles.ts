import type { CSSProperties } from 'react';
import { WORK_SURFACE_CORNER_RADIUS } from '../../metrics';

export type CornerGradientOrigin =
  | 'bottom right'
  | 'bottom left'
  | 'top right'
  | 'top left';

export function inverseCornerGradient(origin: CornerGradientOrigin): string {
  return `radial-gradient(circle at ${origin}, transparent ${WORK_SURFACE_CORNER_RADIUS}px, var(--app-shell-bg) ${WORK_SURFACE_CORNER_RADIUS}px)`;
}

export const decorationStyle: CSSProperties = {
  position: 'absolute',
  pointerEvents: 'none',
};

export const cornerMaskStyle: CSSProperties = {
  ...decorationStyle,
  width: WORK_SURFACE_CORNER_RADIUS,
  height: WORK_SURFACE_CORNER_RADIUS,
};
