import type { OperationResult } from '@repo/workspace/operations';
import {
  DEFAULT_PROTOTYPE_TRANSITION,
  MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
  type PrototypeAction,
  type PrototypeInteraction,
} from '@repo/engine/nodes';
import { getNodeWorldCornerBounds } from '@repo/engine/geometry';
import { generateId } from '@repo/shared';
import type { SceneGraphLike } from '@repo/engine/scene';
import type { WorkspaceSceneContext } from '@/features/editor/core/workspace/workspaceSceneContext';
import { withPrototypeInteractionAdded } from './prototypeInteractionList';
import {
  isPrototypeScreen,
  prototypeOf,
  rootOf,
} from '@/features/editor/core/prototype/prototypeTypes';
import { listPrototypeFlows } from '@/features/editor/core/prototype/prototypeFlow';
import { nextPrototypeFlowName } from './nextPrototypeFlowName';
import {
  canEditPrototypeOnCanvas,
  commitPrototypeWrites,
  PROTOTYPE_LABEL,
  prototypeEditFailure,
  type PrototypeNodeWrite,
} from './commitPrototype';

/** What a connection drawn on the canvas leads to. */
export type PrototypeConnectInput =
  | {
      readonly sourceId: string;
      /** The screen it was dropped on. */
      readonly targetFrameId: string;
      /** Open the screen as a centred overlay whatever its size (Alt held). */
      readonly forceOverlay?: boolean;
    }
  | {
      readonly sourceId: string;
      /** Dropped on empty canvas and chosen from the menu there. */
      readonly localAction: 'back' | 'close-overlay';
    };

export interface PrototypeConnectResult {
  readonly interactionId: string;
  readonly action: PrototypeAction['kind'];
  /** The screen this connection made the page's first flow start, if any. */
  readonly flowStartId: string | null;
}

/** A target lower than this share of the source screen opens as an overlay. */
const OVERLAY_HEIGHT_RATIO = 0.7;
/** Widths within this many units count as the same (a bottom sheet). */
const SAME_WIDTH_TOLERANCE = 4;

/**
 * What dropping a connection on `targetFrameId` does. A screen clearly smaller
 * than the one the source sits on — lower than 70 % of it and no wider — opens
 * as an overlay: at the bottom when it is as wide as the screen (a bottom
 * sheet), centred otherwise. Anything else navigates. `forceOverlay` opens a
 * centred overlay. Both close on a click outside them.
 */
export function connectionActionFor(
  graph: SceneGraphLike,
  sourceId: string,
  targetFrameId: string,
  forceOverlay = false,
): PrototypeAction {
  const transition = DEFAULT_PROTOTYPE_TRANSITION;
  const overlay = (position: 'center' | 'bottom'): PrototypeAction => ({
    kind: 'open-overlay',
    frameId: targetFrameId,
    position,
    closeOnOutsideClick: true,
    transition,
  });
  if (forceOverlay) return overlay('center');
  const screenId = rootOf(graph, sourceId);
  const screen =
    screenId !== null &&
    screenId !== targetFrameId &&
    isPrototypeScreen(graph.getNode(screenId))
      ? getNodeWorldCornerBounds(graph, screenId)
      : null;
  const target = getNodeWorldCornerBounds(graph, targetFrameId);
  if (
    screen &&
    target &&
    target.height < screen.height * OVERLAY_HEIGHT_RATIO &&
    target.width <= screen.width + SAME_WIDTH_TOLERANCE
  ) {
    return overlay(
      Math.abs(target.width - screen.width) <= SAME_WIDTH_TOLERANCE
        ? 'bottom'
        : 'center',
    );
  }
  return { kind: 'navigate', frameId: targetFrameId, transition };
}

/**
 * The screen a new connection from `sourceId` makes a flow start: the screen
 * the source sits on, when the page has no flow yet and that screen can take
 * one. Without it Play on a fresh page would have nothing to start from.
 */
function automaticFlowStart(
  graph: SceneGraphLike,
  sourceId: string,
): string | null {
  if (listPrototypeFlows(graph).length > 0) return null;
  const screenId = rootOf(graph, sourceId);
  const screen = screenId === null ? undefined : graph.getNode(screenId);
  return screen &&
    isPrototypeScreen(screen) &&
    canEditPrototypeOnCanvas(graph, screen)
    ? screenId
    : null;
}

/**
 * What a connection drawn on the canvas creates, as ONE `Connect to frame`
 * undo step: a click on the source that navigates to the screen it was
 * dropped on, or opens it as an overlay (see {@link connectionActionFor}), or
 * — dropped on empty canvas — goes back or closes the overlay. A connection to
 * a screen on a page with no flow also makes the source's screen the start of
 * `Flow 1`, in the same step.
 */
export function connectPrototype(
  input: PrototypeConnectInput,
  context?: WorkspaceSceneContext,
): Promise<OperationResult<PrototypeConnectResult>> {
  return commitPrototypeWrites(PROTOTYPE_LABEL.connect, context, (graph) => {
    const source = graph.getNode(input.sourceId);
    if (!source) {
      return prototypeEditFailure(
        'missing-node',
        'Not connected: the layer no longer exists.',
      );
    }
    let action: PrototypeAction;
    if ('localAction' in input) {
      action = { kind: input.localAction };
    } else {
      if (
        input.targetFrameId === input.sourceId ||
        !isPrototypeScreen(graph.getNode(input.targetFrameId))
      ) {
        return prototypeEditFailure(
          'missing-frame',
          'Not connected: drop the connection on another top-level frame.',
        );
      }
      action = connectionActionFor(
        graph,
        input.sourceId,
        input.targetFrameId,
        input.forceOverlay,
      );
    }
    const interaction: PrototypeInteraction = {
      id: generateId(),
      trigger: { kind: 'click' },
      action,
    };
    const interactions = withPrototypeInteractionAdded(
      prototypeOf(source)?.interactions ?? [],
      interaction,
    );
    if (!interactions) {
      return prototypeEditFailure(
        'interaction-limit',
        `Not connected: a layer holds at most ${MAX_PROTOTYPE_INTERACTIONS_PER_NODE} interactions.`,
      );
    }
    const flowStartId =
      'localAction' in input ? null : automaticFlowStart(graph, input.sourceId);
    const flowStart =
      flowStartId === null
        ? undefined
        : {
            name: nextPrototypeFlowName(
              listPrototypeFlows(graph).map(({ name }) => name),
            ),
          };
    const writes: PrototypeNodeWrite[] =
      flowStartId === input.sourceId
        ? [{ nodeId: input.sourceId, interactions, flowStart }]
        : [
            { nodeId: input.sourceId, interactions },
            ...(flowStartId === null
              ? []
              : [{ nodeId: flowStartId, flowStart }]),
          ];
    return {
      ok: true,
      writes,
      data: { interactionId: interaction.id, action: action.kind, flowStartId },
    };
  });
}
