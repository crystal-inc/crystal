import { easeProgress } from './prototypeEasing';
import type {
  PrototypeActiveTransition,
  PrototypePlayerState,
} from './prototypePlayer';
import type { BaseNode, PrototypeDirection } from '@repo/engine/nodes';
import type { PrototypeScene } from './prototypeTypes';

/**
 * What the canvas shows of a player state at one instant: the STAGE (the
 * flow start's place on the page, sized to the screen on it) and the layers
 * drawn inside it, bottom to top, each placed in stage-local coordinates.
 * Pure: the presenter turns it into LocalScene writes, a test reads it as is.
 */
export interface PrototypeStageRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type PrototypeScreenSize = Pick<PrototypeStageRect, 'width' | 'height'>;

export interface PrototypeStageNodeLayer {
  readonly kind: 'node';
  readonly id: string;
  /** Stage-local top-left of the node's box. */
  readonly x: number;
  readonly y: number;
  /** Multiplies the node's own opacity; 1 leaves it as authored. */
  readonly opacity: number;
}

/** The dim drawn under an overlay, covering the whole stage. */
export interface PrototypeStageScrimLayer {
  readonly kind: 'scrim';
  /** Stable per overlay showing. */
  readonly key: string;
  readonly opacity: number;
}

export type PrototypeStageLayer =
  PrototypeStageNodeLayer | PrototypeStageScrimLayer;

export interface PrototypeStageFrame {
  readonly stage: PrototypeStageRect;
  readonly layers: readonly PrototypeStageLayer[];
}

const DIRECTION_VECTOR: Record<PrototypeDirection, readonly [number, number]> =
  {
    left: [-1, 0],
    right: [1, 0],
    up: [0, -1],
    down: [0, 1],
  };

/**
 * `measure` answers the size a screen is laid out at; where it has no answer
 * the stored box stands in.
 */
export function composePrototypeStage(
  state: PrototypePlayerState,
  scene: PrototypeScene,
  now: number,
  measure?: (frameId: string) => PrototypeScreenSize | null,
): PrototypeStageFrame | null {
  const sizeOf = (node: BaseNode): PrototypeScreenSize =>
    measure?.(node.id) ?? node.components.transform;
  const flowStart = scene.getNode(state.flowStartId);
  const screen = scene.getNode(state.screen.frameId);
  if (!flowStart || !screen) return null;

  const transition = state.transition;
  const progress = transition ? transitionProgress(transition, now) : 1;
  const outgoing =
    transition?.target === 'screen' && transition.fromScreenId !== null
      ? scene.getNode(transition.fromScreenId)
      : undefined;

  const size = sizeOf(screen);
  const outgoingSize = outgoing && sizeOf(outgoing);
  const stage: PrototypeStageRect = {
    x: flowStart.components.transform.x,
    y: flowStart.components.transform.y,
    width: Math.max(size.width, outgoingSize?.width ?? 0),
    height: Math.max(size.height, outgoingSize?.height ?? 0),
  };

  const layers: PrototypeStageLayer[] = [];
  const screenTransition = transition?.target === 'screen' ? transition : null;
  if (outgoing && screenTransition?.reverse) {
    layers.push(
      ...reversedScreens(
        screenTransition,
        progress,
        stage,
        outgoing.id,
        screen.id,
      ),
    );
  } else if (outgoing && screenTransition) {
    const [vx, vy] = DIRECTION_VECTOR[screenTransition.direction];
    const away =
      screenTransition.kind === 'push'
        ? {
            x: 0 - vx * progress * stage.width,
            y: 0 - vy * progress * stage.height,
          }
        : { x: 0, y: 0 };
    layers.push({ kind: 'node', id: outgoing.id, ...away, opacity: 1 });
  }
  if (!(outgoing && screenTransition?.reverse))
    layers.push({
      kind: 'node',
      id: screen.id,
      ...incoming(screenTransition, progress, stage, { x: 0, y: 0 }),
    });

  for (const overlay of state.overlays) {
    const node = scene.getNode(overlay.frameId);
    if (!node) continue;
    const own =
      transition?.target === 'overlay' && transition.seq === overlay.seq
        ? transition
        : null;
    const { width, height } = sizeOf(node);
    const x = (stage.width - width) / 2;
    const y =
      overlay.position === 'top'
        ? 0
        : overlay.position === 'bottom'
          ? stage.height - height
          : (stage.height - height) / 2;
    layers.push({
      kind: 'scrim',
      key: `scrim-${overlay.seq}`,
      opacity: own ? progress : 1,
    });
    layers.push({
      kind: 'node',
      id: node.id,
      ...incoming(own, progress, stage, { x, y }),
    });
  }
  return { stage, layers };
}

/** Eased progress of a transition at `now`, 0..1. */
export function transitionProgress(
  transition: PrototypeActiveTransition,
  now: number,
): number {
  const linear = (now - transition.startedAt) / transition.durationMs;
  return easeProgress(transition.easing, linear);
}

const OPPOSITE: Record<PrototypeDirection, PrototypeDirection> = {
  left: 'right',
  right: 'left',
  up: 'down',
  down: 'up',
};

/**
 * A screen transition played backwards (`back`): the screen going out
 * (`leavingId`) leaves exactly the way it came in, over the screen it returns
 * to (`returningId`), which waits at rest underneath. A push has no "under":
 * both screens move together, so it is the same push the other way round.
 */
function reversedScreens(
  transition: PrototypeActiveTransition,
  progress: number,
  stage: PrototypeStageRect,
  leavingId: string,
  returningId: string,
): PrototypeStageNodeLayer[] {
  if (transition.kind === 'push') {
    const pushBack = {
      ...transition,
      direction: OPPOSITE[transition.direction],
    };
    const [vx, vy] = DIRECTION_VECTOR[pushBack.direction];
    return [
      {
        kind: 'node',
        id: leavingId,
        x: 0 - vx * progress * stage.width,
        y: 0 - vy * progress * stage.height,
        opacity: 1,
      },
      {
        kind: 'node',
        id: returningId,
        ...incoming(pushBack, progress, stage, { x: 0, y: 0 }),
      },
    ];
  }
  return [
    { kind: 'node', id: returningId, x: 0, y: 0, opacity: 1 },
    {
      kind: 'node',
      id: leavingId,
      ...incoming(transition, 1 - progress, stage, { x: 0, y: 0 }),
    },
  ];
}

function incoming(
  transition: PrototypeActiveTransition | null,
  progress: number,
  stage: PrototypeStageRect,
  at: { readonly x: number; readonly y: number },
): { x: number; y: number; opacity: number } {
  if (!transition) return { ...at, opacity: 1 };
  if (transition.kind === 'dissolve') return { ...at, opacity: progress };
  const [vx, vy] = DIRECTION_VECTOR[transition.direction];
  const remaining = 1 - progress;
  return {
    x: at.x + vx * remaining * stage.width,
    y: at.y + vy * remaining * stage.height,
    opacity: 1,
  };
}
