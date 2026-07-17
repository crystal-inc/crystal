/**
 * The minimal facade context the extracted `VariableStore` ops + observers read
 * from. The facade owns the state; it hands a single `internals` object (an
 * object literal binding its own fields/methods) to every free function.
 *
 * The change-batch machinery stays FACADE-owned: ops/observers trigger a change
 * ONLY through `bumpAndNotify` / `batchNotifications`. `pendingChange`, the
 * version counters, and the ResolutionCache invalidation cadence never leave the
 * facade — this interface exposes the entry points, not the state behind them.
 */

import type * as Y from 'yjs';
import type {
  MaterializedVariableSet,
  VariableCollection,
  VariableMode,
  VariableStoreOptions,
} from './types';
import type { PersistentOrderedMap } from '../collections/PersistentOrderedMap';
import type { NameOwnershipIndex } from './NameOwnershipIndex';
import type { VariableDependencyIndex } from './VariableDependencyIndex';
import type { VariablePreviewStore } from './preview/VariablePreviewStore';
import type { ResolutionCache } from './ResolutionCache';
import type { VariableStoreChangeInput } from './storeChanges';
import type { VariableSetState } from './variableSetState';

export interface VariableStoreInternals {
  // --- Y.Doc backing ---
  readonly ydoc: Y.Doc;
  readonly ySets: Y.Map<Y.Map<unknown>>;
  readonly yModes: Y.Map<Y.Map<unknown>>;
  readonly yCollections: Y.Map<Y.Map<unknown>>;
  readonly yActiveModes: Y.Map<string>;
  readonly ySetStatuses: Y.Map<string>;
  readonly origin: unknown;

  // --- collaborators ---
  readonly ownershipIndex: NameOwnershipIndex;
  readonly dependencyIndex: VariableDependencyIndex;
  readonly previewStore: VariablePreviewStore;
  readonly resolutionCache: ResolutionCache;
  readonly variableIdGenerator: () => string;
  readonly onVariableStoreWork: VariableStoreOptions['onVariableStoreWork'];

  // --- canonical set-state map (mutated in place) ---
  readonly setStates: Map<string, VariableSetState>;

  // --- reassignable shadow maps (get/set — the facade owns the field) ---
  getSetSnapshots(): PersistentOrderedMap<string, MaterializedVariableSet>;
  setSetSnapshots(next: PersistentOrderedMap<string, MaterializedVariableSet>): void;
  getModeShadow(): PersistentOrderedMap<string, VariableMode>;
  setModeShadow(next: PersistentOrderedMap<string, VariableMode>): void;
  getCollectionShadow(): PersistentOrderedMap<string, VariableCollection>;
  setCollectionShadow(next: PersistentOrderedMap<string, VariableCollection>): void;
  getActiveModesShadow(): PersistentOrderedMap<string, string>;
  setActiveModesShadow(next: PersistentOrderedMap<string, string>): void;
  clearSetOrderCache(): void;

  // --- baseFontSize raw accessors (distinct from the public validated setter) ---
  getBaseFontSizeValue(): number;
  setBaseFontSizeValue(value: number): void;

  // --- change-batch machinery (facade OWNS the version/pending state) ---
  bumpAndNotify(input: VariableStoreChangeInput): void;
  batchNotifications<T>(fn: () => T): T;
}
