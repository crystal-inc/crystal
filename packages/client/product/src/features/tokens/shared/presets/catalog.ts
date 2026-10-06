import { CRYSTAL_BASICS } from './crystalBasics';
import { RADIX } from './radix';
import { SHADCN } from './shadcn';
import { TAILWIND } from './tailwind';
import type { StarterKitDefinition, StarterKitId } from './types';

export const STARTER_KITS: Readonly<
  Record<StarterKitId, StarterKitDefinition>
> = {
  'crystal-basics': CRYSTAL_BASICS,
  tailwind: TAILWIND,
  radix: RADIX,
  shadcn: SHADCN,
};
