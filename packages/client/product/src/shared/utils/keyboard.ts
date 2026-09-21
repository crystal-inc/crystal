/**
 * Generic keyboard utilities — macOS Alt normalization, IME-safe key matching,
 * layout-respecting fallback, shortcut matching. No feature dependencies.
 *
 * Single key check:
 *   if (isKey(e, 'escape')) { close(); }
 *   if (isKey(e, ['delete', 'backspace'])) { remove(); }
 *
 * Key + modifier combo:
 *   const SAVE: KeyCombo = { key: 's', modifiers: ['ctrl'] };
 *   if (matchesShortcut(e, SAVE)) { save(); }
 *
 * Array of combos (e.g. tool shortcuts):
 *   const match = shortcuts.find((s) => matchesShortcut(e, s));
 *
 * `ctrl` modifier means Cmd on macOS, Ctrl on Windows/Linux.
 */

export type ModifierKey = 'ctrl' | 'shift' | 'alt';

/** Minimal key+modifier shape. Feature-specific shortcut types can extend this. */
export interface KeyCombo {
  key: string;
  modifiers?: ModifierKey[];
}

/**
 * Whether the shortcut vocabulary is Apple's (⌘/⌥) rather than Ctrl/Alt.
 *
 * The ONE place this is decided. `navigator.platform` is deprecated, so this
 * reads the user agent — good enough for picking a glyph, and deliberately NOT
 * the same question as "which OS is this shell built for", which only the
 * native host can answer (see `apps/native/src/host/nativePlatformClass.ts`).
 */
export function isApplePlatformUA(userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/.test(userAgent);
}

export const isApplePlatform = isApplePlatformUA(navigator.userAgent);

/** Symbol for the "primary" modifier — Cmd on Apple, Ctrl elsewhere. */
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
 * A `SHORTCUT_KEYS` key list as a person reads it — `['ctrl','alt','B']` → `⌘⌥B`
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

/**
 * Tag names that can own text-entry or keyboard-editing semantics. INPUT is
 * refined by type below: a checkbox keeps focus after a click, but it is not a
 * text editor and must not swallow global Undo/Duplicate/tool shortcuts.
 */
export const TYPING_TAGS = ['INPUT', 'TEXTAREA', 'SELECT'] as const;
export type TypingTag = (typeof TYPING_TAGS)[number];

const NON_TYPING_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/**
 * Returns `true` when the active element is a text-entry field — used by
 * keyboard shortcut handlers to bail out so the user can type freely.
 * Detects text-editing INPUT types, TEXTAREA / SELECT, and any
 * `contentEditable` element. Non-text INPUT controls deliberately remain in
 * the global-shortcut scope after they are clicked.
 */
export function isTypingInInput(
  target: EventTarget | null = document.activeElement,
): boolean {
  const el = target as Element | null;
  if (!el || !('tagName' in el)) return false;
  if (el.tagName === 'INPUT') {
    const type = (el as HTMLInputElement).type.toLowerCase();
    return !NON_TYPING_INPUT_TYPES.has(type);
  }
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  return (el as HTMLElement).isContentEditable === true;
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
 * True if the event's pressed key matches any of the given key names.
 * Handles macOS Alt transformation, Shift+digit, dead keys, and IME
 * composition — without breaking non-QWERTY layouts (AZERTY, Dvorak).
 */
export function isKey(e: KeyboardEvent, keys: string | string[]): boolean {
  if (e.isComposing) return false;
  const candidates = Array.isArray(keys) ? keys : [keys];
  const { pressedKey, codeKey } = normalizeKey(e);
  if (candidates.includes(pressedKey)) return true;
  const isPlainAlphanumeric = /^[a-z0-9]$/.test(pressedKey);
  return !isPlainAlphanumeric && candidates.includes(codeKey);
}

/**
 * True if a keyboard event matches a key+modifier combo.
 * `ctrl` means Cmd on Mac, Ctrl on Windows/Linux.
 * Accepts any object satisfying `KeyCombo` — the editor's `Shortcut`
 * interface extends it, so existing shortcut arrays work directly.
 */
export function matchesShortcut(e: KeyboardEvent, combo: KeyCombo): boolean {
  if (e.isComposing) return false;
  const { pressedKey, codeKey } = normalizeKey(e);
  const isPlainAlphanumeric = /^[a-z0-9]$/.test(pressedKey);
  const keyMatches =
    pressedKey === combo.key || (!isPlainAlphanumeric && codeKey === combo.key);
  if (!keyMatches) return false;
  const modifiers = combo.modifiers ?? [];
  const ctrlPressed = isApplePlatform ? e.metaKey : e.ctrlKey;
  if (ctrlPressed !== modifiers.includes('ctrl')) return false;
  if (e.shiftKey !== modifiers.includes('shift')) return false;
  if (e.altKey !== modifiers.includes('alt')) return false;
  return true;
}
