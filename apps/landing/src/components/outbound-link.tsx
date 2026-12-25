'use client';

import type { ComponentProps, JSX } from 'react';
import {
  outboundDestination,
  type OutboundPlacement,
} from '../lib/click-event';
import { useClickEvents } from './use-click-events';

/** A link to another site, in a new tab; clicks to GitHub and X are counted. */
export function OutboundLink({
  href,
  onClick,
  placement,
  ...linkProps
}: Omit<ComponentProps<'a'>, 'href' | 'rel' | 'target'> & {
  href: string;
  placement: OutboundPlacement;
}): JSX.Element {
  const recordClick = useClickEvents();
  return (
    <a
      {...linkProps}
      href={href}
      onClick={(event) => {
        onClick?.(event);
        const destination = outboundDestination(href);
        if (destination)
          recordClick({
            event: 'outbound_link_clicked',
            placement,
            destination,
          });
      }}
      rel='noopener'
      target='_blank'
    />
  );
}
