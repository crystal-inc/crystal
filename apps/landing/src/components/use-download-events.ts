import { useMountEffect } from '@repo/shared/react';
import { useRef } from 'react';
import { browserOptsOut } from '../lib/analytics';
import {
  downloadReceiptPattern,
  type DownloadArchitecture,
  type DownloadEvent,
  type DownloadView,
} from '../lib/download-event';
import { randomUuid } from '../lib/random-uuid';
import {
  sendAnalyticsEvent,
  whenPageFirstVisible,
} from '../lib/send-analytics-event';
import { useVisitDetails } from './use-visit-details';

function useSendDownloadEvent() {
  const visit = useVisitDetails();
  return (event: DownloadEvent & { pageId: string }) => {
    if (browserOptsOut()) {
      // Invitation receipts still need to reach the invite API.
      if (event.event === 'download_clicked' && event.receipt) {
        sendAnalyticsEvent('/api/download-events', { ...event, optOut: true });
      }
      return;
    }
    sendAnalyticsEvent('/api/download-events', { ...event, ...visit });
  };
}

/**
 * Counts /download once, the first time it is visible. Returns the view's
 * page id, which joins what the visitor does there to it.
 */
export function useDownloadPageView(view: DownloadView): () => string {
  const send = useSendDownloadEvent();
  const pageId = useRef<string | null>(null);

  function recordPageView() {
    if (pageId.current === null) {
      pageId.current = randomUuid();
      send({ event: 'download_page_viewed', view, pageId: pageId.current });
    }
    return pageId.current;
  }

  useMountEffect(() => whenPageFirstVisible(recordPageView));
  return recordPageView;
}

export function useDownloadEvents() {
  const send = useSendDownloadEvent();
  const recordPageView = useDownloadPageView('download');

  return (architecture: DownloadArchitecture) => {
    const receipt = window.location.hash.slice(1);
    send({
      event: 'download_clicked',
      pageId: recordPageView(),
      architecture,
      receipt: downloadReceiptPattern.test(receipt) ? receipt : undefined,
    });
  };
}
