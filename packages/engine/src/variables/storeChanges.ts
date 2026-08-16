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
import type { TokenPreviewOwner } from './preview/VariablePreviewStore';

export interface TokenRecordChange {
  readonly kind: 'added' | 'changed' | 'removed';
  readonly tokenId: TokenId;
  readonly previousSetId?: string;
  readonly previousPath?: string;
  readonly setId?: string;
  readonly path?: string;
}

export interface TokenActiveModeChange {
  readonly collectionId: string;
  readonly previousModeId?: string;
  readonly modeId?: string;
}

export interface TokenStoreChange {
  readonly version: number;
  readonly storeVersion: number;
  readonly tokenChanges: readonly TokenRecordChange[];
  readonly changedPaths: readonly string[];
  readonly affectedPaths: readonly string[];
  readonly changedSetIds: readonly string[];
  readonly changedModeIds: readonly string[];
  readonly changedCollectionIds: readonly string[];
  readonly activeModeChanges: readonly TokenActiveModeChange[];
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
  readonly collectionId: string;
  readonly hadPrevious: boolean;
  readonly previousModeId?: string;
  hasCurrent: boolean;
  modeId?: string;
}

export interface MutableTokenStoreChange {
  canonicalChanged: boolean;
  readonly tokenChanges: Map<TokenId, MutableTokenRecordChange>;
  readonly changedPaths: Set<string>;
  readonly changedSetIds: Set<string>;
  readonly changedModeIds: Set<string>;
  readonly changedCollectionIds: Set<string>;
  readonly activeModeChanges: Map<string, MutableActiveModeChange>;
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
  readonly changedModeIds?: Iterable<string>;
  readonly changedCollectionIds?: Iterable<string>;
  readonly activeModeChanges?: Iterable<MutableActiveModeChange>;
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
    changedModeIds: new Set(),
    changedCollectionIds: new Set(),
    activeModeChanges: new Map(),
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
  for (const setId of input.changedSetIds ?? []) target.changedSetIds.add(setId);
  for (const modeId of input.changedModeIds ?? []) target.changedModeIds.add(modeId);
  for (const collectionId of input.changedCollectionIds ?? [])
    target.changedCollectionIds.add(collectionId);
  for (const change of input.activeModeChanges ?? []) {
    const existing = target.activeModeChanges.get(change.collectionId);
    if (!existing) {
      target.activeModeChanges.set(change.collectionId, { ...change });
      continue;
    }
    existing.hasCurrent = change.hasCurrent;
    existing.modeId = change.modeId;
  }
  for (const setId of input.changedSetStatusIds ?? [])
    target.changedSetStatusIds.add(setId);
  for (const tokenId of input.previewTokenIds ?? [])
    target.previewTokenIds.add(tokenId);
  for (const owner of input.previewOwners ?? []) target.previewOwners.add(owner);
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
          ...(change.previousPath === undefined ? {} : { previousPath: change.previousPath }),
          ...(change.setId === undefined ? {} : { setId: change.setId }),
          ...(change.path === undefined ? {} : { path: change.path }),
        }),
      ];
    });
  const changedPaths = Object.freeze([...source.changedPaths].sort(compareCodeUnits));
  const activeModeChanges = [...source.activeModeChanges.values()]
    .sort((left, right) => compareCodeUnits(left.collectionId, right.collectionId))
    .flatMap((change): TokenActiveModeChange[] => {
      if (!change.hadPrevious && !change.hasCurrent) return [];
      return [
        Object.freeze({
          collectionId: change.collectionId,
          ...(change.previousModeId === undefined
            ? {}
            : { previousModeId: change.previousModeId }),
          ...(change.modeId === undefined ? {} : { modeId: change.modeId }),
        }),
      ];
    });
  return Object.freeze({
    version,
    storeVersion,
    tokenChanges: Object.freeze(tokenChanges),
    changedPaths,
    affectedPaths: Object.freeze([...affectedPathsFor(changedPaths)]),
    changedSetIds: Object.freeze([...source.changedSetIds].sort(compareCodeUnits)),
    changedModeIds: Object.freeze([...source.changedModeIds].sort(compareCodeUnits)),
    changedCollectionIds: Object.freeze(
      [...source.changedCollectionIds].sort(compareCodeUnits),
    ),
    activeModeChanges: Object.freeze(activeModeChanges),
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
