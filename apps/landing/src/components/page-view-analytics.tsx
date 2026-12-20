'use client';

import { useMountEffect } from '@repo/shared/react';
import { usePathname } from 'next/navigation';
import type { JSX } from 'react';
import { isCountedPath } from '../lib/page-view-event';
import { randomUuid } from '../lib/random-uuid';
import {
  sendAnalyticsEvent,
  whenPageFirstVisible,
} from '../lib/send-analytics-event';
import { readVisitAttribution } from '../lib/visit-attribution';

function PageView(): null {
  useMountEffect(() =>
    whenPageFirstVisible(() => {
      const path = window.location.pathname;
      if (!isCountedPath(path)) return;
      sendAnalyticsEvent('/api/page-views', {
        pageId: randomUuid(),
        path,
        attribution: readVisitAttribution(window.location, document.referrer),
      });
    }),
  );
  return null;
}

/**
 * Counts each page the reader opens, client-side navigation included: a new
 * path mounts a new view. Nothing is stored on the device.
 */
export function PageViewAnalytics(): JSX.Element {
  return <PageView key={usePathname()} />;
}
