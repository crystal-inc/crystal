import type { ProductComposition } from '@repo/product/composition';
import {
  createProductServices,
  productAuth,
} from '@repo/product/createProductServices';
import { getClientHost } from '@repo/product/platform';

/** One auth owner; runtime access selects the shared product adapters after verification. */
export const nativeProductComposition = {
  screens: {},
  auth: productAuth,
  createServices: (context, queryClient) =>
    createProductServices({
      context,
      queryClient,
      localLibraryHost: getClientHost().localLibrary,
      localLibraryIdentity: getClientHost().localLibraryIdentity,
      localHost: () => getClientHost().localAi,
    }),
} satisfies ProductComposition;
