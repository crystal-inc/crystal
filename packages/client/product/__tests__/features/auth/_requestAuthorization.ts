import { vi } from 'vitest';
import type { RequestAuthorization } from '@/features/auth/authSession';

export const cookieAuthorization = (proof: string): RequestAuthorization => ({
  credential: proof,
  credentials: 'include',
  headers: { 'x-crystal-csrf': proof },
});

export const bearerAuthorization = (token: string): RequestAuthorization => ({
  credential: token,
  credentials: 'omit',
  headers: { authorization: `Bearer ${token}` },
});

/**
 * A request authority with the session's recovery rule: a credential that lost a race with
 * rotation is answered with the current one; a rejected current credential ends a cookie session
 * and refreshes a bearer one to `refreshed` (ending it when there is none).
 */
export function stubRequestSession(
  initial: RequestAuthorization = cookieAuthorization('csrf'),
  refreshed: RequestAuthorization | null = null,
) {
  let current = initial;
  const session = {
    getRequestAuthorization: vi.fn(async () => current),
    reauthorize: vi.fn(async (rejected: RequestAuthorization) => {
      if (current.credential !== rejected.credential) return current;
      if (current.credentials === 'omit' && refreshed) {
        current = refreshed;
        return current;
      }
      session.invalidate();
      return null;
    }),
    invalidate: vi.fn(),
    rotate(next: RequestAuthorization) {
      current = next;
    },
  };
  return session;
}
