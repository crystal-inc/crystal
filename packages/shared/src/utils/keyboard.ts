/**
 * The one keyboard shortcut matcher: layout-respecting, IME-safe key matching
 * plus the platform modifier rule.
 *
 * `ctrl` in a shortcut means the PRIMARY modifier: Cmd on Apple platforms,
 * Ctrl everywhere else (the same rule as `normalizeCanvasModifiers().primary`
 * and ProseMirror's `Mod-`). On a Mac, physical Control is therefore NOT Cmd:
 * it stays free for its own meanings (Control+C samples a colour).
 *
 *   if (isKey(e, ['delete', 'backspace'])) remove();
 *   if (matchesShortcut(e, { key: 's', modifiers: ['ctrl'] })) save();
 */
import { isApplePlatformUA, type ModifierState } from './modifiers';

export type ModifierKey = 'ctrl' | 'shift' | 'alt';

/** A key plus the modifiers that must be held, and no others. */
export interface KeyCombo {
  key: string;
  modifiers?: readonly ModifierKey[];
}

/** The fields key matching reads: a `KeyboardEvent`, or a forwarded key. */
export type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'isComposing'> &
  ModifierState;

const currentUserAgent = () => globalThis.navigator?.userAgent ?? '';

/**
 * Returns both forms of the pressed key, lowercased.
 * On macOS, Alt changes `e.key` to a special character (e.g. ⌥+K → 'ż'),
 * so `codeKey` is derived from the physical key (`e.code`) as well.
 */
function normalizeKey(e: Pick<KeyboardEvent, 'key' | 'code'>): {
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
 * The candidate key the event pressed, or null.
 *
 *   1. IME composition (partial CJK input) never matches.
 *   2. `e.key` wins, so the letter a person TYPES triggers the shortcut on
 *      AZERTY, Dvorak or QWERTZ. It is lowercased, so Shift+Z is still 'z'.
 *   3. Only when `e.key` is transformed (not a plain single alphanumeric:
 *      macOS ⌥K → 'ż', Shift+1 → '!', dead keys) does the physical key
 *      (`e.code`) decide. A French user pressing A never matches 'q'.
 */
export function matchKey(
  e: Pick<KeyLike, 'key' | 'code' | 'isComposing'>,
  candidates: readonly string[],
): string | null {
  if (e.isComposing) return null;
  const { pressedKey, codeKey } = normalizeKey(e);
  if (candidates.includes(pressedKey)) return pressedKey;
  const isPlainAlphanumeric = /^[a-z0-9]$/.test(pressedKey);
  if (!isPlainAlphanumeric && candidates.includes(codeKey)) return codeKey;
  return null;
}

/** Whether the primary modifier (Cmd on Apple, Ctrl elsewhere) is held. */
export function hasPrimaryModifier(
  e: Pick<ModifierState, 'metaKey' | 'ctrlKey'>,
  userAgent: string = currentUserAgent(),
): boolean {
  return isApplePlatformUA(userAgent) ? e.metaKey : e.ctrlKey;
}

/**
 * Whether exactly `modifiers` are held. The other platform key (Control on
 * Apple, Meta elsewhere) is never part of a shortcut, so holding it fails the
 * match.
 */
export function matchesModifiers(
  e: ModifierState,
  modifiers: readonly ModifierKey[] = [],
  userAgent: string = currentUserAgent(),
): boolean {
  const apple = isApplePlatformUA(userAgent);
  const primary = apple ? e.metaKey : e.ctrlKey;
  const other = apple ? e.ctrlKey : e.metaKey;
  return (
    !other &&
    primary === modifiers.includes('ctrl') &&
    e.shiftKey === modifiers.includes('shift') &&
    e.altKey === modifiers.includes('alt')
  );
}

/** True if the event presses `combo.key` with exactly `combo.modifiers` held. */
export function matchesShortcut(
  e: KeyLike,
  combo: KeyCombo,
  userAgent?: string,
): boolean {
  return (
    matchKey(e, [combo.key]) !== null &&
    matchesModifiers(e, combo.modifiers, userAgent)
  );
}

/**
 * True if the event matches any of the given names.
 *
 *   - Key names ('escape', 'enter', 'space', 'z') match like `matchKey`.
 *   - Modifier names (`ModifierKey`) check the HELD state, with `ctrl` meaning
 *     the primary modifier, so `isKey(e, 'z') && isKey(e, 'ctrl')` reads
 *     "Z pressed while Cmd/Ctrl is held".
 */
export function isKey(e: KeyLike, keys: string | readonly string[]): boolean {
  if (e.isComposing) return false;
  const candidates: readonly string[] =
    typeof keys === 'string' ? [keys] : keys;
  if (candidates.includes('ctrl') && hasPrimaryModifier(e)) return true;
  if (candidates.includes('shift') && e.shiftKey) return true;
  if (candidates.includes('alt') && e.altKey) return true;
  return matchKey(e, candidates) !== null;
}

/**
 * True when the event is the press OR release of a modifier KEY itself, keyed
 * on `e.key` rather than the held state: on a Shift/Alt keyup the matching
 * flag is already false, so a held-state check misses the release. Lets a
 * gesture recompute the instant a modifier changes, without the pointer moving.
 */
export function isModifierKeyEvent(e: Pick<KeyboardEvent, 'key'>): boolean {
  return (
    e.key === 'Shift' ||
    e.key === 'Alt' ||
    e.key === 'Meta' ||
    e.key === 'Control'
  );
}
