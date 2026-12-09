import type {
  ProductAuthService,
  ProductComposition,
} from '@repo/product/composition';
import {
  createProductServices,
  productAuth,
} from '@repo/product/createProductServices';
import { getClientHost } from '@repo/product/platform';

/** The account services of the native app, bound to the session its composition signs in with. */
export const createNativeServices =
  (
    session: ProductAuthService['session'],
  ): ProductComposition['createServices'] =>
  (context, queryClient) =>
    createProductServices({
      context,
      queryClient,
      session,
      localLibraryHost: getClientHost().localLibrary,
      localLibraryIdentity: getClientHost().localLibraryIdentity,
      localHost: () => getClientHost().localAi,
    });

/** One auth owner; runtime access selects the shared product adapters after verification. */
export const nativeProductComposition = {
  screens: {},
  auth: productAuth,
  createServices: createNativeServices(productAuth.session),
} satisfies ProductComposition;
