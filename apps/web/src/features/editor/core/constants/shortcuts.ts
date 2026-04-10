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

/** `ctrl` means Cmd on Mac and Ctrl on Windows/Linux. */
export function matchesShortcut(e: KeyboardEvent, shortcut: Shortcut): boolean {
  // On macOS, Alt changes e.key to special characters (e.g. ⌥+K → 'ż').
  // Fall back to e.code (physical key) for reliable matching.
  const codeKey = (e.code ?? '').replace(/^Key/, '').replace(/^Digit/, '').toLowerCase();
  if (e.key.toLowerCase() !== shortcut.key && codeKey !== shortcut.key) return false;
  const modifiers = shortcut.modifiers ?? [];
  const ctrlPressed = isMac ? e.metaKey : e.ctrlKey;
  if (ctrlPressed !== modifiers.includes('ctrl')) return false;
  if (e.shiftKey !== modifiers.includes('shift')) return false;
  if (e.altKey !== modifiers.includes('alt')) return false;
  return true;
}
