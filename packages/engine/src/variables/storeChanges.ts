/**
 * Change-accumulator + notification model for `VariableStore`. Owns the pure
 * "what changed → who to notify" pipeline: the public change shapes, the
 * mutable per-batch accumulator, its merge step, and the materializer that
 * freezes the accumulator into the immutable `VariableStoreChange` handed to
 * subscribers.
 *
 * Stateless — the facade owns the listener set, the pending-change slot, the
 * batch depth, and the version counters, and calls these helpers to build and
 * finalize each notification.
 */

import { compareCodeUnits } from './conflicts';
import type { VariableId } from './types';
import type { VariablePreviewOwner } from './preview/VariablePreviewStore';

export interface VariableRecordChange {
  readonly kind: 'added' | 'changed' | 'removed';
  readonly variableId: VariableId;
  readonly previousSetId?: string;
  readonly previousPath?: string;
  readonly setId?: string;
  readonly path?: string;
}

export interface VariableActiveModeChange {
  readonly collectionId: string;
  readonly previousModeId?: string;
  readonly modeId?: string;
}

export interface VariableStoreChange {
  readonly version: number;
  readonly storeVersion: number;
  readonly variableChanges: readonly VariableRecordChange[];
  readonly changedPaths: readonly string[];
  readonly affectedPaths: readonly string[];
  readonly changedSetIds: readonly string[];
  readonly changedModeIds: readonly string[];
  readonly changedCollectionIds: readonly string[];
  readonly activeModeChanges: readonly VariableActiveModeChange[];
  readonly changedSetStatusIds: readonly string[];
  readonly previewVariableIds: readonly VariableId[];
  readonly previewOwners: readonly VariablePreviewOwner[];
  readonly origins: readonly unknown[];
  readonly baseFontSizeChanged: boolean;
  readonly resolutionContextChanged: boolean;
}

export interface MutableVariableRecordChange {
  readonly variableId: VariableId;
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

export interface MutableVariableStoreChange {
  canonicalChanged: boolean;
  readonly variableChanges: Map<VariableId, MutableVariableRecordChange>;
  readonly changedPaths: Set<string>;
  readonly changedSetIds: Set<string>;
  readonly changedModeIds: Set<string>;
  readonly changedCollectionIds: Set<string>;
  readonly activeModeChanges: Map<string, MutableActiveModeChange>;
  readonly changedSetStatusIds: Set<string>;
  readonly previewVariableIds: Set<VariableId>;
  readonly previewOwners: Set<VariablePreviewOwner>;
  readonly origins: Set<unknown>;
  baseFontSizeChanged: boolean;
  resolutionContextChanged: boolean;
}

export type VariableStoreChangeInput = Partial<
  Pick<
    MutableVariableStoreChange,
    'baseFontSizeChanged' | 'resolutionContextChanged'
  >
> & {
  readonly variableChanges?: Iterable<MutableVariableRecordChange>;
  readonly changedPaths?: Iterable<string>;
  readonly changedSetIds?: Iterable<string>;
  readonly changedModeIds?: Iterable<string>;
  readonly changedCollectionIds?: Iterable<string>;
  readonly activeModeChanges?: Iterable<MutableActiveModeChange>;
  readonly changedSetStatusIds?: Iterable<string>;
  readonly previewVariableIds?: Iterable<VariableId>;
  readonly previewOwners?: Iterable<VariablePreviewOwner>;
  readonly origins?: Iterable<unknown>;
};

export type Listener = (change: VariableStoreChange) => void;

export function createMutableVariableStoreChange(): MutableVariableStoreChange {
  return {
    canonicalChanged: false,
    variableChanges: new Map(),
    changedPaths: new Set(),
    changedSetIds: new Set(),
    changedModeIds: new Set(),
    changedCollectionIds: new Set(),
    activeModeChanges: new Map(),
    changedSetStatusIds: new Set(),
    previewVariableIds: new Set(),
    previewOwners: new Set(),
    origins: new Set(),
    baseFontSizeChanged: false,
    resolutionContextChanged: false,
  };
}

export function mergeVariableStoreChange(
  target: MutableVariableStoreChange,
  input: VariableStoreChangeInput,
): void {
  for (const change of input.variableChanges ?? []) {
    const existing = target.variableChanges.get(change.variableId);
    if (!existing) {
      target.variableChanges.set(change.variableId, { ...change });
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
  for (const variableId of input.previewVariableIds ?? [])
    target.previewVariableIds.add(variableId);
  for (const owner of input.previewOwners ?? []) target.previewOwners.add(owner);
  for (const origin of input.origins ?? []) target.origins.add(origin);
  target.baseFontSizeChanged ||= input.baseFontSizeChanged === true;
  target.resolutionContextChanged ||= input.resolutionContextChanged === true;
}

export function materializeVariableStoreChange(
  source: MutableVariableStoreChange,
  version: number,
  storeVersion: number,
  affectedPathsFor: (paths: Iterable<string>) => readonly string[],
): VariableStoreChange {
  const variableChanges = [...source.variableChanges.values()]
    .sort((left, right) => compareCodeUnits(left.variableId, right.variableId))
    .flatMap((change): VariableRecordChange[] => {
      if (!change.hadPrevious && !change.hasCurrent) return [];
      const kind = !change.hadPrevious
        ? 'added'
        : !change.hasCurrent
          ? 'removed'
          : 'changed';
      return [
        Object.freeze({
          kind,
          variableId: change.variableId,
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
    .flatMap((change): VariableActiveModeChange[] => {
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
    variableChanges: Object.freeze(variableChanges),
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
    previewVariableIds: Object.freeze(
      [...source.previewVariableIds].sort(compareCodeUnits),
    ),
    previewOwners: Object.freeze([...source.previewOwners]),
    origins: Object.freeze([...source.origins]),
    baseFontSizeChanged: source.baseFontSizeChanged,
    resolutionContextChanged: source.resolutionContextChanged,
  });
}
