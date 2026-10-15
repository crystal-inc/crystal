import type { Point } from '@repo/engine/geometry';
import {
  boxLabelBounds,
  type BoxLabelBounds,
  type ScreenBoxLabelPlacement,
} from './boxLabelPlacement';

/** The label actually kept by the renderer, projected to the current camera. */
export interface ContainerLabelPresentation {
  readonly placement: ScreenBoxLabelPlacement;
  readonly bounds: BoxLabelBounds;
  readonly opacity: number;
}
export interface ContainerLabelSource {
  read(nodeId: string): ContainerLabelPresentation | null;
  subscribe(listener: () => void): () => void;
}

/** A fixed-size accessory on the name's edge, aligned to its readable end. */
export function containerLabelAccessoryPlacement(
  label: ContainerLabelPresentation,
  size: number,
): { origin: Point; angleRad: number } {
  const p = label.placement;
  const height = Math.hypot(
    label.bounds.quad[3].x - label.bounds.quad[0].x,
    label.bounds.quad[3].y - label.bounds.quad[0].y,
  );
  const distance =
    p.align === 'start'
      ? p.edgeLengthPx
      : p.align === 'center'
        ? p.edgeLengthPx / 2
        : 0;
  const placement = {
    ...p,
    align: 'end' as const,
    anchor: {
      x: p.anchor.x + p.tangent.x * distance,
      y: p.anchor.y + p.tangent.y * distance,
    },
    gapPx: p.gapPx + (height - size) / 2,
  };
  return {
    origin: boxLabelBounds(placement, { width: size, height: size }).quad[0],
    angleRad: p.angleRad,
  };
}
