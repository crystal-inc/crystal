import { resolveFromContext } from './resolution';
import type {
  Variable,
  VariableSet,
  VariableTheme,
  VariableThemeGroup,
  VariableStoreSnapshot,
  ResolvedValue,
} from './types';

export class VariableStore {
  private sets = new Map<string, VariableSet>();
  private themes = new Map<string, VariableTheme>();
  private themeGroups = new Map<string, VariableThemeGroup>();
  private activeThemes = new Map<string, string>(); // groupId → themeId

  private flatContext = new Map<string, Variable>();
  private contextCache = new Map<string, Map<string, Variable>>();
  private version = 0;

  // --- Sets CRUD ---

  addSet(set: VariableSet): void {
    this.sets.set(set.id, set);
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
    this.version++;
    this.invalidateAndRebuild();
  }

  getSet(id: string): VariableSet | undefined {
    return this.sets.get(id);
  }

  getSets(): ReadonlyMap<string, VariableSet> {
    return this.sets;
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

  // --- Variable Themes CRUD ---

  addVariableTheme(theme: VariableTheme): void {
    this.themes.set(theme.id, theme);
    this.version++;
    this.invalidateAndRebuild();
  }

  updateVariableTheme(id: string, partial: Partial<Omit<VariableTheme, 'id'>>): void {
    const theme = this.themes.get(id);
    if (!theme) return;
    Object.assign(theme, partial);
    this.version++;
    this.invalidateAndRebuild();
  }

  removeVariableTheme(id: string): void {
    if (!this.themes.has(id)) return;
    this.themes.delete(id);
    this.version++;
    this.invalidateAndRebuild();
  }

  getVariableTheme(id: string): VariableTheme | undefined {
    return this.themes.get(id);
  }

  getVariableThemes(): ReadonlyMap<string, VariableTheme> {
    return this.themes;
  }

  // --- Variable Theme Groups ---

  addVariableThemeGroup(group: VariableThemeGroup): void {
    this.themeGroups.set(group.id, group);
    this.version++;
  }

  updateVariableThemeGroup(id: string, partial: Partial<Omit<VariableThemeGroup, 'id'>>): void {
    const group = this.themeGroups.get(id);
    if (!group) return;
    Object.assign(group, partial);
    this.version++;
  }

  removeVariableThemeGroup(id: string): void {
    if (!this.themeGroups.has(id)) return;
    this.themeGroups.delete(id);
    this.version++;
  }

  getVariableThemeGroup(id: string): VariableThemeGroup | undefined {
    return this.themeGroups.get(id);
  }

  getVariableThemeGroups(): ReadonlyMap<string, VariableThemeGroup> {
    return this.themeGroups;
  }

  // --- Active variable theme management ---

  setActiveVariableTheme(groupId: string, themeId: string): void {
    this.activeThemes.set(groupId, themeId);
    this.version++;
    this.invalidateAndRebuild();
  }

  getActiveVariableThemes(): ReadonlyMap<string, string> {
    return this.activeThemes;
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
      const mergedActiveThemes = new Map(this.activeThemes);
      for (const [groupId, themeId] of Object.entries(overrides)) {
        mergedActiveThemes.set(groupId, themeId);
      }
      context = this.buildFlatContext(mergedActiveThemes);
      this.contextCache.set(cacheKey, context);
    }

    return resolveFromContext(path, context);
  }

  /**
   * Get the flat context for a given set of per-node theme overrides.
   * Used by propagation when a node or its ancestors have VariableThemeOverridesComponent.
   * Cached — same overrides combo returns the same map.
   */
  getContextWithOverrides(overrides: Record<string, string>): Map<string, Variable> {
    const cacheKey = this.buildCacheKey(overrides);
    let context = this.contextCache.get(cacheKey);

    if (!context) {
      const mergedActiveThemes = new Map(this.activeThemes);
      for (const [groupId, themeId] of Object.entries(overrides)) {
        mergedActiveThemes.set(groupId, themeId);
      }
      context = this.buildFlatContext(mergedActiveThemes);
      this.contextCache.set(cacheKey, context);
    }

    return context;
  }

  // --- Flat context ---

  getFlatContext(): ReadonlyMap<string, Variable> {
    return this.flatContext;
  }

  rebuildFlatContext(): void {
    this.flatContext = this.buildFlatContext(this.activeThemes);
  }

  // --- Version ---

  getVersion(): number {
    return this.version;
  }

  // --- Snapshot ---

  snapshot(): VariableStoreSnapshot {
    return {
      sets: structuredClone(this.sets),
      themes: structuredClone(this.themes),
      themeGroups: structuredClone(this.themeGroups),
      activeThemes: new Map(this.activeThemes),
    };
  }

  restore(snapshot: VariableStoreSnapshot): void {
    this.sets = structuredClone(snapshot.sets);
    this.themes = structuredClone(snapshot.themes);
    this.themeGroups = structuredClone(snapshot.themeGroups);
    this.activeThemes = new Map(snapshot.activeThemes);
    this.rebuildFlatContext();
    this.contextCache.clear();
    this.version++;
  }

  // --- Private ---

  private invalidateAndRebuild(): void {
    this.contextCache.clear();
    this.rebuildFlatContext();
  }

  private buildFlatContext(activeThemes: ReadonlyMap<string, string>): Map<string, Variable> {
    const context = new Map<string, Variable>();

    if (activeThemes.size === 0) {
      // No themes configured — include all variables from all sets
      for (const [, set] of this.sets) {
        for (const [path, variable] of Object.entries(set.variables)) {
          context.set(path, variable);
        }
      }
      return context;
    }

    // Collect all active themes (one per group)
    for (const [, themeId] of activeThemes) {
      const theme = this.themes.get(themeId);
      if (!theme) continue;

      // Gather enabled/source sets in order
      for (const setConfig of theme.selectedSets) {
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
    // Include global active themes
    for (const [groupId, themeId] of this.activeThemes) {
      if (!(groupId in overrides)) {
        parts.push(`${groupId}:${themeId}`);
      }
    }
    // Include overrides
    for (const [groupId, themeId] of Object.entries(overrides)) {
      parts.push(`${groupId}:${themeId}`);
    }
    parts.sort();
    return parts.join('|');
  }
}
