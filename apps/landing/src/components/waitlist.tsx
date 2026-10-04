'use client';

import Link from 'next/link';
import type { ComponentProps, JSX } from 'react';
import { trackEvent } from '../lib/analytics';

type WaitlistPlacement = 'hero' | 'navigation' | 'continuation';

/** A real destination: supports history, opening in a new tab and direct access. */
export function WaitlistTrigger({
  children,
  placement,
  ...linkProps
}: Omit<ComponentProps<'a'>, 'href' | 'onClick'> & {
  placement: WaitlistPlacement;
}): JSX.Element {
  return (
    <Link
      {...linkProps}
      href='/waitlist'
      onClick={() => trackEvent('waitlist_cta_click', { placement })}
    >
      {children}
    </Link>
  );
}
