'use client';

import { LocaleLink } from '../i18n/locale-link';
import type { ComponentProps, JSX } from 'react';
import { trackEvent } from '../lib/analytics';
import type { DownloadPlacement } from '../lib/click-event';
import { useClickEvents } from './use-click-events';

/** A real destination: supports history, opening in a new tab and direct access. */
export function DownloadLink({
  children,
  placement,
  ...linkProps
}: Omit<ComponentProps<'a'>, 'href' | 'onClick'> & {
  placement: DownloadPlacement;
}): JSX.Element {
  const recordClick = useClickEvents();
  return (
    <LocaleLink
      {...linkProps}
      href='/download'
      onClick={() => {
        trackEvent('download_cta_click', { placement });
        recordClick({ event: 'download_cta_clicked', placement });
      }}
    >
      {children}
    </LocaleLink>
  );
}
