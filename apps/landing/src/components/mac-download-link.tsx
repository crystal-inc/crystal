'use client';

import type { JSX } from 'react';
import { useCopy } from '../i18n/locale-context';
import { LocaleLink } from '../i18n/locale-link';
import { downloadReceiptPattern } from '../lib/download-event';
import { MAC_DOWNLOAD_PATH } from '../lib/download-view';
import { useLocationHash } from './use-location-hash';

/** From the waitlist to the Mac's installers, with an invitation's receipt. */
export function MacDownloadLink(): JSX.Element {
  const copy = useCopy();
  const receipt = useLocationHash();
  return (
    <LocaleLink
      href={
        receipt && downloadReceiptPattern.test(receipt)
          ? `${MAC_DOWNLOAD_PATH}#${receipt}`
          : MAC_DOWNLOAD_PATH
      }
    >
      {copy.pricing.downloadAction}
    </LocaleLink>
  );
}
