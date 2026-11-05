import type { MouseEvent } from 'react';
import { getClientHost } from '@/platform';
import { notifyFailure } from '@/shared/notifyFailure';
import { navigateEditorLink } from '../browser/editorLinkNavigation';
import { useEditorTabActions } from './useEditorTabActions';

/** React bubbling includes editor portals, while explicit link handlers can opt out. */
export function useEditorLinkNavigation() {
  const tabs = useEditorTabActions();
  return (event: MouseEvent<HTMLElement>) => {
    const browser = getClientHost().browser;
    if (!browser) return;
    void navigateEditorLink(event, {
      openInternal: (url) => tabs.openBrowser('side', url),
      openExternal: (url) => browser.openExternal(url),
    }).catch((error) => notifyFailure(error, 'Could not open the link.'));
  };
}
