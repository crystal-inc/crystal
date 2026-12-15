import { useSyncExternalStore } from 'react';
import { useWindowEvent } from '@repo/shared/react';
import { useEditorTabsOwner } from './useEditorTabs';

/**
 * ⌘1–9 select a tab. ⌘W never closes the window: a page's tab closes only
 * with its page, so it closes nothing here.
 */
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
      if (event.altKey || event.shiftKey || event.isComposing) return;
      if (!event.metaKey || event.ctrlKey || event.repeat) return;
      if (event.key.toLowerCase() === 'w') {
        event.preventDefault();
        event.stopPropagation();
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
  return visible;
}
