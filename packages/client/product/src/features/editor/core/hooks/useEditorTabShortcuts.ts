import { useSyncExternalStore } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import { TAB_SHORTCUT_EVENT } from '../editor-tabs/tabShortcuts';
import { useEditorTabsOwner } from './useEditorTabs';

export function useEditorTabShortcuts(select: (number: number) => boolean) {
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
  return visible;
}
