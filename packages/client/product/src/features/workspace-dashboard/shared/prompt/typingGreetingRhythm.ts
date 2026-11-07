/** Each phrase finishes the greeting ("Hi Filip, …"), so they are written lower-case. */
export const GREETING_PHRASES = [
  'what are we designing today?',
  'got a screen in mind?',
  'which idea gets a canvas today?',
  'ready to sketch something new?',
  'what should we build first?',
] as const;

/**
 * The greeting is ambience: a phrase rests for a long while and changes briefly. Most of the time
 * the heading is simply a sentence.
 */
export const GREETING_TIMING = {
  /** How long a finished phrase rests before it is erased. */
  holdMs: 11000,
  /** The pause between an erased phrase and the first letter of the next. */
  gapMs: 650,
} as const;

const TYPE_BASE_MS = 74;
const TYPE_JITTER_MS = 22;
const AFTER_SPACE_MS = 70;
const AFTER_COMMA_MS = 220;
const ERASE_FIRST_MS = 200;
const ERASE_MIN_MS = 55;
const ERASE_ACCELERATION = 0.88;

/**
 * The wait before letter `index` of `phrase` appears. People do not type on a metronome: each
 * keystroke varies a little (the same way every time, so the rhythm is stable and testable), a
 * new word starts a beat later and punctuation later still.
 */
export function typingDelay(phrase: string, index: number): number {
  const seed = ((index + 1) * 2654435761 + phrase.length * 97) % 1000;
  const jitter = (seed / 1000 - 0.5) * 2 * TYPE_JITTER_MS;
  const previous = phrase[index - 1];
  const pause =
    previous === ' ' ? AFTER_SPACE_MS : previous === ',' ? AFTER_COMMA_MS : 0;
  return Math.round(TYPE_BASE_MS + jitter + pause);
}

/** The wait after the `erased`-th letter goes: a held backspace, slow at first, then quick. */
export function erasingDelay(erased: number): number {
  return Math.max(
    ERASE_MIN_MS,
    Math.round(ERASE_FIRST_MS * ERASE_ACCELERATION ** erased),
  );
}
