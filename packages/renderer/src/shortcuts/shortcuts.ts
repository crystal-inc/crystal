import type { EngineContext } from '../core/EnginePlugin';
import type { ModifierKey } from './matching';
import { handleDelete, handleBooleanOp, handleFlatten, handleEnterEditing, handleCopy, handlePaste } from './actions';

export interface KeyboardShortcut {
  key: string | string[];
  modifiers?: ModifierKey[];
  preventDefault?: boolean;
  action: (context: EngineContext, key: string) => void;
}

export const KEYBOARD_SHORTCUTS: KeyboardShortcut[] = [
  { key: 'enter', preventDefault: false, action: handleEnterEditing },
  { key: ['delete', 'backspace'], preventDefault: false, action: handleDelete },
  { key: ['u', 's', 'i', 'e'], modifiers: ['mod', 'alt'], action: handleBooleanOp },
  { key: 'k', modifiers: ['mod', 'alt'], action: (ctx) => ctx.state.createComponentFromSelection() },
  { key: 'e', modifiers: ['mod'], action: handleFlatten },
  { key: 'c', modifiers: ['mod'], action: handleCopy },
  { key: 'v', modifiers: ['mod'], action: handlePaste },
  { key: 'a', modifiers: ['shift'], action: (ctx) => ctx.state.toggleAutoLayoutOnSelection() },
];
