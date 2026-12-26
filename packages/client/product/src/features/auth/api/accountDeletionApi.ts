import { fetchHostAuth } from '../sessionCarrier';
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
import { readAuthErrorCode } from './readAuthErrorCode';

async function readResponse(response: Response): Promise<unknown> {
  if (!response.ok) throw new Error(await readAuthErrorCode(response));
  return response.json();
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
    await fetchHostAuth(new URL('/auth/account/recovery', env.VITE_API_URL), {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, action }),
    }),
  );
}
