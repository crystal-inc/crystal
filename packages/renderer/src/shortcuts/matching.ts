import { hasMod } from '@repo/shared';

interface Modifiers {
  mod: boolean;
  alt: boolean;
  shift: boolean;
}

export type ModifierKey = 'mod' | 'alt' | 'shift';

export function matchesModifiers(
  e: KeyboardEvent,
  modifiers?: ModifierKey[],
): boolean {
  const required: Modifiers = { mod: false, alt: false, shift: false };
  for (const m of modifiers ?? []) required[m] = true;
  return (
    hasMod(e) === required.mod &&
    e.altKey === required.alt &&
    e.shiftKey === required.shift
  );
}

/**
 * Returns both forms of the pressed key.
 * On macOS, Alt changes `e.key` to a special character (e.g. ⌥+K → 'ż'),
 * so we also expose `codeKey` derived from the physical key (`e.code`).
 */
export function normalizeKey(e: KeyboardEvent): {
  pressedKey: string;
  codeKey: string;
} {
  const pressedKey = e.key.toLowerCase();
  const codeKey = (e.code ?? '')
    .replace(/^Key/, '')
    .replace(/^Digit/, '')
    .toLowerCase();
  return { pressedKey, codeKey };
}

/**
 * Given a list of candidate keys, returns the one that matches the event —
 * or null if none match.
 *
 * Matching strategy:
 *   1. Ignore IME composition events (partial CJK input, `e.key === 'Process'`).
 *   2. Prefer `pressedKey` (derived from `e.key`) — this respects keyboard
 *      layouts (AZERTY, Dvorak, QWERTZ). Users expect the letter they *type*
 *      to trigger the shortcut, not the physical key position.
 *   3. If `pressedKey` looks *transformed* — i.e. it's not a plain single
 *      alphanumeric character — fall back to `codeKey` (the physical key).
 *      This single rule handles several cases at once:
 *        - macOS Alt:   ⌥K → 'ż'        → fallback to 'k'
 *        - Shift+digit: Shift+1 → '!'   → fallback to '1'
 *        - Dead keys:   ^ → 'Dead'      → fallback to physical key
 *        - Empty/odd events → safe fallback
 *      Plain-letter keys on non-QWERTY layouts do NOT trigger the fallback,
 *      so a French user pressing A never wrongly matches a 'q' shortcut.
 */
export function matchShortcutKey(
  e: KeyboardEvent,
  candidates: string[],
): string | null {
  if (e.isComposing) return null;
  const { pressedKey, codeKey } = normalizeKey(e);
  if (candidates.includes(pressedKey)) return pressedKey;
  const isPlainAlphanumeric = /^[a-z0-9]$/.test(pressedKey);
  if (!isPlainAlphanumeric && candidates.includes(codeKey)) return codeKey;
  return null;
}

/**
 * True when the event is the press OR release of a modifier KEY itself
 * (Shift / Alt / Meta / Control), keyed on the physical key — NOT on the held
 * modifier state. Needed for live mid-gesture recompute: on a Shift/Alt KEYUP
 * the corresponding `e.shiftKey`/`e.altKey` flag is already `false`, so a
 * held-state check (`isKey(e, 'shift')`) misses the release. Matching `e.key`
 * catches both edges so a gesture can recompute the instant the modifier
 * changes, without the pointer moving (the snap-without-moving behavior).
 */
export function isModifierKeyEvent(e: KeyboardEvent): boolean {
  return (
    e.key === 'Shift' ||
    e.key === 'Alt' ||
    e.key === 'Meta' ||
    e.key === 'Control'
  );
}

/**
 * Unified key/modifier check — true if the event matches any of the given names.
 *
 * Accepts two kinds of names:
 *   - **Key names**: lowercase key strings like 'escape', 'enter', 'space', 'z'.
 *     Matches against `e.key`/`e.code` via the same rules as `matchShortcutKey`
 *     (layout-respecting, macOS Alt fallback, IME-safe).
 *   - **Modifier aliases**: `'mod'` / `'ctrl'` / `'meta'` / `'cmd'` all mean
 *     "Cmd on macOS, Ctrl on Windows/Linux" (checks `hasMod`). `'shift'` checks
 *     `e.shiftKey`. `'alt'` / `'option'` checks `e.altKey`.
 *
 * Modifier aliases check the *held* state, not the pressed key — so
 * `isKey(e, 'ctrl')` is true while Ctrl is held even if the triggering key is
 * something else (e.g. during a Ctrl+Z event). Compose with `&&` for
 * "key pressed AND modifier held" checks:
 *
 *   if (isKey(e, 'z') && isKey(e, 'ctrl')) { undo(); }
 *
 * Array form ORs the candidates (useful for e.g. `['delete', 'backspace']`).
 */
export function isKey(e: KeyboardEvent, keys: string | string[]): boolean {
  if (e.isComposing) return false;
  const candidates = Array.isArray(keys) ? keys : [keys];

  // First pass: resolve any modifier aliases against held state.
  for (const k of candidates) {
    if (k === 'mod' || k === 'ctrl' || k === 'meta' || k === 'cmd') {
      if (hasMod(e)) return true;
    } else if (k === 'shift') {
      if (e.shiftKey) return true;
    } else if (k === 'alt' || k === 'option') {
      if (e.altKey) return true;
    }
  }

  // Second pass: match actual key candidates against e.key / e.code.
  const keyCandidates = candidates.filter(
    (k) =>
      k !== 'mod' &&
      k !== 'ctrl' &&
      k !== 'meta' &&
      k !== 'cmd' &&
      k !== 'shift' &&
      k !== 'alt' &&
      k !== 'option',
  );
  if (keyCandidates.length === 0) return false;
  return matchShortcutKey(e, keyCandidates) !== null;
}
