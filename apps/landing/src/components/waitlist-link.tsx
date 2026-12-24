'use client';

import type { JSX } from 'react';
import { useCopy } from '../i18n/locale-context';
import { LocaleLink } from '../i18n/locale-link';
import type { WaitlistPlacement } from '../lib/click-event';
import { WAITLIST_PATH } from '../lib/download-view';
import { useClickEvents } from './use-click-events';
import { useDownloadViewHref } from './use-download-view-href';

/** "On Windows or Linux? Join the waitlist": the question and its link. */
export function WaitlistLink({
  placement,
}: {
  placement: WaitlistPlacement;
}): JSX.Element {
  const copy = useCopy().waitlist;
  const recordClick = useClickEvents();
  const href = useDownloadViewHref(WAITLIST_PATH);
  return (
    <>
      {copy.linkLead}{' '}
      <LocaleLink
        className='waitlist-link'
        href={href}
        onClick={() =>
          recordClick({ event: 'waitlist_link_clicked', placement })
        }
      >
        {copy.join}
      </LocaleLink>
    </>
  );
}
