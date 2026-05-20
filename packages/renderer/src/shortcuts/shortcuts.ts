import type { EngineContext } from '../core/EnginePlugin';
import type { ModifierKey } from './matching';
import { handleDelete, handleBooleanOp, handleFlatten, handleEnterEditing } from './actions';

export interface KeyboardShortcut {
  key: string | string[];
  modifiers?: ModifierKey[];
  /** Whether the keyboard handler auto-calls `e.preventDefault()` before invoking the action. Default `true`. */
  preventDefault?: boolean;
  action: (context: EngineContext, key: string, event: KeyboardEvent) => void;
}

// Copy / paste are deliberately absent — they're handled by ClipboardHandler
// listening to the native `copy` / `paste` DOM events. That model lets the
// system clipboard arbitrate "newest wins" between internal node copy and
// external content (SVG markup, images, …).
export const KEYBOARD_SHORTCUTS: KeyboardShortcut[] = [
  { key: 'enter', preventDefault: false, action: handleEnterEditing },
  { key: ['delete', 'backspace'], preventDefault: false, action: handleDelete },
  { key: ['u', 's', 'i', 'e'], modifiers: ['mod', 'alt'], action: handleBooleanOp },
  { key: 'k', modifiers: ['mod', 'alt'], action: (ctx) => ctx.state.createComponentFromSelection() },
  { key: 'e', modifiers: ['mod'], action: handleFlatten },
  { key: 'a', modifiers: ['shift'], action: (ctx) => ctx.state.toggleAutoLayoutOnSelection() },
];
