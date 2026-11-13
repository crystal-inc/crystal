import { env, waitUntil } from 'cloudflare:workers';

export function downloadAnalyticsSettings() {
  const { ANALYTICS_POSTHOG_TOKEN: token, ANALYTICS_POSTHOG_HOST: host } =
    env as {
      ANALYTICS_POSTHOG_TOKEN?: string;
      ANALYTICS_POSTHOG_HOST?: string;
    };
  if (!token || !host) return;
  const url = new URL('/i/v0/e/', host);
  if (url.protocol === 'https:' && !url.username && !url.password) {
    return { url: url.href, token };
  }
}

export function finishDownloadEvents(work: Promise<void>) {
  waitUntil(work);
}
