import type { ProductServices } from '@/composition';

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

export const testProductRuntimeServices: Pick<
  ProductServices,
  'auth' | 'designAgent'
> = Object.freeze({
  auth: Object.freeze({
    session: Object.freeze({
      getSnapshot: () => authenticatedSnapshot,
      getProviders: () => [],
      subscribe: () => () => undefined,
      bootstrap: async () => undefined,
      refresh: async () => undefined,
      signOut: async () => undefined,
      getCsrfToken: async () => 'test-csrf-proof',
      requireCsrfToken: () => 'test-csrf-proof',
      requireRealtimeProtocols: async () =>
        ['crystal-workspace-v2', 'test-csrf-proof'] as const,
      invalidate: () => undefined,
    }),
  }),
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
