import { upstreamSettings } from './invite-api-runtime';

type InviteOperation = 'reserve' | 'redeem' | 'download';

export async function requestInviteApi(
  request: Request,
  operation: InviteOperation,
  body: object,
): Promise<Response | undefined> {
  const settings = upstreamSettings();
  if (!settings) return;

  const headers: Record<string, string> = {
    'content-type': 'application/json',
    'x-product-invites-key': settings.key,
  };
  const clientIp = request.headers.get('cf-connecting-ip');
  if (clientIp) headers['x-product-invites-client-ip'] = clientIp;

  return fetch(`${settings.origin}/auth/product-invites/public/${operation}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    redirect: 'manual',
    signal: AbortSignal.timeout(10_000),
  });
}
