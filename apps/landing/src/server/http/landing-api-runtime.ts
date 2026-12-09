import { env } from 'cloudflare:workers';

export function landingApiSettings() {
  const { API_PUBLIC_ORIGIN: origin, LANDING_API_KEY: key } = env as {
    API_PUBLIC_ORIGIN?: string;
    LANDING_API_KEY?: string;
  };
  if (!origin || !key) return;

  const url = URL.parse(origin);
  if (url?.origin !== origin) return;
  if (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(url.hostname))
  ) {
    return { origin, key };
  }
}
