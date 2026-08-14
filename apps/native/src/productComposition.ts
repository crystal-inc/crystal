import type { ProductComposition } from '@repo/product/composition';
import { createLocalProductServices } from '@repo/product/createLocalProductServices';

export const nativeProductComposition = {
  screens: {},
  services: createLocalProductServices(),
} satisfies ProductComposition;
