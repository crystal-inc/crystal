import type { ProductComposition } from '@repo/product/composition';
import { createLocalProductServices } from '@repo/product/createLocalProductServices';

/**
 * The native shell composes the shared product services unchanged. The
 * authenticated stack — session, realtime document and the server-run design
 * agent — is switched on by the identity provider the shell's environment
 * names, exactly as in the browser; nothing here is a second composition.
 */
export const nativeProductComposition = {
  screens: {},
  services: createLocalProductServices(),
} satisfies ProductComposition;
