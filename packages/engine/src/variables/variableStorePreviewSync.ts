/**
 * Preview → store synchronization for `VariableStore`. `installPreviewSync`
 * subscribes to the `VariablePreviewStore` and, on each preview change, drops the
 * matching resolution snapshots, refreshes the affected dependency-index entries
 * off the effective (preview-overlaid) variables, and pushes a non-canonical
 * change notification through the facade's `notifyPreviewChange`. Lifted whole
 * from the facade constructor; facade state routes through `internals`.
 */

import type { VariableId } from './types';
import type { VariableStoreChangeInput } from './storeChanges';
import type { VariableStoreInternals } from './variableStoreInternals';
import { getVariable } from './queries';

export function installPreviewSync(
  internals: VariableStoreInternals,
  notifyPreviewChange: (input: VariableStoreChangeInput) => void,
): () => void {
  return internals.previewStore.subscribe((change) => {
    internals.resolutionCache.invalidatePreviews(change.affectedOwners);
    for (const variableId of change.affectedVariableIds) {
      refreshDependencyEntries(internals, variableId);
    }
    const changedPaths = change.affectedVariableIds.flatMap((variableId) => {
      const variable = getVariable(internals, variableId);
      return variable?.path === undefined ? [] : [variable.path];
    });
    notifyPreviewChange({
      changedPaths,
      previewVariableIds: change.affectedVariableIds,
      previewOwners: change.affectedOwners,
    });
  });
}

function refreshDependencyEntries(internals: VariableStoreInternals, variableId: VariableId): void {
  for (const location of internals.ownershipIndex.getLocations(variableId)) {
    const canonical = internals.setStates.get(location.setId)?.variables.get(variableId);
    if (canonical) {
      internals.dependencyIndex.upsert(internals.previewStore.getEffective(canonical));
    }
  }
}
