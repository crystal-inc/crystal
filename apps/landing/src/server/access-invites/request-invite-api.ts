import { postToLandingApi } from '../http/post-to-landing-api';

type InviteOperation = 'reserve' | 'redeem' | 'download';

export function requestInviteApi(
  request: Request,
  operation: InviteOperation,
  body: object,
) {
  return postToLandingApi(
    `/auth/product-invites/public/${operation}`,
    body,
    request,
  );
}
