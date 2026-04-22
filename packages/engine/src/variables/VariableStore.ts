import { resolveFromContext } from './resolution';
import { promoteLegacyDimension } from './migration';
import { collectReferencedPaths } from './usage';
import type { BindingTarget } from './binding/targets';
import type { BaseNode } from '../nodes/types';
import type {
  Variable,
  VariableSet,
  VariableMode,
  VariableCollection,
  VariableStoreSnapshot,
  ResolvedValue,
  SetStatus,
} from './types';

export interface RemapGraph {
  getAllNodes(): ReadonlyMap<string, BaseNode>;
  updateComponent(id: string, key: 'variableBindings', partial: { bindings: Record<string, { variablePath: string; expectedType: string; subField?: string }> }): void;
}

export interface RemapOptions {
  /** When true, rewrite every consumer (other variables + node bindings). */
  updateConsumers: boolean;
  /** Optional graph for rewriting node bindings. When omitted, only variable-to-variable refs are rewritten. */
  graph?: RemapGraph;
  /** Multi-page version — when provided, used instead of `graph`. */
  pages?: Iterable<{ id: string; graph: RemapGraph }>;
}

export interface RemapReport {
  oldPath: string;
  newPath: string;
  variablesUpdated: string[]; // dot-paths of variables whose TypedValue was rewritten
  nodesUpdated: string[]; // node IDs whose variableBindings were rewritten
  conflict: boolean; // true if newPath already existed in the same set
}

/**
 * Deep-clone a TypedValue (or any plain object/array), rewriting every
 * reference to `oldPath` into `newPath`. Handles raw/reference/expression/
 * modifier kinds, recurses into composite sub-fields and arrays.
 */
function rewriteRefsInTypedValue(value: unknown, oldPath: string, newPath: string): unknown {
  if (value === null || typeof value !== 'object') return value;
  if ('kind' in value) {
    const tv = value as Record<string, unknown> & { kind: string };
    switch (tv.kind) {
      case 'raw': {
        const next = rewriteRefsInTypedValue(tv.value, oldPath, newPath);
        return next === tv.value ? tv : { ...tv, value: next };
      }
      case 'reference':
        return tv.path === oldPath ? { ...tv, path: newPath } : tv;
      case 'expression': {
        const nextExpr = rewriteExpression(tv.expr as string, oldPath, newPath);
        return nextExpr === tv.expr ? tv : { ...tv, expr: nextExpr };
      }
      case 'modifier': {
        const base = rewriteRefsInTypedValue(tv.base, oldPath, newPath);
        const mixWith = rewriteRefsInTypedValue(tv.mixWith, oldPath, newPath);
        return base === tv.base && mixWith === tv.mixWith ? tv : { ...tv, base, mixWith };
      }
      default:
        return tv;
    }
  }
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((v) => {
      const r = rewriteRefsInTypedValue(v, oldPath, newPath);
      if (r !== v) changed = true;
      return r;
    });
    return changed ? next : value;
  }
  let changed = false;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(value)) {
    const prev = (value as Record<string, unknown>)[k];
    const next = rewriteRefsInTypedValue(prev, oldPath, newPath);
    if (next !== prev) changed = true;
    out[k] = next;
  }
  return changed ? out : value;
}

function rewriteExpression(expr: string, oldPath: string, newPath: string): string {
  // Replace both {oldPath} and $oldPath forms.
  const escaped = oldPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return expr
    .replace(new RegExp(`\\{${escaped}\\}`, 'g'), `{${newPath}}`)
    .replace(new RegExp(`\\$${escaped}(?=\\W|$)`, 'g'), `$${newPath}`);
}

export { rewriteRefsInTypedValue, rewriteExpression };

export class VariableStore {
  private sets = new Map<string, VariableSet>();
  private modes = new Map<string, VariableMode>();
  private collections = new Map<string, VariableCollection>();
  private activeModes = new Map<string, string>(); // collectionId → modeId

  private setOrder: string[] = [];
  private setStatuses = new Map<string, SetStatus>();

  /** Base font size (px) used by rem-unit resolution. Defaults to 16. */
  private baseFontSize = 16;

  private flatContext = new Map<string, Variable>();
  /**
   * Paths whose WINNING cascade source is an `enabled` (Active) set. Paths
   * from `source` (Reference) sets stay in `flatContext` so `{refs}` resolve,
   * but aren't in this set — direct node bindings to such paths are treated
   * as unresolved by `propagation.ts`.
   */
  private enabledPaths = new Set<string>();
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

  /**
   * Atomically rename a variable within a set and optionally rewrite every
   * consumer (other variables + node bindings + gradient refs + modifier bases).
   *
   * Cross-set references to the renamed path are ALWAYS rewritten — the path
   * string is global across the store. Only the leaf `setId` is where the
   * variable lives, but `{colors.brand.primary}` refs from any set resolve
   * globally via cascade.
   *
   * Returns a report of what changed. If `newPath` already exists in the same
   * set → { conflict: true }, nothing mutated, caller should block and report
   * duplicate error to the user.
   */
  renameVariable(
    setId: string,
    oldPath: string,
    newPath: string,
    opts: RemapOptions,
  ): RemapReport {
    const set = this.sets.get(setId);
    if (!set) {
      return { oldPath, newPath, variablesUpdated: [], nodesUpdated: [], conflict: false };
    }
    const variable = set.variables[oldPath];
    if (!variable) {
      return { oldPath, newPath, variablesUpdated: [], nodesUpdated: [], conflict: false };
    }
    if (oldPath !== newPath && set.variables[newPath]) {
      return { oldPath, newPath, variablesUpdated: [], nodesUpdated: [], conflict: true };
    }

    // Step 1: move the variable inside its set.
    delete set.variables[oldPath];
    set.variables[newPath] = { ...variable, name: newPath };

    const variablesUpdated: string[] = [];
    const nodesUpdated: string[] = [];

    if (opts.updateConsumers && oldPath !== newPath) {
      // Step 2: rewrite other variables (every set) that reference oldPath.
      for (const s of this.sets.values()) {
        for (const [path, v] of Object.entries(s.variables)) {
          const refs = collectReferencedPaths(v.value);
          if (!refs.includes(oldPath)) continue;
          s.variables[path] = {
            ...v,
            value: rewriteRefsInTypedValue(v.value, oldPath, newPath) as typeof v.value,
          };
          variablesUpdated.push(path);
        }
      }

      // Step 3: rewrite node bindings.
      const rewriteGraph = (g: RemapGraph): void => {
        for (const [, node] of g.getAllNodes()) {
          const bindings = node.components.variableBindings?.bindings;
          if (!bindings) continue;
          let mutated = false;
          const next: Record<string, { variablePath: string; expectedType: string; subField?: string }> = {};
          for (const [key, binding] of Object.entries(bindings)) {
            if (binding.variablePath === oldPath) {
              next[key] = { ...binding, variablePath: newPath };
              mutated = true;
            } else {
              next[key] = binding;
            }
          }
          if (mutated) {
            g.updateComponent(node.id, 'variableBindings', { bindings: next });
            nodesUpdated.push(node.id);
          }
        }
      };
      if (opts.pages) {
        for (const page of opts.pages) rewriteGraph(page.graph);
      } else if (opts.graph) {
        rewriteGraph(opts.graph);
      }
    }

    this.version++;
    this.invalidateAndRebuild();

    return {
      oldPath,
      newPath,
      variablesUpdated,
      nodesUpdated,
      conflict: false,
    };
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

  /** Clear the active mode for a collection (no mode applied for it). */
  clearActiveVariableMode(collectionId: string): void {
    if (!this.activeModes.has(collectionId)) return;
    this.activeModes.delete(collectionId);
    this.version++;
    this.invalidateAndRebuild();
  }

  /** Clear EVERY collection's active mode in one pass. Used when the user
   *  manually overrides set statuses — exits theme context the moment any
   *  set is toggled. */
  clearAllActiveVariableModes(): void {
    if (this.activeModes.size === 0) return;
    this.activeModes.clear();
    this.version++;
    this.invalidateAndRebuild();
  }

  getActiveVariableModes(): ReadonlyMap<string, string> {
    return this.activeModes;
  }

  /**
   * Recompute every live set status from the currently active modes: first
   * disable every set, then re-enable (or mark as `source`) the ones listed
   * by any active mode. Later active modes override earlier ones for the
   * same set.
   *
   * Callers should invoke this right after `setActiveVariableMode` or
   * `clearActiveVariableMode` so that activating a theme disables sets it
   * doesn't list (instead of leaving them on from the prior cascade). When
   * no modes are active, every set ends up disabled — "no theme context
   * means nothing is selected by a theme."
   *
   * Writes the `setStatuses` Map directly and triggers ONE cache
   * invalidation at the end, to avoid the O(N) rebuilds that would occur
   * if we routed every write through `setSetStatus`.
   */
  applySetStatusesFromActiveModes(): void {
    for (const setId of this.setOrder) {
      this.setStatuses.set(setId, 'disabled');
    }
    for (const modeId of this.activeModes.values()) {
      const mode = this.modes.get(modeId);
      if (!mode) continue;
      for (const cfg of mode.selectedSets) {
        if (cfg.status === 'disabled') continue;
        if (!this.sets.has(cfg.setId)) continue;
        this.setStatuses.set(cfg.setId, cfg.status);
      }
    }
    this.version++;
    this.invalidateAndRebuild();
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

  /**
   * Paths directly resolvable for node bindings (winning cascade source is
   * `enabled` / Active). `source` (Reference) sets contribute to `flatContext`
   * for `{refs}` but NOT to this set.
   */
  getEnabledPaths(): ReadonlySet<string> {
    return this.enabledPaths;
  }

  rebuildFlatContext(): void {
    const { context, enabledPaths } = this.buildFlatContextAndEnabled(this.activeModes);
    this.flatContext = context;
    this.enabledPaths = enabledPaths;
  }

  // --- Base font size (rem-unit resolution) ---

  getBaseFontSize(): number {
    return this.baseFontSize;
  }

  setBaseFontSize(value: number): void {
    if (!Number.isFinite(value) || value <= 0) return;
    this.baseFontSize = value;
    this.version++;
    this.invalidateAndRebuild();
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
      baseFontSize: this.baseFontSize,
    };
  }

  restore(snapshot: VariableStoreSnapshot): void {
    this.sets = structuredClone(snapshot.sets);
    this.modes = structuredClone(snapshot.modes);
    this.collections = structuredClone(snapshot.collections);
    this.activeModes = new Map(snapshot.activeModes);
    this.setOrder = [...(snapshot.setOrder ?? Array.from(this.sets.keys()))];
    this.setStatuses = new Map(snapshot.setStatuses ?? []);
    this.baseFontSize = snapshot.baseFontSize ?? 16;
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
    return this.buildFlatContextAndEnabled(activeModes).context;
  }

  /**
   * Walk every non-disabled set and build:
   *  - `context`: path → Variable from the WINNING (latest-in-order) set,
   *    including both `enabled` and `source` sets. Used by reference
   *    resolution so `{refs}` work.
   *  - `enabledPaths`: subset of the above whose winning set is `enabled`.
   *    Used by binding resolution — paths only winning via `source` don't
   *    feed node properties directly.
   */
  private buildFlatContextAndEnabled(
    activeModes: ReadonlyMap<string, string>,
  ): { context: Map<string, Variable>; enabledPaths: Set<string> } {
    const context = new Map<string, Variable>();
    const enabledPaths = new Set<string>();

    const apply = (setId: string, status: SetStatus) => {
      if (status === 'disabled') return;
      const set = this.sets.get(setId);
      if (!set) return;
      for (const [path, variable] of Object.entries(set.variables)) {
        context.set(path, variable);
        if (status === 'enabled') {
          enabledPaths.add(path);
        } else {
          // Later winning source set overrides any earlier enabled definition
          // of the same path for the *direct* binding purpose.
          enabledPaths.delete(path);
        }
      }
    };

    if (activeModes.size === 0) {
      for (const setId of this.setOrder) {
        apply(setId, this.getSetStatus(setId));
      }
    } else {
      for (const [, modeId] of activeModes) {
        const mode = this.modes.get(modeId);
        if (!mode) continue;
        for (const setConfig of mode.selectedSets) {
          apply(setConfig.setId, setConfig.status);
        }
      }
    }

    return { context, enabledPaths };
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
