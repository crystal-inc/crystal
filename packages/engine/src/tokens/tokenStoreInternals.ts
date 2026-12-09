/**
 * The minimal facade context the extracted `TokenStore` ops + observers read
 * from. The facade owns the state; it hands a single `internals` object (an
 * object literal binding its own fields/methods) to every free function.
 *
 * The change-batch machinery stays FACADE-owned: ops/observers trigger a change
 * ONLY through `bumpAndNotify` / `batchNotifications`. `pendingChange`, the
 * version counters, and the ResolutionCache invalidation cadence never leave the
 * facade — this interface exposes the entry points, not the state behind them.
 *
 * CONTRACT for op authors: the raw `ySets`/`yTokenThemes`/`yTokenThemeGroups`/…
 * handles below are exposed for direct CRDT mutation, but a write to any of them
 * is only half an operation. Every mutation that changes canonical state MUST
 * be paired with a `bumpAndNotify(...)` (directly, or inside a
 * `batchNotifications(...)` wrapper) so the version counter advances and the
 * ResolutionCache invalidates — a silent Y.Map write that skips it leaves
 * resolvers reading a stale snapshot (the snapshot-cache key embeds the version
 * counter). Nothing here structurally enforces this; it is the discipline the
 * change-batch owner relies on.
 */

import type * as Y from 'yjs';
import type {
  MaterializedTokenSet,
  TokenThemeGroup,
  TokenTheme,
  TokenStoreOptions,
} from './types';
import type { PersistentOrderedMap } from '../collections/PersistentOrderedMap';
import type { NameOwnershipIndex } from './NameOwnershipIndex';
import type { TokenDependencyIndex } from './TokenDependencyIndex';
import type { TokenPreviewStore } from './preview/TokenPreviewStore';
import type { ResolutionCache } from './ResolutionCache';
import type { TokenStoreChangeInput } from './storeChanges';
import type { TokenSetState } from './tokenSetState';
import type { FlatTokenState } from './flatTokenState';

export interface TokenStoreInternals {
  // --- Y.Doc backing ---
  readonly ydoc: Y.Doc;
  readonly ySets: Y.Map<Y.Map<unknown>>;
  /** Flat tokens root (`TOKENS_ROOT`): TokenId → record carrying its `setId`. */
  readonly yTokens: Y.Map<Y.Map<unknown>>;
  readonly yTokenThemes: Y.Map<Y.Map<unknown>>;
  readonly yTokenThemeGroups: Y.Map<Y.Map<unknown>>;
  readonly yActiveTokenThemes: Y.Map<string>;
  readonly ySetStatuses: Y.Map<string>;
  readonly origin: unknown;

  // --- collaborators ---
  readonly ownershipIndex: NameOwnershipIndex;
  readonly dependencyIndex: TokenDependencyIndex;
  readonly previewStore: TokenPreviewStore;
  readonly resolutionCache: ResolutionCache;
  readonly tokenIdGenerator: () => string;
  readonly onTokenStoreWork: TokenStoreOptions['onTokenStoreWork'];

  // --- canonical set-state map (mutated in place) ---
  readonly setStates: Map<string, TokenSetState>;
  /** Decoded flat records + per-Set membership (mutated in place). */
  readonly flatTokens: FlatTokenState;

  // --- reassignable shadow maps (get/set — the facade owns the field) ---
  getSetSnapshots(): PersistentOrderedMap<string, MaterializedTokenSet>;
  setSetSnapshots(
    next: PersistentOrderedMap<string, MaterializedTokenSet>,
  ): void;
  getTokenThemeShadow(): PersistentOrderedMap<string, TokenTheme>;
  setTokenThemeShadow(next: PersistentOrderedMap<string, TokenTheme>): void;
  getTokenThemeGroupShadow(): PersistentOrderedMap<string, TokenThemeGroup>;
  setTokenThemeGroupShadow(
    next: PersistentOrderedMap<string, TokenThemeGroup>,
  ): void;
  /** Effective membership, including themes without a user-defined group. */
  getTokenThemeGroups(): ReadonlyMap<string, TokenThemeGroup>;
  getActiveTokenThemesShadow(): PersistentOrderedMap<string, string>;
  setActiveModesShadow(next: PersistentOrderedMap<string, string>): void;
  clearSetOrderCache(): void;

  // --- baseFontSize raw accessors (distinct from the public validated setter) ---
  getBaseFontSizeValue(): number;
  setBaseFontSizeValue(value: number): void;

  // --- change-batch machinery (facade OWNS the version/pending state) ---
  bumpAndNotify(input: TokenStoreChangeInput): void;
  batchNotifications<T>(fn: () => T): T;
}
