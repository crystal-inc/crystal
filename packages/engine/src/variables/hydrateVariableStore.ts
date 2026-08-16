/**
 * One-shot initial hydration for `TokenStore`. Rebuilds the per-set shadow +
 * snapshots, the mode/collection/active-mode shadows, and the ownership +
 * dependency indexes from the five backing Y.Maps — the exact work the facade
 * constructor did inline, lifted whole so the constructor stays small. Fills the
 * passed `setStates` map and rebuilds the passed indexes IN PLACE (they are the
 * facade's own fields); returns the four immutable shadow maps for the facade to
 * assign.
 */

import * as Y from 'yjs';
import type { MaterializedTokenSet, ThemeGroup, Theme } from './types';
import {
  emptyPersistentOrderedMap,
  persistentOrderedMapFrom,
  PersistentOrderedMap,
} from '../collections/PersistentOrderedMap';
import { rebuildCollectionShadow, rebuildModeShadow } from './shadow';
import {
  materializeTokenSet,
  ownershipSource,
  rebuildSetState,
  type TokenSetState,
} from './variableSetState';
import { NameOwnershipIndex, type SetOwnershipSource } from './NameOwnershipIndex';
import type { TokenDependencyIndex } from './VariableDependencyIndex';
import type { TokenPreviewStore } from './preview/VariablePreviewStore';

export interface HydratedTokenStoreShadows {
  readonly setSnapshots: PersistentOrderedMap<string, MaterializedTokenSet>;
  readonly modeShadow: PersistentOrderedMap<string, Theme>;
  readonly collectionShadow: PersistentOrderedMap<string, ThemeGroup>;
  readonly activeModesShadow: PersistentOrderedMap<string, string>;
}

export function hydrateTokenStoreState(params: {
  readonly ySets: Y.Map<Y.Map<unknown>>;
  readonly yModes: Y.Map<Y.Map<unknown>>;
  readonly yCollections: Y.Map<Y.Map<unknown>>;
  readonly yActiveModes: Y.Map<string>;
  readonly setStates: Map<string, TokenSetState>;
  readonly ownershipIndex: NameOwnershipIndex;
  readonly dependencyIndex: TokenDependencyIndex;
  readonly previewStore: TokenPreviewStore;
}): HydratedTokenStoreShadows {
  const { ySets, yModes, yCollections, yActiveModes, setStates } = params;
  const { ownershipIndex, dependencyIndex, previewStore } = params;

  let setSnapshots = emptyPersistentOrderedMap<string, MaterializedTokenSet>();
  let modeShadow = emptyPersistentOrderedMap<string, Theme>();
  let collectionShadow = emptyPersistentOrderedMap<string, ThemeGroup>();

  ySets.forEach((yMap, id) => {
    const state = rebuildSetState(yMap, id);
    setStates.set(id, state);
    setSnapshots = setSnapshots.withEntry(id, materializeTokenSet(state));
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
      [...state.tokens.values()].map((token) => previewStore.getEffective(token)),
    ),
  );

  return { setSnapshots, modeShadow, collectionShadow, activeModesShadow };
}
