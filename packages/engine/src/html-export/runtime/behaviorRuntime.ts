import { sameTwinBehaviorEntry } from '../twin/behaviorEntry';
import type { TwinBehaviorEntry } from '../twin/types';
import { buildBodyIndex, instanceScopeOf, type BodyIndex } from './bodyIndex';
import { compileEntryWithScript } from './compileEntry';
import { createCrystalApi } from './crystalApi';
import { installEntryScope, type EntryBinding } from './entryScope';
import {
  errorMessage,
  type BehaviorHostAdapter,
  type CompiledEntry,
  type CrystalApi,
  type EntryCleanup,
} from './types';

export interface BehaviorRuntimeOptions {
  readonly window: Window;
  readonly root: ParentNode;
  readonly host: BehaviorHostAdapter;
  /** Default `compileEntryWithScript(window, js)`. */
  readonly compile?: (js: string) => CompiledEntry;
}

export interface BehaviorRuntime {
  /** Diff by entryId on code, target, enabled, params and refs; unchanged entries are untouched. */
  setEntries(entries: readonly TwinBehaviorEntry[]): void;
  /** After the DOM changed: release lost bindings, run new targets. */
  reconcileTargets(): void;
  /** Run cleanups for bindings inside a subtree about to leave. */
  releaseWithin(removed: Element): void;
  /**
   * Run cleanups for bindings on exactly `element` — not its descendants'
   * occurrences — because markup inside it is about to be replaced. The next
   * `reconcileTargets` runs those entries again on it.
   */
  releaseAt(element: Element): void;
  /** The unbound facade (`window.crystal`): shares this runtime's index and entries. */
  readonly crystal: CrystalApi;
  readonly stats: {
    readonly compiles: number;
    readonly runs: number;
    readonly cleanups: number;
  };
  dispose(): void;
}

interface Bound {
  readonly binding: EntryBinding;
  cleanup: EntryCleanup | undefined;
}

interface EntryState {
  entry: TwinBehaviorEntry;
  compiled: CompiledEntry | null;
  /**
   * The binding compilation ran under: top-level code of a body that escapes
   * its function wrapper is attributed to the entry and released with its
   * compiled code.
   */
  compileBinding: EntryBinding | null;
  readonly bindings: Map<HTMLElement, Bound>;
  /** `no element` was reported and no target has appeared since. */
  missingReported: boolean;
}

/**
 * Runs behavior entries once per occurrence body, with per-entry error
 * isolation: a throwing, non-compiling or targetless entry is reported on that
 * entry and never stops the others.
 */
export function createBehaviorRuntime(
  options: BehaviorRuntimeOptions,
): BehaviorRuntime {
  const { window: win, root, host } = options;
  const compile =
    options.compile ?? ((js: string) => compileEntryWithScript(win, js));
  // Owned by this runtime; rebuilt from the entry list and the DOM, dropped on dispose.
  const entries = new Map<string, EntryState>();
  let index: BodyIndex = buildBodyIndex(root);
  const stats = { compiles: 0, runs: 0, cleanups: 0 };
  let disposed = false;

  const nodeOf = (entryId: string) => entries.get(entryId)?.entry.nodeId ?? '';
  const api = (
    caller?: EntryBinding,
    params?: TwinBehaviorEntry['params'],
    nodeRefs?: TwinBehaviorEntry['nodeRefs'],
  ) =>
    createCrystalApi({
      index: () => index,
      host,
      nodeOf,
      caller,
      params,
      nodeRefs,
      setVariant,
    });
  const reporter = api();
  const report = (entryId: string, message: string) =>
    reporter.report(entryId, message);

  const scope = installEntryScope(win, (binding, error) => {
    if (binding) report(binding.entryId, `threw: ${errorMessage(error)}`);
    else host.report({ entryId: '', nodeId: '', message: errorMessage(error) });
  });

  const active = (state: EntryState) =>
    state.entry.enabled && state.compiled?.ok === true;

  function run(state: EntryState, element: HTMLElement): void {
    if (state.compiled?.ok !== true) return;
    const binding: EntryBinding = {
      entryId: state.entry.entryId,
      nodeId: state.entry.nodeId,
      element,
    };
    const bound: Bound = { binding, cleanup: undefined };
    state.bindings.set(element, bound);
    state.missingReported = false;
    stats.runs++;
    const entryRun = state.compiled.run;
    const crystal = api(binding, state.entry.params, state.entry.nodeRefs);
    try {
      const result = scope.run(binding, () => entryRun(element, crystal));
      if (typeof result === 'function') bound.cleanup = result;
    } catch (error) {
      report(binding.entryId, `threw: ${errorMessage(error)}`);
    } finally {
      // Switching during the run can release this binding before its cleanup
      // is returned, or before it registers its last scoped listeners.
      if (state.bindings.get(element) !== bound) clean(state, bound);
    }
  }

  function clean(state: EntryState, bound: Bound): void {
    if (state.bindings.get(bound.binding.element) === bound)
      state.bindings.delete(bound.binding.element);
    const cleanup = bound.cleanup;
    if (cleanup) {
      stats.cleanups++;
      try {
        scope.run(bound.binding, cleanup);
      } catch (error) {
        report(bound.binding.entryId, `cleanup threw: ${errorMessage(error)}`);
      }
    }
    scope.release(bound.binding);
  }

  const cleanAll = (state: EntryState) => {
    for (const bound of [...state.bindings.values()]) clean(state, bound);
  };

  /** Drops the compiled code and releases whatever its compilation registered. */
  function discardCompiled(state: EntryState): void {
    if (state.compileBinding) scope.release(state.compileBinding);
    state.compileBinding = null;
    state.compiled = null;
  }

  function compileState(state: EntryState): void {
    const { entry } = state;
    const binding: EntryBinding = {
      entryId: entry.entryId,
      nodeId: entry.nodeId,
      element: win.document.documentElement,
    };
    state.compileBinding = binding;
    stats.compiles++;
    state.compiled = scope.run(binding, () => compile(entry.js));
    if (!state.compiled.ok) report(entry.entryId, state.compiled.message);
  }

  function runTargets(state: EntryState): void {
    if (!active(state)) return;
    const targetIndex = index;
    for (const body of targetIndex.behaviorBodies(state.entry.nodeId))
      if (
        !state.bindings.has(body) &&
        (index === targetIndex ||
          index.behaviorBodies(state.entry.nodeId).includes(body))
      )
        run(state, body);
  }

  function setVariant(
    instanceId: string,
    variantId: string,
    caller?: EntryBinding,
  ): boolean {
    if (
      disposed ||
      typeof instanceId !== 'string' ||
      typeof variantId !== 'string'
    )
      return false;
    const candidates = index
      .bodies(instanceId)
      .filter((body) =>
        body.parentElement?.hasAttribute('data-crystal-initial-variant'),
      );
    const scopeId = caller
      ? instanceScopeOf(index.keyOf(caller.element))
      : null;
    const owner =
      (caller && candidates.find((body) => body.contains(caller.element))) ||
      (scopeId !== null &&
        candidates.find(
          (body) => instanceScopeOf(index.keyOf(body)) === scopeId,
        )) ||
      (candidates.length === 1 ? candidates[0] : undefined);
    if (!owner) return false;
    const container = [...owner.children].find((child) =>
      child.classList.contains('crystal-children'),
    );
    const variants = container
      ? [...container.children].filter((child): child is HTMLElement =>
          child.hasAttribute('data-crystal-variant-id'),
        )
      : [];
    if (
      !variants.some(
        (variant) =>
          variant.getAttribute('data-crystal-variant-id') === variantId,
      )
    )
      return false;
    if (
      variants.every(
        (variant) =>
          variant.hidden ===
          (variant.getAttribute('data-crystal-variant-id') !== variantId),
      )
    )
      return true;
    for (const variant of variants)
      variant.hidden =
        variant.getAttribute('data-crystal-variant-id') !== variantId;
    reconcileTargets();
    return true;
  }

  function reconcileTargets(): void {
    if (disposed) return;
    index = buildBodyIndex(root);
    for (const state of entries.values()) {
      const targets = new Set(
        active(state) ? index.behaviorBodies(state.entry.nodeId) : [],
      );
      for (const bound of [...state.bindings.values()])
        if (!targets.has(bound.binding.element)) clean(state, bound);
      runTargets(state);
    }
  }

  return {
    setEntries(next) {
      if (disposed) return;
      index = buildBodyIndex(root);
      const incoming = new Map<string, TwinBehaviorEntry>();
      for (const entry of next) incoming.set(entry.entryId, entry);
      const changed: EntryState[] = [];
      for (const [entryId, state] of entries) {
        const entry = incoming.get(entryId);
        if (entry && sameTwinBehaviorEntry(entry, state.entry)) continue;
        cleanAll(state);
        // Disabled or gone: nothing of the entry may keep running.
        if (!entry || !entry.enabled) discardCompiled(state);
        if (!entry) entries.delete(entryId);
      }
      for (const entry of incoming.values()) {
        const state = entries.get(entry.entryId);
        if (state && sameTwinBehaviorEntry(entry, state.entry)) continue;
        const fresh: EntryState = state ?? {
          entry,
          compiled: null,
          compileBinding: null,
          bindings: new Map(),
          missingReported: false,
        };
        const codeChanged = !state || state.entry.js !== entry.js;
        fresh.entry = entry;
        if (codeChanged) discardCompiled(fresh);
        entries.set(entry.entryId, fresh);
        changed.push(fresh);
      }
      for (const state of changed) {
        const { entry } = state;
        if (!entry.enabled || entry.js === '') continue;
        if (state.compiled === null) compileState(state);
        runTargets(state);
      }
      for (const state of entries.values()) {
        const { entry } = state;
        if (
          !active(state) ||
          state.bindings.size > 0 ||
          state.missingReported ||
          index.hasOccurrences(entry.nodeId)
        )
          continue;
        state.missingReported = true;
        report(
          entry.entryId,
          `no element for node ${JSON.stringify(entry.nodeId)}`,
        );
      }
    },
    reconcileTargets,
    releaseWithin(removed) {
      if (disposed) return;
      for (const state of entries.values())
        for (const bound of [...state.bindings.values()])
          if (removed.contains(bound.binding.element)) clean(state, bound);
    },
    releaseAt(element) {
      if (disposed) return;
      for (const state of entries.values()) {
        const bound = state.bindings.get(element as HTMLElement);
        if (bound) clean(state, bound);
      }
    },
    crystal: reporter,
    get stats() {
      return { ...stats };
    },
    dispose() {
      if (disposed) return;
      for (const state of entries.values()) {
        cleanAll(state);
        discardCompiled(state);
      }
      entries.clear();
      scope.dispose();
      disposed = true;
    },
  };
}
