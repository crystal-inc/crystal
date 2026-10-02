/** What a plain or ⌘/Ctrl click on a pill does. Double-click is always 'edit'. */
export type PillGesture = 'apply' | 'edit' | 'none';

export interface PillPressInput {
  readonly hasSelection: boolean;
  readonly applicable: boolean;
  /** ⌘ (macOS) or Ctrl held. */
  readonly modifier: boolean;
}

export function resolvePillPress(input: PillPressInput): PillGesture {
  if (input.modifier || !input.hasSelection) return 'edit';
  return input.applicable ? 'apply' : 'none';
}
