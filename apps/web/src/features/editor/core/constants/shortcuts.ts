import type { ToolId } from '@/features/editor/core/types/tools';
import type { ModifierKey } from '@/shared/utils/keyboard';
import { openImagePicker } from '@/features/editor/core/utils/imagePicker';
import { unwrapContainerFromSelection } from '@/features/editor/core/operations/interactive/unwrapContainerFromSelection';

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
  { key: 's', tool: 'frame', subTool: 'slice' },
  { key: 'r', tool: 'shapes', subTool: 'rect' },
  { key: 'o', tool: 'shapes', subTool: 'ellipse' },
  { key: 'l', tool: 'shapes', subTool: 'line' },
  { key: 't', tool: 'text' },
  { key: 'p', tool: 'pen', subTool: 'pen' },
  { key: 'p', modifiers: ['shift'], tool: 'pen', subTool: 'pencil' },
  { key: 'c', tool: 'comment' },
  { key: 'k', modifiers: ['ctrl', 'shift'], tool: 'shapes', subTool: 'image', onSelect: openImagePicker, action: true },
  { key: 's', modifiers: ['shift'], tool: 'section' },
  { key: 'backspace', modifiers: ['ctrl'], tool: 'move', subTool: 'ungroup', onSelect: unwrapContainerFromSelection, action: true },
];

/** Shortcut display keys indexed by tool/subTool ID — e.g. SHORTCUT_KEYS['rect'] → ['R'] */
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
