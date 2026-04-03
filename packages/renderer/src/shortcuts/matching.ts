interface Modifiers {
  mod: boolean;
  alt: boolean;
  shift: boolean;
}

export type ModifierKey = 'mod' | 'alt' | 'shift';

export function matchesModifiers(e: KeyboardEvent, modifiers?: ModifierKey[]): boolean {
  const required: Modifiers = { mod: false, alt: false, shift: false };
  for (const m of modifiers ?? []) required[m] = true;
  const modPressed = e.metaKey || e.ctrlKey;
  return modPressed === required.mod && e.altKey === required.alt && e.shiftKey === required.shift;
}
