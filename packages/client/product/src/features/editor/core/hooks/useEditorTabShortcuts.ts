import { useSyncExternalStore } from 'react';
import { hasMod } from '@repo/shared';
import { useWindowEvent } from '@repo/shared/react';
import {
  CLOSE_TAB_EVENT,
  OPEN_SPACE_EVENT,
  TAB_SHORTCUT_EVENT,
} from '../editor-tabs/tabShortcuts';
import { useEditorTabsOwner } from './useEditorTabs';

/**
 * ⌘T opens a Space, ⌘1–9 select a tab, and ⌘W closes the active one.
 * ⌘W never closes the window, even where it closes nothing.
 */
export function useEditorTabShortcuts(
  select: (number: number) => boolean,
  closeActive: () => void,
  openSpace: () => void,
) {
  const { commandHints } = useEditorTabsOwner();
  const visible = useSyncExternalStore(
    commandHints.subscribe,
    commandHints.getSnapshot,
    () => false,
  );
  // useWindowEvent keeps activation bound to the current rendered tab order.
  useWindowEvent(
    'keydown',
    (event) => {
      if (event.altKey || event.shiftKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      if (key === 't' && hasMod(event)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) openSpace();
        return;
      }
      if (!event.metaKey || event.ctrlKey || event.repeat) return;
      if (key === 'w') {
        event.preventDefault();
        event.stopPropagation();
        closeActive();
        return;
      }
      if (!/^[1-9]$/.test(event.key)) return;
      if (select(Number(event.key))) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    true,
    true,
  );
  useWindowEvent(TAB_SHORTCUT_EVENT, (event) => {
    select(event.detail);
  });
  useWindowEvent(CLOSE_TAB_EVENT, () => closeActive());
  useWindowEvent(OPEN_SPACE_EVENT, () => openSpace());
  return visible;
}
