/**
 * Change-accumulator + notification model for `TokenStore`. Owns the pure
 * "what changed → who to notify" pipeline: the public change shapes, the
 * mutable per-batch accumulator, its merge step, and the materializer that
 * freezes the accumulator into the immutable `TokenStoreChange` handed to
 * subscribers.
 *
 * Stateless — the facade owns the listener set, the pending-change slot, the
 * batch depth, and the version counters, and calls these helpers to build and
 * finalize each notification.
 */

import { compareCodeUnits } from './conflicts';
import type { TokenId } from './types';
import type { TokenPreviewOwner } from './preview/TokenPreviewStore';

export interface TokenRecordChange {
  readonly kind: 'added' | 'changed' | 'removed';
  readonly tokenId: TokenId;
  readonly previousSetId?: string;
  readonly previousPath?: string;
  readonly setId?: string;
  readonly path?: string;
}

export interface ActiveTokenThemeChange {
  readonly themeGroupId: string;
  readonly previousTokenThemeId?: string;
  readonly themeId?: string;
}

export interface TokenStoreChange {
  readonly version: number;
  readonly storeVersion: number;
  readonly tokenChanges: readonly TokenRecordChange[];
  readonly changedPaths: readonly string[];
  readonly affectedPaths: readonly string[];
  readonly changedSetIds: readonly string[];
  readonly changedTokenThemeIds: readonly string[];
  readonly changedTokenThemeGroupIds: readonly string[];
  readonly activeTokenThemeChanges: readonly ActiveTokenThemeChange[];
  readonly changedSetStatusIds: readonly string[];
  readonly previewTokenIds: readonly TokenId[];
  readonly previewOwners: readonly TokenPreviewOwner[];
  readonly origins: readonly unknown[];
  readonly baseFontSizeChanged: boolean;
  readonly resolutionContextChanged: boolean;
}

export interface MutableTokenRecordChange {
  readonly tokenId: TokenId;
  readonly hadPrevious: boolean;
  readonly previousSetId?: string;
  readonly previousPath?: string;
  hasCurrent: boolean;
  setId?: string;
  path?: string;
}

export interface MutableActiveModeChange {
  readonly themeGroupId: string;
  readonly hadPrevious: boolean;
  readonly previousTokenThemeId?: string;
  hasCurrent: boolean;
  themeId?: string;
}

export interface MutableTokenStoreChange {
  canonicalChanged: boolean;
  readonly tokenChanges: Map<TokenId, MutableTokenRecordChange>;
  readonly changedPaths: Set<string>;
  readonly changedSetIds: Set<string>;
  readonly changedTokenThemeIds: Set<string>;
  readonly changedTokenThemeGroupIds: Set<string>;
  readonly activeTokenThemeChanges: Map<string, MutableActiveModeChange>;
  readonly changedSetStatusIds: Set<string>;
  readonly previewTokenIds: Set<TokenId>;
  readonly previewOwners: Set<TokenPreviewOwner>;
  readonly origins: Set<unknown>;
  baseFontSizeChanged: boolean;
  resolutionContextChanged: boolean;
}

export type TokenStoreChangeInput = Partial<
  Pick<
    MutableTokenStoreChange,
    'baseFontSizeChanged' | 'resolutionContextChanged'
  >
> & {
  readonly tokenChanges?: Iterable<MutableTokenRecordChange>;
  readonly changedPaths?: Iterable<string>;
  readonly changedSetIds?: Iterable<string>;
  readonly changedTokenThemeIds?: Iterable<string>;
  readonly changedTokenThemeGroupIds?: Iterable<string>;
  readonly activeTokenThemeChanges?: Iterable<MutableActiveModeChange>;
  readonly changedSetStatusIds?: Iterable<string>;
  readonly previewTokenIds?: Iterable<TokenId>;
  readonly previewOwners?: Iterable<TokenPreviewOwner>;
  readonly origins?: Iterable<unknown>;
};

export type Listener = (change: TokenStoreChange) => void;

export function createMutableTokenStoreChange(): MutableTokenStoreChange {
  return {
    canonicalChanged: false,
    tokenChanges: new Map(),
    changedPaths: new Set(),
    changedSetIds: new Set(),
    changedTokenThemeIds: new Set(),
    changedTokenThemeGroupIds: new Set(),
    activeTokenThemeChanges: new Map(),
    changedSetStatusIds: new Set(),
    previewTokenIds: new Set(),
    previewOwners: new Set(),
    origins: new Set(),
    baseFontSizeChanged: false,
    resolutionContextChanged: false,
  };
}

export function mergeTokenStoreChange(
  target: MutableTokenStoreChange,
  input: TokenStoreChangeInput,
): void {
  for (const change of input.tokenChanges ?? []) {
    const existing = target.tokenChanges.get(change.tokenId);
    if (!existing) {
      target.tokenChanges.set(change.tokenId, { ...change });
      continue;
    }
    existing.hasCurrent = change.hasCurrent;
    existing.setId = change.setId;
    existing.path = change.path;
  }
  for (const path of input.changedPaths ?? []) target.changedPaths.add(path);
  for (const setId of input.changedSetIds ?? [])
    target.changedSetIds.add(setId);
  for (const themeId of input.changedTokenThemeIds ?? [])
    target.changedTokenThemeIds.add(themeId);
  for (const themeGroupId of input.changedTokenThemeGroupIds ?? [])
    target.changedTokenThemeGroupIds.add(themeGroupId);
  for (const change of input.activeTokenThemeChanges ?? []) {
    const existing = target.activeTokenThemeChanges.get(change.themeGroupId);
    if (!existing) {
      target.activeTokenThemeChanges.set(change.themeGroupId, { ...change });
      continue;
    }
    existing.hasCurrent = change.hasCurrent;
    existing.themeId = change.themeId;
  }
  for (const setId of input.changedSetStatusIds ?? [])
    target.changedSetStatusIds.add(setId);
  for (const tokenId of input.previewTokenIds ?? [])
    target.previewTokenIds.add(tokenId);
  for (const owner of input.previewOwners ?? [])
    target.previewOwners.add(owner);
  for (const origin of input.origins ?? []) target.origins.add(origin);
  target.baseFontSizeChanged ||= input.baseFontSizeChanged === true;
  target.resolutionContextChanged ||= input.resolutionContextChanged === true;
}

export function materializeTokenStoreChange(
  source: MutableTokenStoreChange,
  version: number,
  storeVersion: number,
  affectedPathsFor: (paths: Iterable<string>) => readonly string[],
): TokenStoreChange {
  const tokenChanges = [...source.tokenChanges.values()]
    .sort((left, right) => compareCodeUnits(left.tokenId, right.tokenId))
    .flatMap((change): TokenRecordChange[] => {
      if (!change.hadPrevious && !change.hasCurrent) return [];
      const kind = !change.hadPrevious
        ? 'added'
        : !change.hasCurrent
          ? 'removed'
          : 'changed';
      return [
        Object.freeze({
          kind,
          tokenId: change.tokenId,
          ...(change.previousSetId === undefined
            ? {}
            : { previousSetId: change.previousSetId }),
          ...(change.previousPath === undefined
            ? {}
            : { previousPath: change.previousPath }),
          ...(change.setId === undefined ? {} : { setId: change.setId }),
          ...(change.path === undefined ? {} : { path: change.path }),
        }),
      ];
    });
  const changedPaths = Object.freeze(
    [...source.changedPaths].sort(compareCodeUnits),
  );
  const activeTokenThemeChanges = [...source.activeTokenThemeChanges.values()]
    .sort((left, right) =>
      compareCodeUnits(left.themeGroupId, right.themeGroupId),
    )
    .flatMap((change): ActiveTokenThemeChange[] => {
      if (!change.hadPrevious && !change.hasCurrent) return [];
      return [
        Object.freeze({
          themeGroupId: change.themeGroupId,
          ...(change.previousTokenThemeId === undefined
            ? {}
            : { previousTokenThemeId: change.previousTokenThemeId }),
          ...(change.themeId === undefined ? {} : { themeId: change.themeId }),
        }),
      ];
    });
  return Object.freeze({
    version,
    storeVersion,
    tokenChanges: Object.freeze(tokenChanges),
    changedPaths,
    affectedPaths: Object.freeze([...affectedPathsFor(changedPaths)]),
    changedSetIds: Object.freeze(
      [...source.changedSetIds].sort(compareCodeUnits),
    ),
    changedTokenThemeIds: Object.freeze(
      [...source.changedTokenThemeIds].sort(compareCodeUnits),
    ),
    changedTokenThemeGroupIds: Object.freeze(
      [...source.changedTokenThemeGroupIds].sort(compareCodeUnits),
    ),
    activeTokenThemeChanges: Object.freeze(activeTokenThemeChanges),
    changedSetStatusIds: Object.freeze(
      [...source.changedSetStatusIds].sort(compareCodeUnits),
    ),
    previewTokenIds: Object.freeze(
      [...source.previewTokenIds].sort(compareCodeUnits),
    ),
    previewOwners: Object.freeze([...source.previewOwners]),
    origins: Object.freeze([...source.origins]),
    baseFontSizeChanged: source.baseFontSizeChanged,
    resolutionContextChanged: source.resolutionContextChanged,
  });
}
