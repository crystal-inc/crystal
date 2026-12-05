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
  readWorkingIndicator(nodeId: string): ContainerWorkingIndicator | null;
  setWorkingFrames(nodeIds: readonly string[]): void;
  setLabelControls?(
    persistentStatusIds: readonly string[],
    statusIds: readonly string[],
    workingStatusIds?: readonly string[],
  ): void;
  setExcludedLabels?(ids: ReadonlySet<string>): void;
  readStatus?(nodeId: string): ContainerLabelStatus | null;
  subscribe(listener: () => void): () => void;
  subscribeLayout?(listener: () => void): () => void;
}

export const CONTAINER_WORKING_INDICATOR_SIZE_PX = 8;
export const CONTAINER_LABEL_STATUS_CONTROL_SIZE_PX = 20;
export const CONTAINER_WORKING_INDICATOR_GAP_PX = 3;

export interface ContainerLabelStatus extends ContainerWorkingIndicator {
  readonly working: boolean;
}

export interface ContainerWorkingIndicator {
  readonly angleRad: number;
  readonly worldAnchor: Point;
  readonly offsetCssPx: Point;
  readonly bounds: BoxLabelBounds;
  readonly opacity: number;
}

/** A fixed-size accessory on the name's edge, aligned to its readable end. */
export function containerLabelAccessoryPlacement(
  label: ContainerLabelPresentation,
  size: number,
): ContainerWorkingIndicator {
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
  const bounds = boxLabelBounds(placement, { width: size, height: size });
  const origin = bounds.quad[0];
  const world = label.worldPlacement;
  return {
    angleRad: p.angleRad,
    bounds,
    opacity: label.opacity,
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
