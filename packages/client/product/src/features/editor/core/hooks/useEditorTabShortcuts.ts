import { useSyncExternalStore } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import {
  CLOSE_TAB_EVENT,
  TAB_SHORTCUT_EVENT,
} from '../editor-tabs/tabShortcuts';
import { useEditorTabsOwner } from './useEditorTabs';

/**
 * ⌘1–9 select a tab and ⌘W closes the active one. ⌘W is always taken from
 * the window menu, so it never closes the window, even where it closes nothing.
 */
export function useEditorTabShortcuts(
  select: (number: number) => boolean,
  closeActive: () => void,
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
      if (
        !event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.repeat
      )
        return;
      if (event.key.toLowerCase() === 'w') {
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
  return visible;
}
