'use client';

import type { UmamiEventData } from '../types/umami';

export function trackEvent(
  eventName: string,
  eventData?: UmamiEventData,
): void {
  if (eventData) {
    window.umami?.track(eventName, eventData);
    return;
  }

  window.umami?.track(eventName);
}
