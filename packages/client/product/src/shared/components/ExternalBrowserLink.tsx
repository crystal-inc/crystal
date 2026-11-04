import type { ComponentProps, MouseEvent } from 'react';
import { getClientHost } from '@/platform/clientHostRegistry';
import { notifyFailure } from '@/shared/notifyFailure';

type ExternalBrowserLinkProps = Omit<
  ComponentProps<'a'>,
  'href' | 'target' | 'rel' | 'onClick' | 'onAuxClick'
> & { href: string };

/** Explicit system-browser destination, independent of in-app link navigation. */
export function ExternalBrowserLink({
  href,
  ...props
}: ExternalBrowserLinkProps) {
  const open = (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.type === 'auxclick' && event.button !== 1) return;
    event.stopPropagation();
    const browser = getClientHost().browser;
    // The web shell uses normal anchor navigation; native needs its OS opener.
    if (!browser) return;
    event.preventDefault();
    void browser.openExternal(href).catch((error) => {
      notifyFailure(error, 'Could not open the link in your browser.');
    });
  };
  return (
    <a
      {...props}
      href={href}
      target='_blank'
      rel='noopener noreferrer'
      onClick={open}
      onAuxClick={open}
    />
  );
}
