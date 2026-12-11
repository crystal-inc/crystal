'use client';

import { LocaleLink } from '../i18n/locale-link';
import type { ComponentProps, JSX } from 'react';
import { trackEvent } from '../lib/analytics';

type DownloadPlacement =
  | 'download-section'
  | 'footer'
  | 'hero'
  | 'navigation'
  | 'pricing';

/** A real destination: supports history, opening in a new tab and direct access. */
export function DownloadLink({
  children,
  placement,
  ...linkProps
}: Omit<ComponentProps<'a'>, 'href' | 'onClick'> & {
  placement: DownloadPlacement;
}): JSX.Element {
  return (
    <LocaleLink
      {...linkProps}
      href='/download'
      onClick={() => trackEvent('download_cta_click', { placement })}
    >
      {children}
    </LocaleLink>
  );
}
