import { useSyncExternalStore } from 'react';
import { getClientHost } from '@/platform';
import type { BrowserTabsSnapshot } from '../browser/browserTabs';
import { useEditorSpace } from '../workspace/EditorSpaceContext';

const NO_TABS: BrowserTabsSnapshot = { tabs: [], activeId: null };
const noSubscription = () => () => {};
const noTabs = () => NO_TABS;

/** The browser tabs beside the design's page, and which of them is on screen. */
export function useBrowserTabs() {
  const owner = useEditorSpace()?.browserTabs;
  const { tabs, activeId } = useSyncExternalStore(
    owner?.subscribe ?? noSubscription,
    owner?.getSnapshot ?? noTabs,
  );
  return {
    tabs,
    active: tabs.find((tab) => tab.id === activeId) ?? null,
    /** Null where this client cannot show a live page inside the app. */
    actions:
      owner && getClientHost().browser?.createSession !== undefined
        ? owner
        : null,
  };
}
