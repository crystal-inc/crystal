import type { Locale } from '../../i18n/locales';
import { landingApiSettings } from './landing-api-runtime';

export async function postToLandingApi(
  path: `/${string}`,
  body: object,
  visitorRequest: Request,
  /** The language of an email this causes, English unless given. */
  locale?: Locale,
): Promise<Response | undefined> {
  const settings = landingApiSettings();
  if (!settings) return;

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-crystal-landing-key': settings.key,
  };
  if (locale) headers['accept-language'] = locale;
  const clientIp = visitorRequest.headers.get('cf-connecting-ip');
  if (clientIp) headers['x-crystal-landing-client-ip'] = clientIp;

  return fetch(`${settings.origin}${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers,
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
}
