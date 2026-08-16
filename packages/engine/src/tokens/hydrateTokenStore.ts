/**
 * One-shot initial hydration for `TokenStore`. Rebuilds the per-set shadow +
 * snapshots, the Theme / Theme Group / active-Theme shadows, and the ownership +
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
import { rebuildThemeGroupShadow, rebuildThemeShadow } from './shadow';
import {
  materializeTokenSet,
  ownershipSource,
  rebuildSetState,
  type TokenSetState,
} from './tokenSetState';
import { NameOwnershipIndex, type SetOwnershipSource } from './NameOwnershipIndex';
import type { TokenDependencyIndex } from './TokenDependencyIndex';
import type { TokenPreviewStore } from './preview/TokenPreviewStore';

export interface HydratedTokenStoreShadows {
  readonly setSnapshots: PersistentOrderedMap<string, MaterializedTokenSet>;
  readonly themeShadow: PersistentOrderedMap<string, Theme>;
  readonly themeGroupShadow: PersistentOrderedMap<string, ThemeGroup>;
  readonly activeThemesShadow: PersistentOrderedMap<string, string>;
}

export function hydrateTokenStoreState(params: {
  readonly ySets: Y.Map<Y.Map<unknown>>;
  readonly yThemes: Y.Map<Y.Map<unknown>>;
  readonly yThemeGroups: Y.Map<Y.Map<unknown>>;
  readonly yActiveThemes: Y.Map<string>;
  readonly setStates: Map<string, TokenSetState>;
  readonly ownershipIndex: NameOwnershipIndex;
  readonly dependencyIndex: TokenDependencyIndex;
  readonly previewStore: TokenPreviewStore;
}): HydratedTokenStoreShadows {
  const { ySets, yThemes, yThemeGroups, yActiveThemes, setStates } = params;
  const { ownershipIndex, dependencyIndex, previewStore } = params;

  let setSnapshots = emptyPersistentOrderedMap<string, MaterializedTokenSet>();
  let themeShadow = emptyPersistentOrderedMap<string, Theme>();
  let themeGroupShadow = emptyPersistentOrderedMap<string, ThemeGroup>();

  ySets.forEach((yMap, id) => {
    const state = rebuildSetState(yMap, id);
    setStates.set(id, state);
    setSnapshots = setSnapshots.withEntry(id, materializeTokenSet(state));
  });
  yThemes.forEach((yMap, id) => {
    themeShadow = themeShadow.withEntry(id, rebuildThemeShadow(yMap, id));
  });
  yThemeGroups.forEach((yMap, id) => {
    themeGroupShadow = themeGroupShadow.withEntry(id, rebuildThemeGroupShadow(yMap, id));
  });
  const activeThemesShadow = persistentOrderedMapFrom(yActiveThemes);

  const setOwnershipSources = new Map<string, SetOwnershipSource>();
  for (const [setId, state] of setStates) {
    setOwnershipSources.set(setId, ownershipSource(state));
  }
  ownershipIndex.rebuildSetEntries(setOwnershipSources);
  ownershipIndex.rebuildThemes(themeShadow);
  ownershipIndex.rebuildThemeGroups(themeGroupShadow);
  dependencyIndex.rebuild(
    [...setStates.values()].flatMap((state) =>
      [...state.tokens.values()].map((token) => previewStore.getEffective(token)),
    ),
  );

  return { setSnapshots, themeShadow, themeGroupShadow, activeThemesShadow };
}
