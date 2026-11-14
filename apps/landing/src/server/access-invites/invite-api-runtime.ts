import { env } from 'cloudflare:workers';

export function upstreamSettings() {
  const {
    API_PUBLIC_ORIGIN: origin,
    PRODUCT_INVITES_LANDING_KEY: key,
  } = env as {
    API_PUBLIC_ORIGIN?: string;
    PRODUCT_INVITES_LANDING_KEY?: string;
  };
  if (!origin || !key) return;
  const parsed = new URL(origin);
  if (
    parsed.protocol === 'https:' ||
    (parsed.protocol === 'http:' &&
      ['127.0.0.1', 'localhost'].includes(parsed.hostname))
  ) {
    return { origin: parsed.origin, key };
  }
}
