import type { CanvasSession } from '../workspace/canvasSession';
import { reorderLayersFromSelection } from '../operations/interactive/reorderLayersFromSelection';
import type { ToolId } from '@/features/editor/core/types/tools';
import type { KeyCombo, ModifierKey } from '@repo/shared';
import { formatShortcutKeys } from '@/shared/utils/keyboard';
import { openImagePicker } from '@/features/editor/core/utils/imagePicker';
import { duplicateFromSelection } from '@/features/editor/core/operations/interactive/duplicateFromSelection';
import { detachInstanceFromSelection } from '@/features/editor/core/operations/interactive/detachInstanceFromSelection';
import { unwrapContainerFromSelection } from '@/features/editor/core/operations/interactive/unwrapContainerFromSelection';
import { flipFromSelection } from '@/features/editor/core/operations/interactive/flipFromSelection';
import { toggleAppearanceFromSelection } from '@/features/editor/core/operations/interactive/toggleAppearanceFromSelection';
import { wrapInContainerFromSelection } from '@/features/editor/core/operations/interactive/wrapInContainerFromSelection';
import {
  addAutoLayoutFromSelection,
  removeAutoLayoutFromSelection,
} from '@/features/editor/core/operations/interactive/autoLayoutFromSelection';

export interface Shortcut {
  key: string;
  modifiers?: ModifierKey[];
  tool: ToolId;
  subTool?: string;
  onSelect?: (canvas?: CanvasSession) => void;
  action?: boolean;
  /**
   * Actions edit the selection unless explicitly document-scoped (e.g.
   * importing an image). `selection-lock` edits only the selection's lock, so
   * a locked selection still admits it: a lock refuses every edit but its own
   * removal.
   */
  scope?: 'document' | 'selection-lock';
}

/**
 * The `SHORTCUT_KEYS` id the instance menu reads the detach hint by.
 *
 * Shared with the table entry below rather than spelled out at both ends: the
 * id is a plain string, so a rename on one side compiles and the menu quietly
 * renders no hint at all. One constant makes it one edit.
 */
export const DETACH_INSTANCE_SHORTCUT_ID = 'detach-instance';
export const DUPLICATE_SHORTCUT_ID = 'duplicate';
export const ADD_AUTO_LAYOUT_SHORTCUT_ID = 'add-auto-layout';
export const REMOVE_AUTO_LAYOUT_SHORTCUT_ID = 'remove-auto-layout';
export const TOGGLE_VISIBILITY_SHORTCUT_ID = 'toggle-visibility';
export const TOGGLE_LOCK_SHORTCUT_ID = 'toggle-lock';
export const FLIP_SHORTCUT_IDS = {
  horizontal: 'flip-horizontal',
  vertical: 'flip-vertical',
} as const;

export const LAYER_ORDER_SHORTCUT_IDS = {
  front: 'bring-to-front',
  forward: 'bring-forward',
  backward: 'send-backward',
  back: 'send-to-back',
} as const;

export const SHORTCUTS: Shortcut[] = [
  {
    key: ']',
    tool: 'move',
    subTool: LAYER_ORDER_SHORTCUT_IDS.front,
    onSelect: (canvas) => void reorderLayersFromSelection('front', canvas),
    action: true,
  },
  {
    key: '[',
    tool: 'move',
    subTool: LAYER_ORDER_SHORTCUT_IDS.back,
    onSelect: (canvas) => void reorderLayersFromSelection('back', canvas),
    action: true,
  },
  {
    key: ']',
    modifiers: ['ctrl'],
    tool: 'move',
    subTool: LAYER_ORDER_SHORTCUT_IDS.forward,
    onSelect: (canvas) => void reorderLayersFromSelection('forward', canvas),
    action: true,
  },
  {
    key: '[',
    modifiers: ['ctrl'],
    tool: 'move',
    subTool: LAYER_ORDER_SHORTCUT_IDS.backward,
    onSelect: (canvas) => void reorderLayersFromSelection('backward', canvas),
    action: true,
  },
  { key: 'v', tool: 'move', subTool: 'move' },
  { key: 'h', tool: 'move', subTool: 'hand' },
  // `subTool` is REQUIRED here, not redundant: without it `useToolShortcuts`
  // calls plain `setTool('frame')`, which early-returns while the tool is
  // already 'frame', so after `s` (Slice, same family) `f` could never get
  // back to the Frame sub-tool.
  { key: 'f', tool: 'frame', subTool: 'frame' },
  { key: 's', tool: 'frame', subTool: 'slice' },
  { key: 'r', tool: 'shapes', subTool: 'rect' },
  { key: 'o', tool: 'shapes', subTool: 'ellipse' },
  // Polygon / star reuse the free single keys: the shape family's mnemonic
  // letters (r/o/l/s) are already taken, so `g` (poly-G-on) and `a` (st-A-r)
  // are the closest free keys. Plain `g` never collides with Cmd/Ctrl+G group:
  // `matchesShortcut` requires an exact modifier match.
  { key: 'g', tool: 'shapes', subTool: 'polygon' },
  { key: 'a', tool: 'shapes', subTool: 'star' },
  { key: 'l', tool: 'shapes', subTool: 'line' },
  { key: 'l', modifiers: ['shift'], tool: 'shapes', subTool: 'arrow' },
  { key: 't', tool: 'text' },
  { key: 'p', tool: 'pen', subTool: 'pen' },
  { key: 'p', modifiers: ['shift'], tool: 'pen', subTool: 'pencil' },
  { key: 'c', tool: 'comment' },
  {
    key: 'k',
    modifiers: ['ctrl', 'shift'],
    tool: 'shapes',
    subTool: 'image',
    onSelect: openImagePicker,
    action: true,
    scope: 'document',
  },
  { key: 's', modifiers: ['shift'], tool: 'frame', subTool: 'section' },
  // Cmd/Ctrl+G WRAPS the selection in a new group (selection becomes children):
  // NOT an in-place type flip. Cmd/Ctrl+Shift+G ungroups (group is `unwrappable`),
  // mirroring the existing Cmd/Ctrl+Backspace ungroup.
  {
    key: 'g',
    modifiers: ['ctrl'],
    tool: 'move',
    subTool: 'group',
    onSelect: (canvas) => void wrapInContainerFromSelection('group', canvas),
    action: true,
  },
  // Cmd/Ctrl+Alt+G is the same WRAP verb with a frame as the container, so it
  // rides the identical path: one `wrapInContainerFromSelection` call, one
  // labeled workspace action, one undo entry. It indexes SHORTCUT_KEYS under
  // its own id rather than 'frame': that key belongs to the Frame TOOL (`F`),
  // and `SHORTCUT_KEYS` is built with last-wins `Object.fromEntries`, so
  // reusing it would silently relabel the toolbar's Frame badge.
  {
    key: 'g',
    modifiers: ['ctrl', 'alt'],
    tool: 'move',
    subTool: 'wrap-in-frame',
    onSelect: (canvas) => void wrapInContainerFromSelection('frame', canvas),
    action: true,
  },
  {
    key: 'g',
    modifiers: ['ctrl', 'shift'],
    tool: 'move',
    subTool: 'ungroup',
    onSelect: unwrapContainerFromSelection,
    action: true,
  },
  {
    key: 'backspace',
    modifiers: ['ctrl'],
    tool: 'move',
    subTool: 'ungroup',
    onSelect: unwrapContainerFromSelection,
    action: true,
  },
  {
    key: 'd',
    modifiers: ['ctrl'],
    tool: 'move',
    subTool: DUPLICATE_SHORTCUT_ID,
    onSelect: duplicateFromSelection,
    action: true,
  },
  {
    key: 'a',
    modifiers: ['shift'],
    tool: 'move',
    subTool: ADD_AUTO_LAYOUT_SHORTCUT_ID,
    onSelect: addAutoLayoutFromSelection,
    action: true,
  },
  {
    key: 'a',
    modifiers: ['alt', 'shift'],
    tool: 'move',
    subTool: REMOVE_AUTO_LAYOUT_SHORTCUT_ID,
    onSelect: removeAutoLayoutFromSelection,
    action: true,
  },
  // Detach is a selection action, like wrap/unwrap above. It needs no engine
  // context, so it belongs in this table rather than the renderer's.
  // `subTool` is the key SHORTCUT_KEYS indexes by; the instance menu reads its
  // hint from there so the shortcut and its label have one source.
  {
    key: 'b',
    modifiers: ['ctrl', 'alt'],
    tool: 'move',
    subTool: DETACH_INSTANCE_SHORTCUT_ID,
    onSelect: detachInstanceFromSelection,
    action: true,
  },
  // Show/hide and flip keys. Exact modifier matching keeps them apart
  // from H (Hand), V (Move), Alt+H/V (align) and Cmd+Alt+H/V (distribute).
  {
    key: 'h',
    modifiers: ['ctrl', 'shift'],
    tool: 'move',
    subTool: TOGGLE_VISIBILITY_SHORTCUT_ID,
    onSelect: (canvas) => void toggleAppearanceFromSelection('visible', canvas),
    action: true,
  },
  // Shift+L alone draws an arrow; with Cmd/Ctrl it locks or unlocks.
  {
    key: 'l',
    modifiers: ['ctrl', 'shift'],
    tool: 'move',
    subTool: TOGGLE_LOCK_SHORTCUT_ID,
    onSelect: (canvas) => void toggleAppearanceFromSelection('locked', canvas),
    action: true,
    scope: 'selection-lock',
  },
  {
    key: 'h',
    modifiers: ['shift'],
    tool: 'move',
    subTool: FLIP_SHORTCUT_IDS.horizontal,
    onSelect: (canvas) => void flipFromSelection('horizontal', canvas),
    action: true,
  },
  {
    key: 'v',
    modifiers: ['shift'],
    tool: 'move',
    subTool: FLIP_SHORTCUT_IDS.vertical,
    onSelect: (canvas) => void flipFromSelection('vertical', canvas),
    action: true,
  },
];

/** Shortcut display keys indexed by tool/subTool ID, e.g. SHORTCUT_KEYS['rect'] → ['R'] */
export const SHORTCUT_KEYS: Record<string, string[]> = Object.fromEntries(
  SHORTCUTS.map((s) => {
    const id = s.subTool ?? s.tool;
    const keys: string[] = [...(s.modifiers ?? []), s.key.toUpperCase()];
    return [id, keys];
  }),
);

/**
 * Design ↔ Prototype mode (⇧E, Figma's muscle memory). A mode rather than a
 * tool: a tool ends after one use, a mode lasts until it is left, so it is not
 * in `SHORTCUTS` and `useToolShortcuts` toggles it before matching a tool.
 */
export const PROTOTYPE_MODE_SHORTCUT: KeyCombo = {
  key: 'e',
  modifiers: ['shift'],
};

/** The mode shortcut as a person reads it (`⇧E`), for tooltips. */
export const PROTOTYPE_MODE_SHORTCUT_LABEL = formatShortcutKeys([
  ...(PROTOTYPE_MODE_SHORTCUT.modifiers ?? []),
  PROTOTYPE_MODE_SHORTCUT.key,
]);
