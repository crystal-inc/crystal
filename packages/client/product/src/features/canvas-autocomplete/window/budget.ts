export const WINDOW_TOKEN_BUDGET = 6000;
/** Provisional; the measurement script (Task 13) is what corrects it. */
export const CHARS_PER_TOKEN = 3.5;

export function windowMaxChars(tokens: number = WINDOW_TOKEN_BUDGET): number {
  return Math.floor(tokens * CHARS_PER_TOKEN);
}
