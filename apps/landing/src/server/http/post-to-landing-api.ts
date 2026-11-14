import { landingApiSettings } from './landing-api-runtime';

export async function postToLandingApi(
  path: `/${string}`,
  body: object,
  visitorRequest: Request,
): Promise<Response | undefined> {
  const settings = landingApiSettings();
  if (!settings) return;

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-crystal-landing-key': settings.key,
  };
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
