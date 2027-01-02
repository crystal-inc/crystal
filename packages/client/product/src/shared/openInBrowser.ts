import { getClientHost } from '@/platform/clientHostRegistry';
import { notifyFailure } from '@/shared/notifyFailure';

/** Opens an address in the system's browser, from what is a command and not a link. */
export function openInBrowser(url: string): void {
  const browser = getClientHost().browser;
  if (!browser) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  browser.openExternal(url).catch((error: unknown) => {
    notifyFailure(error, 'Could not open the link in your browser.');
  });
}
