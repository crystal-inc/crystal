import type { SharedEngineContext } from '../core/EnginePlugin';
import type { ModifierKey } from '@repo/shared';
import {
  handleDelete,
  handleBooleanOp,
  handleFlatten,
  handleEnterEditing,
  handleNudge,
  handleBigNudge,
  NUDGE_KEYS,
} from './actions';

export interface KeyboardShortcut {
  key: string | string[];
  modifiers?: readonly ModifierKey[];
  /** Whether the keyboard handler auto-calls `e.preventDefault()` before invoking the action. Default `true`. */
  preventDefault?: boolean;
  /** Enter editing must run in the keydown turn; document edits wait for active gestures. */
  immediate?: boolean;
  action: (
    context: SharedEngineContext,
    key: string,
  ) => void | Promise<unknown>;
}

// Copy / paste are deliberately absent. They're handled by ClipboardHandler
// listening to the native `copy` / `paste` DOM events. That model lets the
// system clipboard arbitrate "newest wins" between internal node copy and
// external content (SVG markup, images, …).
export const KEYBOARD_SHORTCUTS: KeyboardShortcut[] = [
  {
    key: 'enter',
    preventDefault: false,
    immediate: true,
    action: handleEnterEditing,
  },
  { key: ['delete', 'backspace'], action: handleDelete },
  {
    key: ['u', 's', 'i', 'e'],
    modifiers: ['ctrl', 'alt'],
    action: handleBooleanOp,
  },
  {
    key: 'k',
    modifiers: ['ctrl', 'alt'],
    action: (ctx) => ctx.state.createComponentFromSelection(),
  },
  { key: 'e', modifiers: ['ctrl'], action: handleFlatten },
  { key: NUDGE_KEYS, action: handleNudge },
  { key: NUDGE_KEYS, modifiers: ['shift'], action: handleBigNudge },
];
