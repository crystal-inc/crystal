'use client';

import type { JSX } from 'react';
import { useCopy } from '../i18n/locale-context';
import { LocaleLink } from '../i18n/locale-link';
import { MAC_DOWNLOAD_PATH } from '../lib/download-view';
import { useDownloadViewHref } from './use-download-view-href';

/** From the waitlist to the Mac's installers. */
export function MacDownloadLink(): JSX.Element {
  const copy = useCopy();
  return (
    <LocaleLink href={useDownloadViewHref(MAC_DOWNLOAD_PATH)}>
      {copy.pricing.downloadAction}
    </LocaleLink>
  );
}
