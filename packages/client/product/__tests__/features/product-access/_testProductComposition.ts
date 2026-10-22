import { afterEach } from 'vitest';
import type {
  ProductComposition,
  ProductServices,
  ProductAuthService,
  ProductScreens,
} from '@/composition';
import { createProductServices } from '@/createProductServices';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import type { LocalAiHost } from '@/platform';
const owned = new Set<ProductServices>();
afterEach(async () => {
  const services = [...owned];
  owned.clear();
  await Promise.allSettled(services.map((service) => service.dispose?.()));
});
export function createTestProductServices(
  options: { localHost?: () => LocalAiHost | undefined } = {},
) {
  const auth = signedInProductAuth();
  const service = createProductServices({
    context: {
      kind: 'online',
      access: {
        schemaVersion: 1,
        userId: 'test-user',
        edition: 'full',
        revision: '1',
      },
    },
    session: auth.session,
    ...options,
  });
  if (!service.agent) throw new Error('Full fixture requires an agent');
  owned.add(service);
  const { documents: _documents, dispose: _dispose, ...result } = service;
  return { ...result, agent: service.agent, auth };
}
/** UI fixtures substitute explicit services; access/lifecycle behavior has its own real factory tests. */
export function createTestProductComposition(input: {
  screens: ProductScreens;
  services: ProductServices & { auth: ProductAuthService };
}): ProductComposition {
  const { auth, ...services } = input.services;
  return {
    screens: input.screens,
    auth: {
      ...auth,
      access: auth.access ?? {
        async read(signal) {
          signal.throwIfAborted();
          const current = auth.session.getSnapshot();
          if (current.status !== 'authenticated')
            throw new Error('Fixture is signed out');
          return {
            schemaVersion: 1,
            userId: current.principal.userId,
            edition: 'full',
            revision: '1',
          };
        },
      },
    },
    createServices: () => services,
  };
}
