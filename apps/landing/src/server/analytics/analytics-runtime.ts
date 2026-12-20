import { env, waitUntil } from 'cloudflare:workers';

export type LandingAnalyticsSettings = {
  readonly url: string;
  readonly token: string;
  /** Present only when one day's pages may be counted as one visitor. */
  readonly visitorSalt?: string;
};

export function landingAnalyticsSettings():
  LandingAnalyticsSettings | undefined {
  const {
    ANALYTICS_POSTHOG_TOKEN: token,
    ANALYTICS_POSTHOG_HOST: host,
    ANALYTICS_VISITOR_SALT: salt,
  } = env as {
    ANALYTICS_POSTHOG_TOKEN?: string;
    ANALYTICS_POSTHOG_HOST?: string;
    ANALYTICS_VISITOR_SALT?: string;
  };
  if (!token || !host) return;
  const url = new URL('/i/v0/e/', host);
  if (url.protocol !== 'https:' || url.username || url.password) return;
  return {
    url: url.href,
    token,
    ...(salt && salt.length >= 32 ? { visitorSalt: salt } : {}),
  };
}

export function finishAnalyticsWork(work: Promise<void>) {
  waitUntil(work);
}
