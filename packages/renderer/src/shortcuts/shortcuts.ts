import type { EngineContext } from '../core/EnginePlugin';
import type { ModifierKey } from './matching';
import { handleDelete, handleBooleanOp, handleFlatten, handleEnterEditing, handleCopy, handlePaste } from './actions';

export interface KeyboardShortcut {
  key: string | string[];
  modifiers?: ModifierKey[];
  /**
   * Whether the keyboard handler auto-calls `e.preventDefault()` before
   * invoking the action. Default `true`. Set to `false` when the action
   * needs to decide for itself — e.g. `handlePaste` only consumes the
   * event when its internal clipboard has content, otherwise the browser
   * must fire the subsequent `paste` event so the ClipboardHandler can
   * place external content.
   */
  preventDefault?: boolean;
  action: (context: EngineContext, key: string, event: KeyboardEvent) => void;
}

export const KEYBOARD_SHORTCUTS: KeyboardShortcut[] = [
  { key: 'enter', preventDefault: false, action: handleEnterEditing },
  { key: ['delete', 'backspace'], preventDefault: false, action: handleDelete },
  { key: ['u', 's', 'i', 'e'], modifiers: ['mod', 'alt'], action: handleBooleanOp },
  { key: 'k', modifiers: ['mod', 'alt'], action: (ctx) => ctx.state.createComponentFromSelection() },
  { key: 'e', modifiers: ['mod'], action: handleFlatten },
  { key: 'c', modifiers: ['mod'], action: handleCopy },
  // `preventDefault: false` — handlePaste self-decides. When the internal
  // clipboard is empty, the browser must keep going so the `paste` event
  // fires and ClipboardHandler can place external clipboard content.
  { key: 'v', modifiers: ['mod'], preventDefault: false, action: handlePaste },
  { key: 'a', modifiers: ['shift'], action: (ctx) => ctx.state.toggleAutoLayoutOnSelection() },
];
