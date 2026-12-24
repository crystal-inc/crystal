import { browserOptsOut } from '../lib/analytics';
import type { ClickEvent } from '../lib/click-event';
import { randomUuid } from '../lib/random-uuid';
import { sendAnalyticsEvent } from '../lib/send-analytics-event';
import { useVisitDetails } from './use-visit-details';

/** Counts a click on a link, with where the visit came from. */
export function useClickEvents(): (click: ClickEvent) => void {
  const visit = useVisitDetails();
  return (click) => {
    if (browserOptsOut()) return;
    sendAnalyticsEvent('/api/click-events', {
      ...click,
      pageId: randomUuid(),
      ...visit,
    });
  };
}
