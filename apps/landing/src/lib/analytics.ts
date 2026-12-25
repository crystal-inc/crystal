'use client';

import type { UmamiEventData } from '../types/umami';

export function browserOptsOut(): boolean {
  return (
    navigator.doNotTrack === '1' ||
    navigator.doNotTrack === 'yes' ||
    ('globalPrivacyControl' in navigator &&
      navigator.globalPrivacyControl === true)
  );
}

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
