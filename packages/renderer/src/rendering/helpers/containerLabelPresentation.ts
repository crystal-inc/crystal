import type { Point } from '@repo/engine/geometry';
import {
  boxLabelBounds,
  type BoxLabelBounds,
  type BoxLabelPlacement,
  type ScreenBoxLabelPlacement,
} from './boxLabelPlacement';

/** The label actually kept by the renderer, projected to the current camera. */
export interface ContainerLabelPresentation {
  readonly placement: ScreenBoxLabelPlacement;
  readonly worldPlacement: BoxLabelPlacement;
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
): { origin: Point; angleRad: number; worldAnchor: Point; offsetCssPx: Point } {
  const p = label.placement;
  const height = Math.hypot(
    label.bounds.quad[3].x - label.bounds.quad[0].x,
    label.bounds.quad[3].y - label.bounds.quad[0].y,
  );
  const fraction = p.align === 'start' ? 1 : p.align === 'center' ? 0.5 : 0;
  const distance = p.edgeLengthPx * fraction;
  const placement = {
    ...p,
    align: 'end' as const,
    anchor: {
      x: p.anchor.x + p.tangent.x * distance,
      y: p.anchor.y + p.tangent.y * distance,
    },
    gapPx: p.gapPx + (height - size) / 2,
  };
  const origin = boxLabelBounds(placement, { width: size, height: size })
    .quad[0];
  const world = label.worldPlacement;
  return {
    origin,
    angleRad: p.angleRad,
    worldAnchor: {
      x: world.anchor.x + world.tangent.x * world.edgeLength * fraction,
      y: world.anchor.y + world.tangent.y * world.edgeLength * fraction,
    },
    offsetCssPx: {
      x: origin.x - placement.anchor.x,
      y: origin.y - placement.anchor.y,
    },
  };
}
