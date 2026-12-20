'use client';

import { useMountEffect } from '@repo/shared/react';
import { usePathname } from 'next/navigation';
import type { JSX } from 'react';
import { browserOptsOut } from '../lib/analytics';
import { isCountedPath } from '../lib/page-view-event';
import { randomUuid } from '../lib/random-uuid';
import {
  sendAnalyticsEvent,
  whenPageFirstVisible,
} from '../lib/send-analytics-event';
import { useVisitAttribution } from './visit-attribution';

function PageView(): null {
  const attribution = useVisitAttribution();
  useMountEffect(() =>
    whenPageFirstVisible(() => {
      const path = window.location.pathname;
      if (browserOptsOut() || !isCountedPath(path)) return;
      sendAnalyticsEvent('/api/page-views', {
        pageId: randomUuid(),
        path,
        attribution,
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
