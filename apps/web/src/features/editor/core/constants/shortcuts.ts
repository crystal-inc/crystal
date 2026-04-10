import type { ToolId } from '@/features/editor/core/types/tools';
import { openImagePicker } from '@/features/editor/core/utils/imagePicker';

export type ModifierKey = 'ctrl' | 'shift' | 'alt';

export interface Shortcut {
  key: string;
  modifiers?: ModifierKey[];
  tool: ToolId;
  subTool?: string;
  onSelect?: () => void;
  action?: boolean;
}

export const SHORTCUTS: Shortcut[] = [
  { key: 'v', tool: 'move', subTool: 'move' },
  { key: 'h', tool: 'move', subTool: 'hand' },
  { key: 'f', tool: 'frame' },
  { key: 'r', tool: 'shapes', subTool: 'rectangle' },
  { key: 'o', tool: 'shapes', subTool: 'ellipse' },
  { key: 'l', tool: 'shapes', subTool: 'line' },
  { key: 't', tool: 'text' },
  { key: 'p', tool: 'pen', subTool: 'pen' },
  { key: 'p', modifiers: ['shift'], tool: 'pen', subTool: 'pencil' },
  { key: 'c', tool: 'comment' },
  { key: 'k', modifiers: ['ctrl', 'shift'], tool: 'shapes', subTool: 'image', onSelect: openImagePicker, action: true },
];

/** Shortcut display keys indexed by tool/subTool ID — e.g. SHORTCUT_KEYS['rectangle'] → ['R'] */
export const SHORTCUT_KEYS: Record<string, string[]> = Object.fromEntries(
  SHORTCUTS.map((s) => {
    const id = s.subTool ?? s.tool;
    const keys: string[] = [
      ...(s.modifiers ?? []),
      s.key.toUpperCase(),
    ];
    return [id, keys];
  }),
);

const isMac = navigator.platform.startsWith('Mac');

/**
 * Returns both forms of the pressed key.
 * On macOS, Alt changes `e.key` to a special character (e.g. ⌥+K → 'ż'),
 * so we also expose `codeKey` derived from the physical key (`e.code`).
 */
export function normalizeKey(e: KeyboardEvent): { pressedKey: string; codeKey: string } {
  const pressedKey = e.key.toLowerCase();
  const codeKey = (e.code ?? '').replace(/^Key/, '').replace(/^Digit/, '').toLowerCase();
  return { pressedKey, codeKey };
}

/**
 * Boolean wrapper — true if the event's pressed key matches any of the given
 * key names (lowercase, e.g. 'escape', 'z'). Use for one-off inline key checks
 * where you don't need the matched key value itself. Mirrors the `isKey` helper
 * in `@repo/renderer/shortcuts/matching` — each workspace owns its own copy per
 * the import-hygiene rule.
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
 * `ctrl` means Cmd on Mac and Ctrl on Windows/Linux.
 *
 * Key matching mirrors `matchShortcutKey` in `@repo/renderer/shortcuts/matching`:
 *   1. Skip IME composition.
 *   2. Prefer `pressedKey` (respects non-QWERTY layouts).
 *   3. Fall back to `codeKey` only when `pressedKey` looks transformed
 *      (not a plain single alphanumeric) — covers macOS Alt, Shift+digit,
 *      dead keys, and odd events, without breaking AZERTY/Dvorak.
 */
export function matchesShortcut(e: KeyboardEvent, shortcut: Shortcut): boolean {
  if (e.isComposing) return false;
  const { pressedKey, codeKey } = normalizeKey(e);
  const isPlainAlphanumeric = /^[a-z0-9]$/.test(pressedKey);
  const keyMatches =
    pressedKey === shortcut.key ||
    (!isPlainAlphanumeric && codeKey === shortcut.key);
  if (!keyMatches) return false;
  const modifiers = shortcut.modifiers ?? [];
  const ctrlPressed = isMac ? e.metaKey : e.ctrlKey;
  if (ctrlPressed !== modifiers.includes('ctrl')) return false;
  if (e.shiftKey !== modifiers.includes('shift')) return false;
  if (e.altKey !== modifiers.includes('alt')) return false;
  return true;
}
