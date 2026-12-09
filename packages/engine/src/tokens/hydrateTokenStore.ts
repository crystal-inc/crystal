/**
 * One-shot initial hydration for `TokenStore`. Rebuilds the per-set shadow +
 * snapshots, the Token Theme / Token Theme Group / active-Token Theme shadows,
 * and the ownership + dependency indexes from the five backing Y.Maps — the
 * exact work the facade constructor did inline, lifted whole so the constructor
 * stays small. Fills the passed `setStates` map and rebuilds the passed indexes
 * IN PLACE (they are the facade's own fields); returns the four immutable
 * shadow maps for the facade to assign.
 *
 * Tokens come from BOTH layouts: the flat root (current) and each Set's legacy
 * nested map. Nothing is migrated on open — hydration never writes, so a
 * read-only or not-yet-authoritative document stays byte-identical.
 */

import * as Y from 'yjs';
import type {
  MaterializedTokenSet,
  TokenThemeGroup,
  TokenTheme,
} from './types';
import {
  emptyPersistentOrderedMap,
  persistentOrderedMapFrom,
  PersistentOrderedMap,
} from '../collections/PersistentOrderedMap';
import {
  rebuildTokenThemeGroupShadow,
  rebuildTokenThemeShadow,
} from './shadow';
import {
  materializeTokenSet,
  ownershipSource,
  rebuildSetState,
  type TokenSetState,
} from './tokenSetState';
import {
  NameOwnershipIndex,
  type SetOwnershipSource,
} from './NameOwnershipIndex';
import type { TokenDependencyIndex } from './TokenDependencyIndex';
import type { TokenPreviewStore } from './preview/TokenPreviewStore';
import type { FlatTokenState } from './flatTokenState';

export interface HydratedTokenStoreShadows {
  readonly setSnapshots: PersistentOrderedMap<string, MaterializedTokenSet>;
  readonly tokenThemeShadow: PersistentOrderedMap<string, TokenTheme>;
  readonly tokenThemeGroupShadow: PersistentOrderedMap<string, TokenThemeGroup>;
  readonly activeTokenThemesShadow: PersistentOrderedMap<string, string>;
}

export function hydrateTokenStoreState(params: {
  readonly ySets: Y.Map<Y.Map<unknown>>;
  readonly yTokens: Y.Map<Y.Map<unknown>>;
  readonly flatTokens: FlatTokenState;
  readonly yTokenThemes: Y.Map<Y.Map<unknown>>;
  readonly yTokenThemeGroups: Y.Map<Y.Map<unknown>>;
  readonly yActiveTokenThemes: Y.Map<string>;
  readonly setStates: Map<string, TokenSetState>;
  readonly ownershipIndex: NameOwnershipIndex;
  readonly dependencyIndex: TokenDependencyIndex;
  readonly previewStore: TokenPreviewStore;
}): HydratedTokenStoreShadows {
  const {
    ySets,
    yTokens,
    flatTokens,
    yTokenThemes,
    yTokenThemeGroups,
    yActiveTokenThemes,
    setStates,
  } = params;
  const { ownershipIndex, dependencyIndex, previewStore } = params;

  let setSnapshots = emptyPersistentOrderedMap<string, MaterializedTokenSet>();
  let tokenThemeShadow = emptyPersistentOrderedMap<string, TokenTheme>();
  let tokenThemeGroupShadow = emptyPersistentOrderedMap<
    string,
    TokenThemeGroup
  >();

  flatTokens.hydrate(yTokens);
  ySets.forEach((yMap, id) => {
    const state = rebuildSetState(yMap, id, flatTokens.membersOf(id));
    setStates.set(id, state);
    setSnapshots = setSnapshots.withEntry(id, materializeTokenSet(state));
  });
  yTokenThemes.forEach((yMap, id) => {
    tokenThemeShadow = tokenThemeShadow.withEntry(
      id,
      rebuildTokenThemeShadow(yMap, id),
    );
  });
  yTokenThemeGroups.forEach((yMap, id) => {
    tokenThemeGroupShadow = tokenThemeGroupShadow.withEntry(
      id,
      rebuildTokenThemeGroupShadow(yMap, id),
    );
  });
  const activeTokenThemesShadow = persistentOrderedMapFrom(yActiveTokenThemes);

  const setOwnershipSources = new Map<string, SetOwnershipSource>();
  for (const [setId, state] of setStates) {
    setOwnershipSources.set(setId, ownershipSource(state));
  }
  ownershipIndex.rebuildSetEntries(setOwnershipSources);
  ownershipIndex.rebuildTokenThemes(tokenThemeShadow);
  ownershipIndex.rebuildTokenThemeGroups(tokenThemeGroupShadow);
  dependencyIndex.rebuild(
    [...setStates.values()].flatMap((state) =>
      [...state.tokens.values()].map((token) =>
        previewStore.getEffective(token),
      ),
    ),
  );

  return {
    setSnapshots,
    tokenThemeShadow,
    tokenThemeGroupShadow,
    activeTokenThemesShadow,
  };
}
