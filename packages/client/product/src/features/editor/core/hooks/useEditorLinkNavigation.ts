import type { MouseEvent } from 'react';
import { getClientHost } from '@/platform';
import { notifyFailure } from '@/shared/notifyFailure';
import { navigateEditorLink } from '../browser/editorLinkNavigation';

/**
 * React bubbling includes editor portals, while explicit link handlers can opt
 * out. A web link opens in the system browser.
 */
export function useEditorLinkNavigation() {
  return (event: MouseEvent<HTMLElement>) => {
    const browser = getClientHost().browser;
    if (!browser) return;
    void navigateEditorLink(event, {
      openExternal: (url) => browser.openExternal(url),
    }).catch((error) => notifyFailure(error, 'Could not open the link.'));
  };
}
