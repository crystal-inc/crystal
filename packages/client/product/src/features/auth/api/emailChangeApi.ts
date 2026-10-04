import {
  emailChangeRequestSchema,
  type EmailChangeRequest,
} from '@repo/api-contracts';
import {
  createAuthorizedFetch,
  type AuthorizedFetch,
} from '@/features/auth/authorizedFetch';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import { env } from '@/env';

export function createEmailChangeApi(
  session: RpcSessionAuthority,
  fetch: AuthorizedFetch = createAuthorizedFetch(session),
) {
  return {
    async request(input: EmailChangeRequest): Promise<void> {
      const response = await fetch(
        new URL('/rpc/account/email-change/request', env.VITE_API_URL),
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(emailChangeRequestSchema.parse(input)),
        },
      );
      if (!response.ok) {
        const body: unknown = await response.json();
        const code =
          body &&
          typeof body === 'object' &&
          'error' in body &&
          typeof body.error === 'string'
            ? body.error
            : 'AUTH_EMAIL_CHANGE_FAILED';
        throw new Error(code);
      }
    },
  };
}
