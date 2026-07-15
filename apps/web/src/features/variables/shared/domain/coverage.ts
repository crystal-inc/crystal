import type {
  MaterializedVariableSet,
  VariableMode,
  VariableCollection,
} from '@repo/engine/variables';

/** Compute per-set coverage for a collection: how many of the total paths each set covers. */
export function computeSetCoverage(
  sets: ReadonlyMap<string, MaterializedVariableSet>,
  collection: VariableCollection,
  modes: ReadonlyMap<string, VariableMode>,
): Map<string, { covered: number; total: number }> {
  const participatingSetIds = new Set<string>();
  for (const modeId of collection.modeIds) {
    const mode = modes.get(modeId);
    if (!mode) continue;
    for (const sc of mode.selectedSets) {
      if (sc.status !== 'disabled') participatingSetIds.add(sc.setId);
    }
  }

  const allPaths = new Set<string>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    for (const variable of set.variables.values()) {
      allPaths.add(variable.path ?? variable.name);
    }
  }

  const total = allPaths.size;
  const result = new Map<string, { covered: number; total: number }>();
  for (const setId of participatingSetIds) {
    const set = sets.get(setId);
    if (!set) continue;
    let covered = 0;
    const setPaths = new Set(
      [...set.variables.values()].map((variable) => variable.path ?? variable.name),
    );
    for (const path of allPaths) if (setPaths.has(path)) covered++;
    result.set(setId, { covered, total });
  }
  return result;
}
