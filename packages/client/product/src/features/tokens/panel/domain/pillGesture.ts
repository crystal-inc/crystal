/** A click edits. ⌘/Ctrl + click applies an available token to the selection. */
export type PillGesture = 'apply' | 'edit';

export interface PillPressInput {
  readonly hasSelection: boolean;
  readonly applicable: boolean;
  /** ⌘ (macOS) or Ctrl held. */
  readonly modifier: boolean;
}

export function resolvePillPress(input: PillPressInput): PillGesture {
  return input.modifier && input.hasSelection && input.applicable
    ? 'apply'
    : 'edit';
}
