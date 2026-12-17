import { useCallback } from 'react';
import {
  isInputOwnedEvent,
  matchesShortcut,
  type KeyCombo,
} from '@repo/shared';
import { useKeyDown } from '@repo/shared/react';
import { playPrototype } from '../prototype/prototypePlayback';
import { useToolStore } from '../stores/tools';

/**
 * ⌘↵ (Ctrl+Enter elsewhere) plays the prototype. Plain Enter belongs to the
 * canvas (it enters the selection) and Enter in any field to that field, so
 * only the chord is taken, and never while a field, an editor or a control
 * that already handled the key owns it.
 */
export const PLAY_PROTOTYPE_SHORTCUT: KeyCombo = {
  key: 'enter',
  modifiers: ['ctrl'],
};

/** How the shortcut reads in a tooltip. */
export const PLAY_PROTOTYPE_SHORTCUT_KEYS = ['ctrl', '↵'];

/** Registers ⌘↵ / Ctrl+Enter → Play while the editor is not already playing. */
export function usePrototypePlayShortcut(): void {
  useKeyDown(
    useCallback((event: KeyboardEvent) => {
      if (
        event.repeat ||
        isInputOwnedEvent(event) ||
        !matchesShortcut(event, PLAY_PROTOTYPE_SHORTCUT) ||
        useToolStore.getState().presenting
      )
        return;
      event.preventDefault();
      playPrototype();
    }, []),
  );
}
