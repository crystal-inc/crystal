import { describe, expect, it } from 'vitest';
import type { RpcSessionAuthority } from '@/features/auth/authSession';
import { createAccountDeletionApi } from '@/features/auth/api/accountDeletionApi';
import { createEmailChangeApi } from '@/features/auth/api/emailChangeApi';

const session = {} as RpcSessionAuthority;
const proxyPage = () =>
  Promise.resolve(new Response('<html>Bad gateway</html>', { status: 502 }));
const refused = () =>
  Promise.resolve(
    Response.json({ error: 'AUTH_TOO_MANY_ATTEMPTS' }, { status: 429 }),
  );

describe('account API error codes', () => {
  it('reads the server code of a refused request', async () => {
    await expect(
      createEmailChangeApi(session, refused).request({
        newEmail: 'ada@example.com',
        password: 'correct horse battery',
      }),
    ).rejects.toThrow('AUTH_TOO_MANY_ATTEMPTS');
    await expect(
      createAccountDeletionApi(session, refused).review(),
    ).rejects.toThrow('AUTH_TOO_MANY_ATTEMPTS');
  });

  it('turns a non-JSON refusal into an HTTP code rather than a parse error', async () => {
    await expect(
      createEmailChangeApi(session, proxyPage).request({
        newEmail: 'ada@example.com',
        password: 'correct horse battery',
      }),
    ).rejects.toThrow('AUTH_HTTP_502');
    await expect(
      createAccountDeletionApi(session, proxyPage).review(),
    ).rejects.toThrow('AUTH_HTTP_502');
  });
});
