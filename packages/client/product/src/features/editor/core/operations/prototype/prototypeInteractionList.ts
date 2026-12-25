import { generateId } from '@repo/shared';
import {
  DEFAULT_PROTOTYPE_DIRECTION,
  DEFAULT_PROTOTYPE_TRANSITION,
  prototypeActionTarget,
  MAX_PROTOTYPE_DELAY_MS,
  MAX_PROTOTYPE_DURATION_MS,
  MAX_PROTOTYPE_FLOW_NAME_LENGTH,
  MAX_PROTOTYPE_INTERACTIONS_PER_NODE,
  type PrototypeAction,
  type PrototypeFlowStart,
  type PrototypeInteraction,
  type PrototypeOverlayPosition,
  type PrototypeTransition,
  type PrototypeTrigger,
} from '@repo/engine/nodes';

/** What an edit of one interaction may replace; its id is its identity. */
export interface PrototypeInteractionPatch {
  readonly trigger?: PrototypeTrigger;
  readonly action?: PrototypeAction;
}

export type PrototypeActionKind = PrototypeAction['kind'];
export type PrototypeTriggerKind = PrototypeTrigger['kind'];

/** How long a delay waits when it has just been chosen. */
const DEFAULT_PROTOTYPE_DELAY_MS = 800;

/** `previous` turned into a trigger of `kind`; one of that kind already is kept. */
export function prototypeTriggerOfKind(
  kind: PrototypeTriggerKind,
  previous: PrototypeTrigger,
): PrototypeTrigger {
  if (kind === previous.kind) return previous;
  return kind === 'after-delay'
    ? { kind, delayMs: DEFAULT_PROTOTYPE_DELAY_MS }
    : { kind };
}

/** Open `frameId` over the screen: closed by a click outside it, centred unless told otherwise. */
export function openOverlayAction(
  frameId: string,
  transition: PrototypeTransition = DEFAULT_PROTOTYPE_TRANSITION,
  position: PrototypeOverlayPosition = 'center',
): PrototypeAction {
  return {
    kind: 'open-overlay',
    frameId,
    transition,
    position,
    closeOnOutsideClick: true,
  };
}

/** A click that navigates to `frameId` with the default transition — what a drawn connection creates. */
export function createNavigateInteraction(
  frameId: string,
): PrototypeInteraction {
  return {
    id: generateId(),
    trigger: { kind: 'click' },
    action: {
      kind: 'navigate',
      frameId,
      transition: DEFAULT_PROTOTYPE_TRANSITION,
    },
  };
}

/**
 * The interaction the panel's + adds: a click navigating to `frameId`, or a
 * click going back when there is no frame to go to.
 */
export function createDefaultInteraction(
  frameId: string | null,
): PrototypeInteraction {
  return frameId === null
    ? { id: generateId(), trigger: { kind: 'click' }, action: { kind: 'back' } }
    : createNavigateInteraction(frameId);
}

/**
 * `previous` turned into an action of `kind`, keeping what both share: the
 * target frame and the transition. `null` when `kind` needs a frame and
 * neither `previous` nor `fallbackFrameId` names one.
 */
export function prototypeActionOfKind(
  kind: PrototypeActionKind,
  previous: PrototypeAction,
  fallbackFrameId: string | null,
): PrototypeAction | null {
  if (kind === previous.kind) return previous;
  if (kind === 'back' || kind === 'close-overlay') return { kind };
  const frameId = prototypeActionTarget(previous) ?? fallbackFrameId;
  if (frameId === null) return null;
  const transition =
    previous.kind === 'navigate' || previous.kind === 'open-overlay'
      ? previous.transition
      : DEFAULT_PROTOTYPE_TRANSITION;
  return kind === 'navigate'
    ? { kind, frameId, transition }
    : openOverlayAction(frameId, transition);
}

function clampWhole(value: number, max: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(max, Math.max(0, Math.round(value)));
}

/** A trigger with its delay held to the contract's range. */
export function normalizePrototypeTrigger(
  trigger: PrototypeTrigger,
): PrototypeTrigger {
  return trigger.kind === 'after-delay'
    ? {
        kind: 'after-delay',
        delayMs: clampWhole(trigger.delayMs, MAX_PROTOTYPE_DELAY_MS),
      }
    : trigger;
}

/**
 * A transition with its duration held to the contract's range; a direction
 * only where it means something (`slide-in` and `push`, defaulting to `DEFAULT_PROTOTYPE_DIRECTION`).
 */
export function normalizePrototypeTransition(
  transition: PrototypeTransition,
): PrototypeTransition {
  const base = {
    kind: transition.kind,
    durationMs: clampWhole(transition.durationMs, MAX_PROTOTYPE_DURATION_MS),
    easing: transition.easing,
  };
  return transition.kind === 'slide-in' || transition.kind === 'push'
    ? {
        ...base,
        direction: transition.direction ?? DEFAULT_PROTOTYPE_DIRECTION,
      }
    : base;
}

function normalizeAction(action: PrototypeAction): PrototypeAction {
  return action.kind === 'navigate' || action.kind === 'open-overlay'
    ? { ...action, transition: normalizePrototypeTransition(action.transition) }
    : action;
}

/** Append one interaction; `null` once the node holds the per-node maximum. */
export function withPrototypeInteractionAdded(
  interactions: readonly PrototypeInteraction[],
  interaction: PrototypeInteraction,
): readonly PrototypeInteraction[] | null {
  if (interactions.length >= MAX_PROTOTYPE_INTERACTIONS_PER_NODE) return null;
  return [...interactions, interaction];
}

/** Replace the trigger and/or action of `interactionId`; `null` when no interaction has that id. */
export function withPrototypeInteractionUpdated(
  interactions: readonly PrototypeInteraction[],
  interactionId: string,
  patch: PrototypeInteractionPatch,
): readonly PrototypeInteraction[] | null {
  const index = interactions.findIndex(({ id }) => id === interactionId);
  if (index < 0) return null;
  const current = interactions[index]!;
  const next: PrototypeInteraction = {
    id: current.id,
    trigger: normalizePrototypeTrigger(patch.trigger ?? current.trigger),
    action: normalizeAction(patch.action ?? current.action),
  };
  return interactions.map((interaction, i) =>
    i === index ? next : interaction,
  );
}

/** Drop `interactionId`; an unknown id leaves the list as it was. */
export function withPrototypeInteractionRemoved(
  interactions: readonly PrototypeInteraction[],
  interactionId: string,
): readonly PrototypeInteraction[] {
  return interactions.filter(({ id }) => id !== interactionId);
}

/** A flow start named `name`, trimmed and capped; `null` for a blank name. */
export function prototypeFlowStart(name: string): PrototypeFlowStart | null {
  const trimmed = name.trim().slice(0, MAX_PROTOTYPE_FLOW_NAME_LENGTH).trim();
  return trimmed === '' ? null : { name: trimmed };
}
