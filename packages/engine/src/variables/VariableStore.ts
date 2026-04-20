import { resolveFromContext } from './resolution';
import { promoteLegacyDimension } from './migration';
import type { BindingTarget } from './binding/targets';
import type {
  Variable,
  VariableSet,
  VariableMode,
  VariableCollection,
  VariableStoreSnapshot,
  ResolvedValue,
  SetStatus,
} from './types';

export class VariableStore {
  private sets = new Map<string, VariableSet>();
  private modes = new Map<string, VariableMode>();
  private collections = new Map<string, VariableCollection>();
  private activeModes = new Map<string, string>(); // collectionId → modeId

  private setOrder: string[] = [];
  private setStatuses = new Map<string, SetStatus>();

  private flatContext = new Map<string, Variable>();
  private contextCache = new Map<string, Map<string, Variable>>();
  private version = 0;

  // --- Sets CRUD ---

  addSet(set: VariableSet): void {
    const isNew = !this.sets.has(set.id);
    this.sets.set(set.id, set);
    if (isNew) {
      this.setOrder.push(set.id);
      // setStatuses default = 'enabled' (implied by getSetStatus fallback)
    }
    this.version++;
    this.invalidateAndRebuild();
  }

  updateSet(id: string, partial: Partial<Omit<VariableSet, 'id'>>): void {
    const set = this.sets.get(id);
    if (!set) return;
    Object.assign(set, partial);
    this.version++;
    this.invalidateAndRebuild();
  }

  removeSet(id: string): void {
    if (!this.sets.has(id)) return;
    this.sets.delete(id);
    this.setOrder = this.setOrder.filter((sid) => sid !== id);
    this.setStatuses.delete(id);
    this.version++;
    this.invalidateAndRebuild();
  }

  getSet(id: string): VariableSet | undefined {
    return this.sets.get(id);
  }

  getSets(): ReadonlyMap<string, VariableSet> {
    return this.sets;
  }

  // --- Set order + status ---

  getSetOrder(): readonly string[] {
    return this.setOrder;
  }

  reorderSets(newOrder: string[]): void {
    if (newOrder.length !== this.setOrder.length) {
      throw new Error(`reorderSets: expected ${this.setOrder.length} IDs, got ${newOrder.length}`);
    }
    const seen = new Set<string>();
    for (const id of newOrder) {
      if (seen.has(id)) throw new Error(`reorderSets: duplicate ID ${id}`);
      if (!this.sets.has(id)) throw new Error(`reorderSets: unknown ID ${id}`);
      seen.add(id);
    }
    this.setOrder = [...newOrder];
    this.version++;
    this.invalidateAndRebuild();
  }

  getSetStatus(id: string): SetStatus {
    return this.setStatuses.get(id) ?? 'enabled';
  }

  setSetStatus(id: string, status: SetStatus): void {
    if (!this.sets.has(id)) return;
    this.setStatuses.set(id, status);
    this.version++;
    this.invalidateAndRebuild();
  }

  // --- Variables within sets ---

  setVariable(setId: string, path: string, variable: Variable): void {
    if (!path.trim()) return;
    const set = this.sets.get(setId);
    if (!set) return;
    set.variables[path] = variable;
    this.version++;
    this.invalidateAndRebuild();
  }

  removeVariable(setId: string, path: string): void {
    const set = this.sets.get(setId);
    if (!set) return;
    delete set.variables[path];
    this.version++;
    this.invalidateAndRebuild();
  }

  getVariable(setId: string, path: string): Variable | undefined {
    return this.sets.get(setId)?.variables[path];
  }

  // --- Variable Modes CRUD ---

  addVariableMode(mode: VariableMode): void {
    this.modes.set(mode.id, mode);
    this.version++;
    this.invalidateAndRebuild();
  }

  updateVariableMode(id: string, partial: Partial<Omit<VariableMode, 'id'>>): void {
    const mode = this.modes.get(id);
    if (!mode) return;
    Object.assign(mode, partial);
    this.version++;
    this.invalidateAndRebuild();
  }

  removeVariableMode(id: string): void {
    if (!this.modes.has(id)) return;
    this.modes.delete(id);
    this.version++;
    this.invalidateAndRebuild();
  }

  getVariableMode(id: string): VariableMode | undefined {
    return this.modes.get(id);
  }

  getVariableModes(): ReadonlyMap<string, VariableMode> {
    return this.modes;
  }

  // --- Variable Collections ---

  addVariableCollection(collection: VariableCollection): void {
    this.collections.set(collection.id, collection);
    this.version++;
  }

  updateVariableCollection(id: string, partial: Partial<Omit<VariableCollection, 'id'>>): void {
    const collection = this.collections.get(id);
    if (!collection) return;
    Object.assign(collection, partial);
    this.version++;
  }

  removeVariableCollection(id: string): void {
    if (!this.collections.has(id)) return;
    this.collections.delete(id);
    this.version++;
  }

  getVariableCollection(id: string): VariableCollection | undefined {
    return this.collections.get(id);
  }

  getVariableCollections(): ReadonlyMap<string, VariableCollection> {
    return this.collections;
  }

  // --- Active variable mode management ---

  setActiveVariableMode(collectionId: string, modeId: string): void {
    this.activeModes.set(collectionId, modeId);
    this.version++;
    this.invalidateAndRebuild();
  }

  getActiveVariableModes(): ReadonlyMap<string, string> {
    return this.activeModes;
  }

  // --- Resolution ---

  resolve(path: string): ResolvedValue | undefined {
    return resolveFromContext(path, this.flatContext);
  }

  resolveWithOverrides(
    path: string,
    overrides: Record<string, string>,
  ): ResolvedValue | undefined {
    const cacheKey = this.buildCacheKey(overrides);
    let context = this.contextCache.get(cacheKey);

    if (!context) {
      const mergedActiveModes = new Map(this.activeModes);
      for (const [collectionId, modeId] of Object.entries(overrides)) {
        mergedActiveModes.set(collectionId, modeId);
      }
      context = this.buildFlatContext(mergedActiveModes);
      this.contextCache.set(cacheKey, context);
    }

    return resolveFromContext(path, context);
  }

  /**
   * Get the flat context for a given set of per-node mode overrides.
   * Used by propagation when a node or its ancestors have VariableModeOverridesComponent.
   * Cached — same overrides combo returns the same map.
   */
  getContextWithOverrides(overrides: Record<string, string>): Map<string, Variable> {
    const cacheKey = this.buildCacheKey(overrides);
    let context = this.contextCache.get(cacheKey);

    if (!context) {
      const mergedActiveModes = new Map(this.activeModes);
      for (const [collectionId, modeId] of Object.entries(overrides)) {
        mergedActiveModes.set(collectionId, modeId);
      }
      context = this.buildFlatContext(mergedActiveModes);
      this.contextCache.set(cacheKey, context);
    }

    return context;
  }

  // --- Flat context ---

  getFlatContext(): ReadonlyMap<string, Variable> {
    return this.flatContext;
  }

  rebuildFlatContext(): void {
    this.flatContext = this.buildFlatContext(this.activeModes);
  }

  // --- Version ---

  getVersion(): number {
    return this.version;
  }

  // --- Snapshot ---

  snapshot(): VariableStoreSnapshot {
    return {
      sets: structuredClone(this.sets),
      modes: structuredClone(this.modes),
      collections: structuredClone(this.collections),
      activeModes: new Map(this.activeModes),
      setOrder: [...this.setOrder],
      setStatuses: new Map(this.setStatuses),
    };
  }

  restore(snapshot: VariableStoreSnapshot): void {
    this.sets = structuredClone(snapshot.sets);
    this.modes = structuredClone(snapshot.modes);
    this.collections = structuredClone(snapshot.collections);
    this.activeModes = new Map(snapshot.activeModes);
    this.setOrder = [...(snapshot.setOrder ?? Array.from(this.sets.keys()))];
    this.setStatuses = new Map(snapshot.setStatuses ?? []);
    this.rebuildFlatContext();
    this.contextCache.clear();
    this.version++;
  }

  // --- Migration ---

  /**
   * Promote every `dimension`-typed variable in this store to a specific
   * subtype, using the caller-provided binding hints. The hints callback
   * receives a variable path and returns all BindingTargets currently bound
   * to that variable across the workspace.
   */
  migrateLegacyDimensions(getBindingHints: (path: string) => BindingTarget[]): void {
    let mutated = false;
    for (const set of this.sets.values()) {
      for (const [path, variable] of Object.entries(set.variables)) {
        if (variable.type !== 'dimension') continue;
        const hints = getBindingHints(path);
        const promoted = promoteLegacyDimension(variable, hints);
        if (promoted !== variable) {
          set.variables[path] = promoted;
          mutated = true;
        }
      }
    }
    if (mutated) {
      this.version++;
      this.invalidateAndRebuild();
    }
  }

  // --- Private ---

  private invalidateAndRebuild(): void {
    this.contextCache.clear();
    this.rebuildFlatContext();
  }

  private buildFlatContext(activeModes: ReadonlyMap<string, string>): Map<string, Variable> {
    const context = new Map<string, Variable>();

    if (activeModes.size === 0) {
      // No modes configured — walk setOrder, skip disabled. Later overrides earlier.
      for (const setId of this.setOrder) {
        if (this.getSetStatus(setId) === 'disabled') continue;
        const set = this.sets.get(setId);
        if (!set) continue;
        for (const [path, variable] of Object.entries(set.variables)) {
          context.set(path, variable);
        }
      }
      return context;
    }

    // Collect all active modes (one per collection)
    for (const [, modeId] of activeModes) {
      const mode = this.modes.get(modeId);
      if (!mode) continue;

      // Gather enabled/source sets in order
      for (const setConfig of mode.selectedSets) {
        if (setConfig.status === 'disabled') continue;

        const set = this.sets.get(setConfig.setId);
        if (!set) continue;

        // Merge: later overrides earlier for same path
        for (const [path, variable] of Object.entries(set.variables)) {
          context.set(path, variable);
        }
      }
    }

    return context;
  }

  private buildCacheKey(overrides: Record<string, string>): string {
    const parts: string[] = [];
    // Include global active modes
    for (const [collectionId, modeId] of this.activeModes) {
      if (!(collectionId in overrides)) {
        parts.push(`${collectionId}:${modeId}`);
      }
    }
    // Include overrides
    for (const [collectionId, modeId] of Object.entries(overrides)) {
      parts.push(`${collectionId}:${modeId}`);
    }
    parts.sort();
    return parts.join('|');
  }
}
