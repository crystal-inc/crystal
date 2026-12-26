import { productAccessSchema, type ProductAccess } from '@repo/api-contracts';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import {
  createAuthorizedFetch,
  type SendRequest,
} from '@/features/auth/authorizedFetch';
import { env } from '@/env';
import { fetchHostAuth } from '@/features/auth/sessionCarrier';
export interface ProductAccessApi {
  read(signal: AbortSignal): Promise<ProductAccess>;
}
export function createProductAccessApi(
  session: BrowserAuthSession,
  options: { baseUrl?: string; fetch?: SendRequest } = {},
): ProductAccessApi {
  return {
    async read(signal) {
      const owner = session.getSnapshot();
      if (owner.status !== 'authenticated')
        throw new Error('Product account is unavailable');
      const assertCurrent = () => {
        const current = session.getSnapshot();
        if (
          current.status !== 'authenticated' ||
          current.principal.userId !== owner.principal.userId ||
          current.principal.sessionId !== owner.principal.sessionId
        )
          throw new Error('Product account changed');
      };
      const response = await createAuthorizedFetch(session, {
        fetch: options.fetch ?? fetchHostAuth,
        beforeSend: assertCurrent,
      })(new URL('/auth/product-access', options.baseUrl ?? env.VITE_API_URL), {
        cache: 'no-store',
        signal,
      });
      assertCurrent();
      signal.throwIfAborted();
      if (!response.ok)
        throw Object.assign(new Error('Could not verify product access'), {
          status: response.status,
        });
      const access = productAccessSchema.parse(await response.json());
      assertCurrent();
      signal.throwIfAborted();
      if (access.userId !== owner.principal.userId)
        throw new Error('Product access belongs to another account');
      return access;
    },
  };
}
