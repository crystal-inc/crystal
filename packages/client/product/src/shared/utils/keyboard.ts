/**
 * The editor's shortcut vocabulary as a person reads it: platform symbols and
 * `formatShortcutKeys`. Matching a key event lives in `@repo/shared`
 * (`matchesShortcut`, `isKey`), where `ctrl` means Cmd on Apple, Ctrl elsewhere.
 */

import { isApplePlatformUA } from '@repo/shared';

/** Whether THIS session speaks Apple's shortcut vocabulary (⌘/⌥). */
export const isApplePlatform = isApplePlatformUA(navigator.userAgent);

/** Symbol for the "primary" modifier: Cmd on Apple, Ctrl elsewhere. */
export function modKeySymbol(userAgent = navigator.userAgent): string {
  return isApplePlatformUA(userAgent) ? '⌘' : 'Ctrl';
}

export const MOD_KEY_SYMBOL = modKeySymbol();

/** Symbol for the Alt/Option modifier. */
export const ALT_KEY_SYMBOL = isApplePlatform ? '⌥' : 'Alt';

const KEY_SYMBOLS: Record<string, string> = {
  ctrl: MOD_KEY_SYMBOL,
  shift: '⇧',
  alt: ALT_KEY_SYMBOL,
  backspace: isApplePlatform ? '⌫' : 'Backspace',
};

/**
 * A `SHORTCUT_KEYS` key list as a person reads it: `['ctrl','alt','B']` → `⌘⌥B`
 * on Apple, `Ctrl+Alt+B` elsewhere. Lives beside the platform symbols it is made
 * of, so the toolbar badge and the instance menu print the same shortcut the
 * same way.
 *
 * The separator follows the vocabulary: Apple's glyphs are read as one token and
 * run together, while spelled-out modifier names need something between them or
 * `Ctrl` and `Alt` fuse into a word.
 */
export function formatShortcutKeys(keys: readonly string[]): string {
  return keys
    .map((key) => KEY_SYMBOLS[key.toLowerCase()] ?? key.toUpperCase())
    .join(isApplePlatform ? '' : '+');
}
