import { useMountEffect } from '@repo/shared/react';
import { useRef } from 'react';
import { browserOptsOut } from '../lib/analytics';
import {
  downloadReceiptPattern,
  type DownloadArchitecture,
  type DownloadEvent,
} from '../lib/download-event';
import { randomUuid } from '../lib/random-uuid';
import {
  sendAnalyticsEvent,
  whenPageFirstVisible,
} from '../lib/send-analytics-event';
import { useVisitAttribution } from './visit-attribution';

export function useDownloadEvents() {
  const attribution = useVisitAttribution();
  const pageId = useRef<string | null>(null);

  function sendDownloadEvent(event: DownloadEvent) {
    if (browserOptsOut()) {
      // Invitation receipts still need to reach the invite API.
      if (event.event === 'download_clicked' && event.receipt) {
        sendAnalyticsEvent('/api/download-events', { ...event, optOut: true });
      }
      return;
    }
    sendAnalyticsEvent('/api/download-events', { ...event, attribution });
  }

  function recordPageView() {
    if (pageId.current === null) {
      pageId.current = randomUuid();
      sendDownloadEvent({
        event: 'download_page_viewed',
        pageId: pageId.current,
      });
    }
    return pageId.current;
  }

  useMountEffect(() => whenPageFirstVisible(recordPageView));

  return (architecture: DownloadArchitecture) => {
    const receipt = window.location.hash.slice(1);
    sendDownloadEvent({
      event: 'download_clicked',
      pageId: recordPageView(),
      architecture,
      receipt: downloadReceiptPattern.test(receipt) ? receipt : undefined,
    });
  };
}
