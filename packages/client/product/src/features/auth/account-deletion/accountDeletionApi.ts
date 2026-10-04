import {
  accountDeletionReviewSchema,
  type AccountDeletionRequest,
} from '@repo/api-contracts';
import {
  createAuthorizedFetch,
  type AuthorizedFetch,
} from '@/features/auth/authorizedFetch';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import { env } from '@/env';

async function readResponse(response: Response): Promise<unknown> {
  const body: unknown = await response.json();
  if (!response.ok) {
    const code =
      body &&
      typeof body === 'object' &&
      'error' in body &&
      typeof body.error === 'string'
        ? body.error
        : 'ACCOUNT_REQUEST_FAILED';
    throw new Error(code);
  }
  return body;
}
export function createAccountDeletionApi(
  session: RpcSessionAuthority,
  fetch: AuthorizedFetch = createAuthorizedFetch(session),
) {
  return {
    async review(signal?: AbortSignal) {
      return accountDeletionReviewSchema.parse(
        await readResponse(
          await fetch(
            new URL('/rpc/account/deletion/review', env.VITE_API_URL),
            { signal },
          ),
        ),
      );
    },
    async request(input: AccountDeletionRequest) {
      await readResponse(
        await fetch(
          new URL('/rpc/account/deletion/request', env.VITE_API_URL),
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          },
        ),
      );
    },
  };
}
export async function requestAccountRecovery(
  email: string,
  action: 'restore_account' | 'delete_now',
) {
  await readResponse(
    await fetch(new URL('/auth/account/recovery', env.VITE_API_URL), {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, action }),
    }),
  );
}
