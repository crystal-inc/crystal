import type { ProductComposition } from '@repo/product/composition';
import {
  createProductServices,
  productAuth,
} from '@repo/product/createProductServices';

export const webProductComposition = {
  screens: {},
  auth: productAuth,
  createServices: (context) => createProductServices({ context }),
} satisfies ProductComposition;
