import type { SharedEngineContext } from '../core/EnginePlugin';
import type { ModifierKey } from './matching';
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
  modifiers?: ModifierKey[];
  /** Whether the keyboard handler auto-calls `e.preventDefault()` before invoking the action. Default `true`. */
  preventDefault?: boolean;
  /** Enter editing must run in the keydown turn; document edits wait for active gestures. */
  immediate?: boolean;
  /**
   * Leave the key to a focused control that already handled it (a slider, a
   * layers-panel row, a menu calls `preventDefault`) or to any editable
   * content. Arrow keys mean something to almost every control.
   */
  yieldsToFocusedControl?: boolean;
  action: (context: SharedEngineContext, key: string) => void | Promise<unknown>;
}

// Copy / paste are deliberately absent — they're handled by ClipboardHandler
// listening to the native `copy` / `paste` DOM events. That model lets the
// system clipboard arbitrate "newest wins" between internal node copy and
// external content (SVG markup, images, …).
export const KEYBOARD_SHORTCUTS: KeyboardShortcut[] = [
  { key: 'enter', preventDefault: false, immediate: true, action: handleEnterEditing },
  { key: ['delete', 'backspace'], action: handleDelete },
  { key: ['u', 's', 'i', 'e'], modifiers: ['mod', 'alt'], action: handleBooleanOp },
  { key: 'k', modifiers: ['mod', 'alt'], action: (ctx) => ctx.state.createComponentFromSelection() },
  { key: 'e', modifiers: ['mod'], action: handleFlatten },
  { key: NUDGE_KEYS, yieldsToFocusedControl: true, action: handleNudge },
  { key: NUDGE_KEYS, modifiers: ['shift'], yieldsToFocusedControl: true, action: handleBigNudge },
];
