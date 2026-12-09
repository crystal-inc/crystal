/**
 * Store-wide ops for `TokenStore`. `commitImportPlan` applies a
 * fully-preflighted import graph in ONE non-branching Yjs transaction (append
 * mode) or atomically replaces every token domain (replace mode);
 * `setBaseFontSize` updates the resolver's base font size. Both back facade
 * delegators. Moved from the facade unchanged; facade state routes through
 * `internals`.
 */

import * as Y from 'yjs';
import {
  assertMatchingIdentityString,
  assertOptionalMatchingIdentityString,
  assertValidIdentityString,
} from '../validation';
import {
  TokenSetPreparationError,
  type TokenId,
  type TokenImportPlan,
} from '../types';
import { indexAfter } from '../../crdt/FractionalIndex';
import { SET_TOKENS, SYS_ID, SYS_INDEX, SYS_NAME, SYS_VERSION } from '../keys';
import {
  buildTokenThemeGroupYMap,
  buildTokenThemeYMap,
  buildFlatTokenYMap,
  syncStringMap,
  writeSetStatuses,
} from '../setState';
import { preparePersistedTokenRecord } from '../persistedToken';
import { prepareTokenThemeGroup, prepareTokenTheme } from '../preparedEntities';
import { transact } from '../../crdt/transact';
import type { TokenStoreInternals } from '../tokenStoreInternals';
import { lastSetIndex } from './setOps';
import { deleteFlatMembersOf, getTokenLocation } from '../queries';

export function setBaseFontSize(
  internals: TokenStoreInternals,
  v: number,
): void {
  if (!Number.isFinite(v) || v <= 0) return;
  if (internals.getBaseFontSizeValue() === v) return;
  internals.setBaseFontSizeValue(v);
  internals.resolutionCache.invalidate();
  internals.bumpAndNotify({
    baseFontSizeChanged: true,
    resolutionContextChanged: true,
    origins: [internals.origin],
  });
}

export function commitImportPlan(
  internals: TokenStoreInternals,
  plan: TokenImportPlan,
  replaceExisting: boolean,
): void {
  const preparedModes = plan.themes.map((tokenTheme) =>
    prepareTokenTheme(tokenTheme),
  );
  const preparedCollections = plan.themeGroups.map((collection) =>
    prepareTokenThemeGroup(collection),
  );
  for (const set of plan.sets) {
    assertValidIdentityString(set.id, 'sets.id');
    for (const [rawTokenId, token] of Object.entries(set.tokens)) {
      assertValidIdentityString(rawTokenId, 'token.recordId');
      assertMatchingIdentityString(token.id, rawTokenId, 'token.id');
      assertOptionalMatchingIdentityString(token.setId, set.id, 'token.setId');
    }
  }
  for (const [themeGroupId, themeId] of plan.activeThemes) {
    assertValidIdentityString(themeGroupId, 'activeModes.collection');
    assertValidIdentityString(themeId, 'activeModes.mode');
  }
  for (const setId of plan.setStatuses.keys()) {
    assertValidIdentityString(setId, 'setStatuses.setId');
  }
  const setRecords: Array<readonly [string, Y.Map<unknown>]> = [];
  const tokenRecords: Array<readonly [TokenId, Y.Map<unknown>]> = [];
  let previousSetIndex = replaceExisting ? null : lastSetIndex(internals.ySets);
  for (const set of plan.sets) {
    if (!replaceExisting && internals.ySets.has(set.id)) continue;
    const ySet = new Y.Map<unknown>();
    ySet.set(SYS_ID, set.id);
    ySet.set(SYS_NAME, set.name);
    ySet.set(SYS_VERSION, 1);
    const nextIndex = indexAfter(previousSetIndex);
    previousSetIndex = nextIndex;
    ySet.set(SYS_INDEX, nextIndex);
    for (const [rawTokenId, token] of Object.entries(set.tokens)) {
      const tokenId = rawTokenId as TokenId;
      if (token.path === undefined) {
        throw new TokenSetPreparationError({
          reason: 'PreparedImportTokenInvalid',
          setId: set.id,
          tokenId: rawTokenId,
        });
      }
      // One flat root holds every token, so an id already live elsewhere would
      // be silently MOVED by this write — refuse it before anything is written.
      if (
        !replaceExisting &&
        getTokenLocation(internals, tokenId).kind !== 'Missing'
      ) {
        throw new TokenSetPreparationError({
          reason: 'IdentityAlreadyLive',
          setId: set.id,
          tokenId: rawTokenId,
        });
      }
      const prepared = preparePersistedTokenRecord(
        {
          ...token,
          id: tokenId,
          path: token.path,
        },
        set.id,
      );
      tokenRecords.push([tokenId, buildFlatTokenYMap(prepared)]);
    }
    ySet.set(SET_TOKENS, new Y.Map<Y.Map<unknown>>());
    setRecords.push([set.id, ySet]);
  }

  const modeRecords: Array<readonly [string, Y.Map<unknown>]> = [];
  for (const tokenTheme of preparedModes) {
    if (!replaceExisting && internals.yTokenThemes.has(tokenTheme.id)) continue;
    modeRecords.push([tokenTheme.id, buildTokenThemeYMap(tokenTheme)]);
  }

  const collectionRecords: Array<readonly [string, Y.Map<unknown>]> = [];
  for (const group of preparedCollections) {
    if (!replaceExisting && internals.yTokenThemeGroups.has(group.id)) continue;
    collectionRecords.push([group.id, buildTokenThemeGroupYMap(group)]);
  }

  const baseFontSizeChanged =
    internals.getBaseFontSizeValue() !== plan.baseFontSize;

  internals.batchNotifications(() => {
    transact(internals.ydoc, internals.origin, () => {
      internals.setBaseFontSizeValue(plan.baseFontSize);
      if (replaceExisting) {
        internals.ySets.clear();
        internals.yTokens.clear();
        internals.yTokenThemes.clear();
        internals.yTokenThemeGroups.clear();
        internals.yActiveTokenThemes.clear();
        internals.ySetStatuses.clear();
      }
      for (const [id, ySet] of setRecords) {
        if (!replaceExisting) deleteFlatMembersOf(internals, id);
        internals.ySets.set(id, ySet);
      }
      for (const [id, yToken] of tokenRecords)
        internals.yTokens.set(id, yToken);
      for (const [id, yMode] of modeRecords)
        internals.yTokenThemes.set(id, yMode);
      for (const [id, yCollection] of collectionRecords)
        internals.yTokenThemeGroups.set(id, yCollection);
      syncStringMap(internals.yActiveTokenThemes, plan.activeThemes);
      writeSetStatuses(internals.ySetStatuses, plan.setStatuses);
    });

    if (baseFontSizeChanged) {
      internals.resolutionCache.invalidate();
      internals.bumpAndNotify({
        baseFontSizeChanged: true,
        resolutionContextChanged: true,
        origins: [internals.origin],
      });
    }
  });
}
