/**
 * Yjs-backed VariableStore adapter. Mirrors the prior engine VariableStore
 * public API. Backing: three top-level Y.Maps — `sets`, `modes`,
 * `collections`. Each record is a shallow Y.Map with `sys:*` identity + one
 * bare JSON body field per domain concept (see §3.7 of the spec).
 *
 * Per-user state (`activeModes`, derived `setStatuses`) lives in Zustand
 * via the injected `VariableUIProvider` bridge — so each user can view
 * different themes independently once multiplayer lands.
 *
 * Resolver cache: `flatContext` + `enabledPaths` are lazily rebuilt and
 * invalidated on any observer tick. Cheap for typical workspaces.
 */

import * as Y from 'yjs';
import type {
  ResolvedValue,
  SetStatus,
  Variable,
  VariableCollection,
  VariableMode,
  VariableSet,
} from '@repo/engine/variables';
import { resolveFromContext } from '@repo/engine/variables';
import { transact } from './transact';
import type { VariableUIProvider } from './types';
import {
  COLLECTION_MODE_IDS,
  MODE_GROUP,
  MODE_SELECTED_SETS,
  SET_VARIABLES,
  SYS_ID,
  SYS_INDEX,
  SYS_NAME,
  SYS_VERSION,
  VAR_DESCRIPTION,
  VAR_SCOPES,
  VAR_TYPE,
  VAR_VALUE,
} from './variableKeys';
import {
  rebuildCollectionShadow,
  rebuildModeShadow,
  rebuildSetShadow,
} from './variableShadow';
import { indexAfter, sortedEntriesBySysIndex } from './FractionalIndex';
import { deepClone, shallowEqual } from './utils';

type Listener = () => void;

export class VariableStore {
  private readonly ydoc: Y.Doc;
  private readonly ySets: Y.Map<Y.Map<unknown>>;
  private readonly yModes: Y.Map<Y.Map<unknown>>;
  private readonly yCollections: Y.Map<Y.Map<unknown>>;
  private readonly origin: unknown;
  private readonly uiProvider: VariableUIProvider;

  private readonly setShadow = new Map<string, VariableSet>();
  private readonly modeShadow = new Map<string, VariableMode>();
  private readonly collectionShadow = new Map<string, VariableCollection>();

  private flatContext: Map<string, Variable> | null = null;
  private enabledPaths: Set<string> | null = null;
  private setOrderCache: readonly string[] | null = null;

  private baseFontSize = 16;
  private versionCounter = 0;

  private readonly listeners = new Set<Listener>();
  private unsubUI?: () => void;

  constructor(
    ydoc: Y.Doc,
    ySets: Y.Map<Y.Map<unknown>>,
    yModes: Y.Map<Y.Map<unknown>>,
    yCollections: Y.Map<Y.Map<unknown>>,
    origin: unknown,
    uiProvider: VariableUIProvider,
  ) {
    this.ydoc = ydoc;
    this.ySets = ySets;
    this.yModes = yModes;
    this.yCollections = yCollections;
    this.origin = origin;
    this.uiProvider = uiProvider;

    this.ySets.forEach((yMap, id) => this.setShadow.set(id, rebuildSetShadow(yMap)));
    this.yModes.forEach((yMap, id) => this.modeShadow.set(id, rebuildModeShadow(yMap)));
    this.yCollections.forEach((yMap, id) => this.collectionShadow.set(id, rebuildCollectionShadow(yMap)));

    this.ySets.observeDeep((events) => this.onSetsChanged(events));
    this.yModes.observeDeep(() => this.onModesChanged());
    this.yCollections.observeDeep(() => this.onCollectionsChanged());

    this.unsubUI = this.uiProvider.subscribe(() => {
      this.applySetStatusesFromActiveModes();
      this.invalidateCache();
      this.bumpAndNotify();
    });
  }

  destroy(): void {
    this.unsubUI?.();
  }

  // --- Version / subscribe ---

  getVersion(): number {
    return this.versionCounter;
  }

  subscribe(cb: Listener): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  // --- Sets ---

  getSets(): ReadonlyMap<string, VariableSet> {
    return this.setShadow;
  }

  getSet(id: string): VariableSet | undefined {
    return this.setShadow.get(id);
  }

  getSetOrder(): readonly string[] {
    if (!this.setOrderCache) {
      this.setOrderCache = sortedEntriesBySysIndex(this.ySets).map(([id]) => id);
    }
    return this.setOrderCache;
  }

  addSet(set: VariableSet): void {
    transact(this.ydoc, this.origin, () => {
      if (this.ySets.has(set.id)) return;
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, set.id);
      yMap.set(SYS_NAME, set.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(SYS_INDEX, indexAfter(this.lastSetIndex()));
      const yVars = new Y.Map<Y.Map<unknown>>();
      for (const [path, variable] of Object.entries(set.variables)) {
        yVars.set(path, this.buildVariableYMap(variable));
      }
      yMap.set(SET_VARIABLES, yVars);
      this.ySets.set(set.id, yMap);
    });
  }

  updateSet(id: string, partial: Partial<Omit<VariableSet, 'id'>>): void {
    transact(this.ydoc, this.origin, () => {
      const yMap = this.ySets.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
    });
  }

  removeSet(id: string): void {
    transact(this.ydoc, this.origin, () => {
      this.ySets.delete(id);
    });
  }

  reorderSets(newOrder: readonly string[]): void {
    transact(this.ydoc, this.origin, () => {
      let prev: string | null = null;
      for (const id of newOrder) {
        const yMap = this.ySets.get(id);
        if (!yMap) continue;
        const next = indexAfter(prev);
        yMap.set(SYS_INDEX, next);
        prev = next;
      }
    });
  }

  getSetStatus(id: string): SetStatus {
    return this.uiProvider.getSetStatus(id);
  }

  setSetStatus(id: string, status: SetStatus): void {
    if (!this.ySets.has(id)) return;
    const statuses = new Map<string, SetStatus>();
    for (const sid of this.setShadow.keys()) {
      statuses.set(sid, this.uiProvider.getSetStatus(sid));
    }
    statuses.set(id, status);
    this.uiProvider.clearAllActiveModes();
    this.uiProvider.setSetStatuses(statuses);
    this.invalidateCache();
    this.bumpAndNotify();
  }

  // --- Variables inside a set ---

  getVariable(setId: string, path: string): Variable | undefined {
    return this.setShadow.get(setId)?.variables[path];
  }

  setVariable(setId: string, path: string, variable: Variable): void {
    if (!path.trim()) return;
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(setId);
      if (!ySet) return;
      let yVars = ySet.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      if (!yVars) {
        yVars = new Y.Map<Y.Map<unknown>>();
        ySet.set(SET_VARIABLES, yVars);
      }
      const existing = yVars.get(path);
      if (existing) {
        patchVariableFields(existing, variable);
      } else {
        yVars.set(path, this.buildVariableYMap(variable));
      }
    });
  }

  removeVariable(setId: string, path: string): void {
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(setId);
      const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      yVars?.delete(path);
    });
  }

  /**
   * Minimal rename — moves the Y.Map entry to a new key. Consumer rewriting
   * (other variables' `{refs}` and node bindings) lives in pure engine
   * helpers and is invoked by higher-level store actions, not by this
   * method.
   */
  renameVariable(setId: string, oldPath: string, newPath: string): { conflict: boolean } {
    if (oldPath === newPath) return { conflict: false };
    let conflict = false;
    transact(this.ydoc, this.origin, () => {
      const ySet = this.ySets.get(setId);
      const yVars = ySet?.get(SET_VARIABLES) as Y.Map<Y.Map<unknown>> | undefined;
      if (!yVars) return;
      if (yVars.has(newPath)) { conflict = true; return; }
      const existing = yVars.get(oldPath);
      if (!existing) return;
      const clone = cloneYMap(existing);
      yVars.delete(oldPath);
      yVars.set(newPath, clone);
    });
    return { conflict };
  }

  // --- Modes ---

  getVariableMode(id: string): VariableMode | undefined {
    return this.modeShadow.get(id);
  }

  getVariableModes(): ReadonlyMap<string, VariableMode> {
    return this.modeShadow;
  }

  addVariableMode(mode: VariableMode): void {
    transact(this.ydoc, this.origin, () => {
      if (this.yModes.has(mode.id)) return;
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, mode.id);
      yMap.set(SYS_NAME, mode.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(MODE_GROUP, mode.group);
      yMap.set(MODE_SELECTED_SETS, [...mode.selectedSets]);
      this.yModes.set(mode.id, yMap);
    });
  }

  updateVariableMode(id: string, partial: Partial<Omit<VariableMode, 'id'>>): void {
    transact(this.ydoc, this.origin, () => {
      const yMap = this.yModes.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
      if (partial.group !== undefined) yMap.set(MODE_GROUP, partial.group);
      if (partial.selectedSets !== undefined) {
        yMap.set(MODE_SELECTED_SETS, deepClone(partial.selectedSets));
      }
    });
  }

  removeVariableMode(id: string): void {
    transact(this.ydoc, this.origin, () => {
      this.yModes.delete(id);
    });
  }

  // --- Collections ---

  getVariableCollection(id: string): VariableCollection | undefined {
    return this.collectionShadow.get(id);
  }

  getVariableCollections(): ReadonlyMap<string, VariableCollection> {
    return this.collectionShadow;
  }

  addVariableCollection(collection: VariableCollection): void {
    transact(this.ydoc, this.origin, () => {
      if (this.yCollections.has(collection.id)) return;
      const yMap = new Y.Map<unknown>();
      yMap.set(SYS_ID, collection.id);
      yMap.set(SYS_NAME, collection.name);
      yMap.set(SYS_VERSION, 1);
      yMap.set(COLLECTION_MODE_IDS, [...collection.modeIds]);
      this.yCollections.set(collection.id, yMap);
    });
  }

  updateVariableCollection(id: string, partial: Partial<Omit<VariableCollection, 'id'>>): void {
    transact(this.ydoc, this.origin, () => {
      const yMap = this.yCollections.get(id);
      if (!yMap) return;
      if (partial.name !== undefined) yMap.set(SYS_NAME, partial.name);
      if (partial.modeIds !== undefined) {
        yMap.set(COLLECTION_MODE_IDS, [...partial.modeIds]);
      }
    });
  }

  removeVariableCollection(id: string): void {
    transact(this.ydoc, this.origin, () => {
      this.yCollections.delete(id);
    });
  }

  // --- Active modes (per-user via UIProvider) ---

  getActiveVariableModes(): ReadonlyMap<string, string> {
    return this.uiProvider.getActiveModes();
  }

  setActiveVariableMode(collectionId: string, modeId: string): void {
    this.uiProvider.setActiveMode(collectionId, modeId);
    this.applySetStatusesFromActiveModes();
    this.invalidateCache();
    this.bumpAndNotify();
  }

  clearActiveVariableMode(collectionId: string): void {
    this.uiProvider.setActiveMode(collectionId, null);
    this.applySetStatusesFromActiveModes();
    this.invalidateCache();
    this.bumpAndNotify();
  }

  clearAllActiveVariableModes(): void {
    this.uiProvider.clearAllActiveModes();
    this.applySetStatusesFromActiveModes();
    this.invalidateCache();
    this.bumpAndNotify();
  }

  /**
   * Reapply `setStatuses` from the union of active modes' `selectedSets`.
   * Any set not covered by an active mode falls back to `disabled`.
   * Disabled-in-mode entries force disabled.
   */
  applySetStatusesFromActiveModes(): void {
    const next = new Map<string, SetStatus>();
    for (const id of this.setShadow.keys()) next.set(id, 'disabled');
    const active = this.uiProvider.getActiveModes();
    for (const [, modeId] of active) {
      const mode = this.modeShadow.get(modeId);
      if (!mode) continue;
      for (const cfg of mode.selectedSets) next.set(cfg.setId, cfg.status);
    }
    this.uiProvider.setSetStatuses(next);
  }

  // --- Resolver views ---

  getFlatContext(): ReadonlyMap<string, Variable> {
    if (!this.flatContext) this.rebuildCaches();
    if (!this.flatContext) {
      throw new Error('VariableStore: rebuildCaches did not populate flatContext');
    }
    return this.flatContext;
  }

  getEnabledPaths(): ReadonlySet<string> {
    if (!this.enabledPaths) this.rebuildCaches();
    if (!this.enabledPaths) {
      throw new Error('VariableStore: rebuildCaches did not populate enabledPaths');
    }
    return this.enabledPaths;
  }

  resolve(path: string): ResolvedValue | undefined {
    return resolveFromContext(path, this.getFlatContext());
  }

  // --- Base font size ---

  getBaseFontSize(): number {
    return this.baseFontSize;
  }

  setBaseFontSize(v: number): void {
    if (!Number.isFinite(v) || v <= 0) return;
    this.baseFontSize = v;
    this.invalidateCache();
    this.bumpAndNotify();
  }

  // --- Internals ---

  private lastSetIndex(): string | null {
    const entries = sortedEntriesBySysIndex(this.ySets);
    const last = entries[entries.length - 1];
    return last ? (last[1].get(SYS_INDEX) as string | undefined) ?? null : null;
  }

  private buildVariableYMap(variable: Variable): Y.Map<unknown> {
    const yVar = new Y.Map<unknown>();
    yVar.set(VAR_TYPE, variable.type);
    if (variable.description !== undefined) yVar.set(VAR_DESCRIPTION, variable.description);
    if (variable.scopes !== undefined) yVar.set(VAR_SCOPES, [...variable.scopes]);
    yVar.set(VAR_VALUE, deepClone(variable.value));
    return yVar;
  }

  private onSetsChanged(events: Y.YEvent<Y.AbstractType<unknown>>[]): void {
    const changedSetIds = new Set<string>();
    for (const event of events) {
      if (event.target === this.ySets) {
        for (const [key, change] of event.changes.keys) {
          if (change.action === 'delete') this.setShadow.delete(key);
          else changedSetIds.add(key);
        }
      } else {
        const setId = String(event.path[0]);
        changedSetIds.add(setId);
      }
    }
    for (const setId of changedSetIds) {
      const ySet = this.ySets.get(setId);
      if (ySet) this.setShadow.set(setId, rebuildSetShadow(ySet));
    }
    // `observeDeep` fires for both set-level changes (add/remove, sys:index)
    // and variable-level changes. Invalidate set-order + caches on every tick.
    this.setOrderCache = null;
    this.invalidateCache();
    this.bumpAndNotify();
  }

  private onModesChanged(): void {
    this.modeShadow.clear();
    this.yModes.forEach((yMap, id) => this.modeShadow.set(id, rebuildModeShadow(yMap)));
    this.invalidateCache();
    this.bumpAndNotify();
  }

  private onCollectionsChanged(): void {
    this.collectionShadow.clear();
    this.yCollections.forEach((yMap, id) => this.collectionShadow.set(id, rebuildCollectionShadow(yMap)));
    // Collections don't alter cascade — no cache invalidation (§5.1).
    this.bumpAndNotify();
  }

  private invalidateCache(): void {
    this.flatContext = null;
    this.enabledPaths = null;
  }

  private rebuildCaches(): void {
    const context = new Map<string, Variable>();
    const enabled = new Set<string>();
    for (const setId of this.getSetOrder()) {
      const status = this.uiProvider.getSetStatus(setId);
      if (status === 'disabled') continue;
      const set = this.setShadow.get(setId);
      if (!set) continue;
      for (const [path, variable] of Object.entries(set.variables)) {
        context.set(path, variable);
        if (status === 'enabled') enabled.add(path);
        else enabled.delete(path);
      }
    }
    this.flatContext = context;
    this.enabledPaths = enabled;
  }

  private bumpAndNotify(): void {
    this.versionCounter++;
    for (const cb of [...this.listeners]) cb();
  }
}

// ---------------------------------------------------------------------------

function cloneYMap(src: Y.Map<unknown>): Y.Map<unknown> {
  const dst = new Y.Map<unknown>();
  src.forEach((v, k) => dst.set(k, v));
  return dst;
}

/**
 * Patch an existing variable Y.Map in place — only writes fields whose
 * incoming value differs from the current one. Preserves CRDT history on
 * unchanged fields and avoids bumping the Y.Map version for no-op edits.
 */
function patchVariableFields(yMap: Y.Map<unknown>, v: Variable): void {
  if (yMap.get(VAR_TYPE) !== v.type) yMap.set(VAR_TYPE, v.type);
  if (!shallowEqual(yMap.get(VAR_VALUE), v.value)) {
    yMap.set(VAR_VALUE, deepClone(v.value));
  }
  if (yMap.get(VAR_DESCRIPTION) !== v.description) {
    if (v.description === undefined) yMap.delete(VAR_DESCRIPTION);
    else yMap.set(VAR_DESCRIPTION, v.description);
  }
  if (!shallowEqual(yMap.get(VAR_SCOPES), v.scopes)) {
    if (v.scopes === undefined) yMap.delete(VAR_SCOPES);
    else yMap.set(VAR_SCOPES, [...v.scopes]);
  }
}
