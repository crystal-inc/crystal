import { useMountEffect } from '@repo/shared/react';
import { useRef } from 'react';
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
import { readVisitAttribution } from '../lib/visit-attribution';

function sendDownloadEvent(event: DownloadEvent) {
  sendAnalyticsEvent('/api/download-events', {
    ...event,
    attribution: readVisitAttribution(window.location, document.referrer),
  });
}

export function useDownloadEvents() {
  const pageId = useRef<string | null>(null);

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
