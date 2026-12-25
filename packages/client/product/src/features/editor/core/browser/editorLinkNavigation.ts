import type { MouseEvent } from 'react';

type LinkClick = Pick<
  MouseEvent,
  | 'target'
  | 'button'
  | 'defaultPrevented'
  | 'metaKey'
  | 'ctrlKey'
  | 'altKey'
  | 'shiftKey'
  | 'preventDefault'
>;
interface LinkNavigation {
  openExternal(url: string): Promise<void>;
  /** False where this client cannot show a live page inside the app. */
  openInApp(url: string): boolean;
}

/**
 * Editor UI links share one policy: a web link opens in a browser tab beside
 * the page, and with Cmd (Ctrl) held in the system browser. A link in a modal
 * goes to the system browser too: the modal would cover the tab. Authored
 * pages, downloads and app routes retain theirs.
 */
export async function navigateEditorLink(
  event: LinkClick,
  navigation: LinkNavigation,
): Promise<void> {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    event.shiftKey
  )
    return;
  const target =
    event.target instanceof Element
      ? event.target
      : event.target instanceof Node
        ? event.target.parentElement
        : null;
  const anchor = target?.closest('a[href]');
  if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download'))
    return;
  const href = anchor.getAttribute('href') ?? '';
  if (!/^(https?:|\/\/)/i.test(href)) return;
  const url = new URL(anchor.href);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.origin === anchor.ownerDocument.location.origin
  )
    return;
  event.preventDefault();
  const outside =
    event.metaKey ||
    event.ctrlKey ||
    anchor.closest('[aria-modal="true"]') !== null;
  if (outside || !navigation.openInApp(url.href))
    await navigation.openExternal(url.href);
}
