'use client';

import { useCallback, type JSX, type ReactNode } from 'react';

/** Marks the header once the page has moved under it, for its hairline. */
function connectScrolled(header: HTMLElement) {
  const update = () =>
    header.toggleAttribute('data-scrolled', window.scrollY > 0);
  update();
  window.addEventListener('scroll', update, { passive: true });
  return () => window.removeEventListener('scroll', update);
}

/** The header's bar, which stays at the top while the page scrolls under it. */
export function SiteHeader({ children }: { children: ReactNode }): JSX.Element {
  const connect = useCallback((header: HTMLElement | null) => {
    if (header) return connectScrolled(header);
  }, []);

  return (
    <header className='site-header' ref={connect}>
      {children}
    </header>
  );
}
