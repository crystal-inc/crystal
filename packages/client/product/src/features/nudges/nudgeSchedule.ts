import type { NudgeContext, NudgeDefinition, NudgeState } from './nudge.types';

export const NUDGE_INITIAL: NudgeState = {
  shown: 0,
  done: false,
  nextAt: null,
};

export function nudgeDue(
  nudge: NudgeDefinition,
  state: NudgeState,
  context: NudgeContext,
): boolean {
  if (state.done || state.shown > nudge.reminders.length) return false;
  if (state.shown === 0) return nudge.ready(context);
  return state.nextAt !== null && context.now >= state.nextAt;
}

/** Shown counts at once: quitting the app with it open never brings it back by itself. */
export function afterShown(state: NudgeState): NudgeState {
  return { ...state, shown: state.shown + 1, nextAt: null };
}

export function afterClosed(
  nudge: NudgeDefinition,
  state: NudgeState,
  now: number,
): NudgeState {
  const delay = nudge.reminders[state.shown - 1];
  return { ...state, nextAt: delay === undefined ? null : now + delay };
}

export function afterActed(state: NudgeState): NudgeState {
  return { ...state, done: true, nextAt: null };
}

export function nudgeMessage(nudge: NudgeDefinition, shown: number): string {
  const index = Math.min(Math.max(shown, 1), nudge.messages.length) - 1;
  return nudge.messages[index] ?? '';
}
