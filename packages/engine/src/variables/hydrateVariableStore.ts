/**
 * One-shot initial hydration for `VariableStore`. Rebuilds the per-set shadow +
 * snapshots, the mode/collection/active-mode shadows, and the ownership +
 * dependency indexes from the five backing Y.Maps — the exact work the facade
 * constructor did inline, lifted whole so the constructor stays small. Fills the
 * passed `setStates` map and rebuilds the passed indexes IN PLACE (they are the
 * facade's own fields); returns the four immutable shadow maps for the facade to
 * assign.
 */

import * as Y from 'yjs';
import type { MaterializedVariableSet, VariableCollection, VariableMode } from './types';
import {
  emptyPersistentOrderedMap,
  persistentOrderedMapFrom,
  PersistentOrderedMap,
} from '../collections/PersistentOrderedMap';
import { rebuildCollectionShadow, rebuildModeShadow } from './shadow';
import {
  materializeVariableSet,
  ownershipSource,
  rebuildSetState,
  type VariableSetState,
} from './variableSetState';
import { NameOwnershipIndex, type SetOwnershipSource } from './NameOwnershipIndex';
import type { VariableDependencyIndex } from './VariableDependencyIndex';
import type { VariablePreviewStore } from './preview/VariablePreviewStore';

export interface HydratedVariableStoreShadows {
  readonly setSnapshots: PersistentOrderedMap<string, MaterializedVariableSet>;
  readonly modeShadow: PersistentOrderedMap<string, VariableMode>;
  readonly collectionShadow: PersistentOrderedMap<string, VariableCollection>;
  readonly activeModesShadow: PersistentOrderedMap<string, string>;
}

export function hydrateVariableStoreState(params: {
  readonly ySets: Y.Map<Y.Map<unknown>>;
  readonly yModes: Y.Map<Y.Map<unknown>>;
  readonly yCollections: Y.Map<Y.Map<unknown>>;
  readonly yActiveModes: Y.Map<string>;
  readonly setStates: Map<string, VariableSetState>;
  readonly ownershipIndex: NameOwnershipIndex;
  readonly dependencyIndex: VariableDependencyIndex;
  readonly previewStore: VariablePreviewStore;
}): HydratedVariableStoreShadows {
  const { ySets, yModes, yCollections, yActiveModes, setStates } = params;
  const { ownershipIndex, dependencyIndex, previewStore } = params;

  let setSnapshots = emptyPersistentOrderedMap<string, MaterializedVariableSet>();
  let modeShadow = emptyPersistentOrderedMap<string, VariableMode>();
  let collectionShadow = emptyPersistentOrderedMap<string, VariableCollection>();

  ySets.forEach((yMap, id) => {
    const state = rebuildSetState(yMap, id);
    setStates.set(id, state);
    setSnapshots = setSnapshots.withEntry(id, materializeVariableSet(state));
  });
  yModes.forEach((yMap, id) => {
    modeShadow = modeShadow.withEntry(id, rebuildModeShadow(yMap, id));
  });
  yCollections.forEach((yMap, id) => {
    collectionShadow = collectionShadow.withEntry(id, rebuildCollectionShadow(yMap, id));
  });
  const activeModesShadow = persistentOrderedMapFrom(yActiveModes);

  const setOwnershipSources = new Map<string, SetOwnershipSource>();
  for (const [setId, state] of setStates) {
    setOwnershipSources.set(setId, ownershipSource(state));
  }
  ownershipIndex.rebuildSetEntries(setOwnershipSources);
  ownershipIndex.rebuildModes(modeShadow);
  ownershipIndex.rebuildCollections(collectionShadow);
  dependencyIndex.rebuild(
    [...setStates.values()].flatMap((state) =>
      [...state.variables.values()].map((variable) => previewStore.getEffective(variable)),
    ),
  );

  return { setSnapshots, modeShadow, collectionShadow, activeModesShadow };
}
