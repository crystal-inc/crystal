import type { SceneTarget } from '@repo/engine/scene';
import { useMemo } from 'react';
import { useResolvedSceneTargets } from './useSelectedScene';
import { useSceneSelection } from './useSelection';

const NO_TARGETS: readonly SceneTarget[] = [];

/**
 * What is selected, in the Layers panel's own words: the one layer's name, or
 * how many layers there are. `null` with nothing selected. Moving the layer
 * never re-renders the reader.
 */
export function useSelectionName(): string | null {
  const { targets } = useSceneSelection();
  const single = useMemo(
    () => (targets.size === 1 ? [...targets.values()] : NO_TARGETS),
    [targets],
  );
  const resolved = useResolvedSceneTargets(single, 'except-position');
  if (targets.size > 1) return `${targets.size} layers`;
  return resolved.targets[0]?.node.name ?? null;
}
