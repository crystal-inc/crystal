import type { MouseEvent } from 'react';
import { getClientHost } from '@/platform';
import { notifyFailure } from '@/shared/notifyFailure';
import { navigateEditorLink } from '../browser/editorLinkNavigation';
import { useEditorSpace } from '../workspace/EditorSpaceContext';

/**
 * React bubbling includes editor portals, while explicit link handlers can opt
 * out. A web link opens in a browser tab, or outside the app with Cmd held.
 */
export function useEditorLinkNavigation() {
  const tabs = useEditorSpace()?.browserTabs;
  return (event: MouseEvent<HTMLElement>) => {
    const browser = getClientHost().browser;
    if (!browser) return;
    void navigateEditorLink(event, {
      openExternal: (url) => browser.openExternal(url),
      openInApp: (url) => tabs?.open({ url }) ?? false,
    }).catch((error) => notifyFailure(error, 'Could not open the link.'));
  };
}
