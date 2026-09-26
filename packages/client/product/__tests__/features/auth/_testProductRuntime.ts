import { WORKSPACE_SUBPROTOCOLS } from '@repo/api-contracts';
import type { ProductAuthService, ProductServices } from '@/composition';
import { createPasswordAuthApi } from '@/features/auth/api/passwordAuthApi';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import { BASE_URL, createFakeAuthServer } from './_fakeAuthServer';

const authenticatedSnapshot = Object.freeze({
  status: 'authenticated' as const,
  principal: Object.freeze({
    userId: 'test-user',
    sessionId: 'test-session',
    email: 'test@crystal.local',
    roles: Object.freeze(['user' as const]),
  }),
  expiresAt: 1_800_000,
  refreshAfter: 1_350_000,
  providers: Object.freeze([]),
});

const testAuthorization = Object.freeze({
  credential: 'test-csrf-proof',
  credentials: 'include' as const,
  headers: Object.freeze({ 'x-crystal-csrf': 'test-csrf-proof' }),
});

const signedInSession: BrowserAuthSession = Object.freeze({
  getSnapshot: () => authenticatedSnapshot,
  getProviders: () => [],
  subscribe: () => () => undefined,
  bootstrap: async () => undefined,
  refresh: async () => undefined,
  establish: async () => undefined,
  signOut: async () => undefined,
  getRequestAuthorization: async () => testAuthorization,
  requireRequestAuthorization: () => testAuthorization,
  reauthorize: async () => null,
  requireRealtimeProtocols: async () =>
    [WORKSPACE_SUBPROTOCOLS.cookie.current, 'test-csrf-proof'] as const,
  reauthorizeRealtimeProtocols: async () => null,
  invalidate: () => undefined,
});

/**
 * An account that is signed in from the first render, for tests of the PRODUCT behind the auth
 * boundary rather than of the boundary itself: the snapshot is static, so nothing waits on a
 * bootstrap before the product draws. Its password API talks to a fake server, never the network.
 */
export function signedInProductAuth(): ProductAuthService {
  return Object.freeze({
    session: signedInSession,
    api: createPasswordAuthApi({
      baseUrl: BASE_URL,
      fetch: createFakeAuthServer().fetch,
    }),
  });
}

export const testProductRuntimeServices: Pick<
  ProductServices,
  'auth' | 'designAgent'
> = Object.freeze({
  auth: signedInProductAuth(),
  designAgent: Object.freeze({
    disposeApplication: async () => {},
    registry: Object.freeze({
      disposeApplication: async () => {},
      forDocument(): never {
        throw new Error('TEST_DESIGN_SESSION_NOT_MOUNTED');
      },
    }),
    bindDocument(): never {
      throw new Error('TEST_DESIGN_BINDING_NOT_MOUNTED');
    },
  }),
});
