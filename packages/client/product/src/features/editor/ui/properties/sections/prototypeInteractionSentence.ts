import {
  DEFAULT_PROTOTYPE_DIRECTION,
  type PrototypeDirection,
  type PrototypeInteraction,
  type PrototypeTransition,
  type PrototypeTransitionKind,
  type PrototypeTrigger,
} from '@repo/engine/nodes';
import type { PrototypeScreen } from '@/features/editor/core/operations/prototype/prototypeScreens';

/** What a collapsed interaction row says: trigger · where it leads · how it arrives. */
export interface PrototypeInteractionSentence {
  /** `On click`, `After 2 s`. */
  readonly trigger: string;
  /** `Detail`, `Overlay · Sheet`, `Back`, `Close overlay`, `Missing frame`. */
  readonly target: string;
  /** `Push ←`, `Dissolve`; `null` for an instant change or an action without one. */
  readonly animation: string | null;
  /** The destination screen is gone. */
  readonly broken: boolean;
  /** The whole sentence, as an accessible name. */
  readonly label: string;
}

export const TRANSITION_LABELS: Record<PrototypeTransitionKind, string> = {
  instant: 'Instant',
  dissolve: 'Dissolve',
  'slide-in': 'Slide in',
  push: 'Push',
};

/** Which way the incoming screen MOVES, for a direction it enters FROM. */
export const DIRECTION_ARROWS: Record<PrototypeDirection, string> = {
  left: '→',
  right: '←',
  up: '↓',
  down: '↑',
};

export const DIRECTION_LABELS: Record<PrototypeDirection, string> = {
  left: 'From left',
  right: 'From right',
  up: 'From top',
  down: 'From bottom',
};

/** `800 ms` under a second, `2 s` / `1.5 s` from there. */
export function formatPrototypeDelay(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  return `${Number((ms / 1000).toFixed(2))} s`;
}

export function prototypeTriggerText(trigger: PrototypeTrigger): string {
  return trigger.kind === 'click'
    ? 'On click'
    : `After ${formatPrototypeDelay(trigger.delayMs)}`;
}

/** `Push ←`, `Dissolve`, or `null` for an instant change. */
export function prototypeTransitionText(
  transition: PrototypeTransition,
): string | null {
  if (transition.kind === 'instant') return null;
  const label = TRANSITION_LABELS[transition.kind];
  if (transition.kind !== 'slide-in' && transition.kind !== 'push')
    return label;
  return `${label} ${DIRECTION_ARROWS[transition.direction ?? DEFAULT_PROTOTYPE_DIRECTION]}`;
}

/** One interaction in words, as its collapsed row reads it. */
export function prototypeInteractionSentence(
  interaction: PrototypeInteraction,
  screens: readonly PrototypeScreen[],
): PrototypeInteractionSentence {
  const trigger = prototypeTriggerText(interaction.trigger);
  const { action } = interaction;
  let target: string;
  let animation: string | null = null;
  let broken = false;
  switch (action.kind) {
    case 'back':
      target = 'Back';
      break;
    case 'close-overlay':
      target = 'Close overlay';
      break;
    case 'navigate':
    case 'open-overlay': {
      const screen = screens.find(({ id }) => id === action.frameId);
      broken = screen === undefined;
      const name = screen?.name ?? 'Missing frame';
      target = action.kind === 'open-overlay' ? `Overlay · ${name}` : name;
      animation = prototypeTransitionText(action.transition);
      break;
    }
  }
  return {
    trigger,
    target,
    animation,
    broken,
    label: `${trigger} → ${target}${animation ? `, ${animation}` : ''}`,
  };
}
