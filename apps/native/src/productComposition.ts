import type { ProductComposition } from '@repo/product/composition';
import { createLocalProductServices } from '@repo/product/createLocalProductServices';
import { getClientHost } from '@repo/product/platform';

/**
 * The native shell composes the shared product services unchanged: the same
 * session, realtime document and server-run design agent as the browser, so
 * nothing here is a second composition.
 */
export const nativeProductComposition = {
  screens: {},
  services: createLocalProductServices({
    localHost: () => getClientHost().localAi,
  }),
} satisfies ProductComposition;
