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
  openInternal(url: string): boolean;
  openExternal(url: string): Promise<void>;
}

/** Editor UI links share one policy. Authored pages, downloads and app routes retain theirs. */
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
  if (
    anchor.dataset.linkTarget === 'external' ||
    event.metaKey ||
    event.ctrlKey
  ) {
    await navigation.openExternal(url.href);
  } else if (!navigation.openInternal(url.href)) {
    throw new Error('The browser is unavailable.');
  }
}
