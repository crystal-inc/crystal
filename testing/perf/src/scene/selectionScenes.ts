import type { SelectionBenchProfile } from '@repo/product/bench/selection';

/** Additive selection fixtures; existing mixed-* baselines stay unchanged. */
export const SELECTION_SCENES = [
  { id: 'selection-mixed-10000', profile: 'mixed', nodeCount: 10000 },
  { id: 'selection-mixed-1000', profile: 'mixed', nodeCount: 1000 },
  { id: 'selection-plain-1000', profile: 'plain', nodeCount: 1000 },
  { id: 'selection-auto-layout-1000', profile: 'auto-layout', nodeCount: 1000 },
  { id: 'selection-instances-1000', profile: 'instances', nodeCount: 1000 },
] as const satisfies readonly {
  id: string;
  profile: SelectionBenchProfile;
  nodeCount: number;
}[];
