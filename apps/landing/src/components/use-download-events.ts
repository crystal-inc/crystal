import { useMountEffect } from '@repo/shared/react';
import { useRef } from 'react';
import {
  downloadReceiptPattern,
  type DownloadArchitecture,
  type DownloadEvent,
} from '../lib/download-event';
import { randomUuid } from '../lib/random-uuid';

function sendDownloadEvent(event: DownloadEvent) {
  void fetch('/api/download-events', {
    method: 'POST',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
    keepalive: true,
  }).catch(() => undefined);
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

  useMountEffect(() => {
    function onVisible() {
      if (document.visibilityState !== 'visible') return;
      document.removeEventListener('visibilitychange', onVisible);
      recordPageView();
    }

    document.addEventListener('visibilitychange', onVisible);
    onVisible();
    return () => document.removeEventListener('visibilitychange', onVisible);
  });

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
