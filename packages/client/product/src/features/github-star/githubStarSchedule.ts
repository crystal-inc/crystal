import type { UsageMilestones } from '@/shared/usage-milestones/usageMilestones';

/** Where the prompt stands on this device. `shown` counts every time it appeared. */
export interface StarPromptState {
  readonly shown: number;
  readonly starred: boolean;
  /** When a closed prompt may come back; `null` while none is scheduled. */
  readonly nextAt: number | null;
}

export const STAR_PROMPT_INITIAL: StarPromptState = {
  shown: 0,
  starred: false,
  nextAt: null,
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** First ask: an hour of active use and at least one finished agent generation. */
export const STAR_PROMPT_MIN_ACTIVE_MS = HOUR_MS;
export const STAR_PROMPT_MIN_GENERATIONS = 1;
/** After a close: once more two days later, a last time a month after that. */
const REMINDER_DELAYS_MS = [2 * DAY_MS, 30 * DAY_MS] as const;
export const STAR_PROMPT_MAX_SHOWS = REMINDER_DELAYS_MS.length + 1;

export const STAR_PROMPT_MESSAGES = [
  'Enjoying Crystal? It’s open source. If it helped today, a GitHub star helps other designers find it.',
  'Still enjoying Crystal? A GitHub star takes a second and helps other designers find it.',
  'Last nudge, promise. If Crystal earned it, a GitHub star helps it grow.',
] as const;

export function starPromptDue(
  state: StarPromptState,
  usage: UsageMilestones,
  now: number,
): boolean {
  if (state.starred || state.shown >= STAR_PROMPT_MAX_SHOWS) return false;
  if (state.shown === 0)
    return (
      usage.activeMs >= STAR_PROMPT_MIN_ACTIVE_MS &&
      usage.agentGenerations >= STAR_PROMPT_MIN_GENERATIONS
    );
  return state.nextAt !== null && now >= state.nextAt;
}

/** Shown counts at once: leaving without closing it never brings it back by itself. */
export function afterShown(state: StarPromptState): StarPromptState {
  return { ...state, shown: state.shown + 1, nextAt: null };
}

export function afterClosed(
  state: StarPromptState,
  now: number,
): StarPromptState {
  const delay = REMINDER_DELAYS_MS[state.shown - 1];
  return { ...state, nextAt: delay === undefined ? null : now + delay };
}

export function afterStarred(state: StarPromptState): StarPromptState {
  return { ...state, starred: true, nextAt: null };
}

export function starPromptMessage(shown: number): string {
  return STAR_PROMPT_MESSAGES[
    Math.min(Math.max(shown, 1), STAR_PROMPT_MESSAGES.length) - 1
  ]!;
}
