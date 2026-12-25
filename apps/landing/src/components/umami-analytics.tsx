'use client';

import { useMountEffect } from '@repo/shared/react';
import { usePathname } from 'next/navigation';
import Script from 'next/script';
import { useState } from 'react';
import { browserOptsOut } from '../lib/analytics';
import { isCountedPath } from '../lib/page-view-event';
import {
  campaignTags,
  readVisitAttribution,
  referringSite,
} from '../lib/visit-attribution';

const UMAMI_DOMAINS = ['crystal.design'] as const;
const UMAMI_WEBSITE_ID = '7c9f243d-3603-4929-8733-2999b1dfeed7';

/** Umami's history listener survives navigation, including visits to /invite. */
function beforeSend(
  _type: string,
  payload: { url: string; referrer?: string },
) {
  if (browserOptsOut() || !isCountedPath(window.location.pathname)) return;
  const url = new URL(payload.url, window.location.origin);
  if (url.origin !== window.location.origin || !isCountedPath(url.pathname))
    return;
  url.search = new URLSearchParams(
    campaignTags(readVisitAttribution(url, '')),
  ).toString();
  return {
    ...payload,
    url: url.pathname + url.search,
    referrer: referringSite(url.hostname, payload.referrer ?? '')?.origin ?? '',
  };
}

export function UmamiAnalytics() {
  const path = usePathname();
  const [ready, setReady] = useState(false);
  useMountEffect(() => {
    if (process.env.NODE_ENV !== 'production' || browserOptsOut()) return;
    // Install the filter before loading the script, for the document's lifetime.
    window.crystalUmamiBeforeSend = beforeSend;
    setReady(true);
  });
  if (!ready || !isCountedPath(path)) return null;

  return (
    <Script
      data-before-send='crystalUmamiBeforeSend'
      data-domains={UMAMI_DOMAINS.join(',')}
      data-do-not-track='true'
      data-exclude-hash='true'
      data-website-id={UMAMI_WEBSITE_ID}
      id='umami-analytics'
      referrerPolicy='no-referrer'
      src='/api/umami'
      strategy='afterInteractive'
    />
  );
}
