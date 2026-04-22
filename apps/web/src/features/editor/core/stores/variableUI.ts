/**
 * Per-user variable UI state. `activeModes` and derived `setStatuses` are
 * client-local so each user sees their own theme context (§3.7 of the spec).
 *
 * Implements `VariableUIProvider` so `@repo/workspace` VariableStore can
 * read activeModes + write derived setStatuses without importing Zustand.
 */

import { create } from 'zustand';
import type { VariableUIProvider } from '@repo/workspace';
import type { SetStatus } from '@repo/engine/variables';

interface VariableUIState {
  activeModes: Map<string, string>;
  setStatuses: Map<string, SetStatus>;
  /** Bump on any mutation so React subscribers re-render. */
  version: number;
}

export const useVariableUIStore = create<VariableUIState>(() => ({
  activeModes: new Map(),
  setStatuses: new Map(),
  version: 0,
}));

// Non-reactive provider-bridge listeners. Lives outside Zustand because it
// shouldn't cause React re-renders — only the VariableStore listens here.
const providerListeners = new Set<() => void>();

function notifyProviderListeners(): void {
  for (const cb of [...providerListeners]) cb();
}

/**
 * Implements the `@repo/workspace` provider contract. Pass this to
 * `new WorkspaceDoc({ uiProvider })` at app bootstrap.
 */
export const variableUIProvider: VariableUIProvider = {
  getActiveModes() {
    return useVariableUIStore.getState().activeModes;
  },
  setActiveMode(collectionId, modeId) {
    useVariableUIStore.setState((s) => {
      const next = new Map(s.activeModes);
      if (modeId === null) next.delete(collectionId);
      else next.set(collectionId, modeId);
      return { activeModes: next, version: s.version + 1 };
    });
    notifyProviderListeners();
  },
  clearAllActiveModes() {
    useVariableUIStore.setState((s) => ({
      activeModes: new Map(),
      version: s.version + 1,
    }));
    notifyProviderListeners();
  },
  setSetStatuses(next) {
    // Called only from VariableStore recomputation; notifying back would loop.
    useVariableUIStore.setState((s) => ({
      setStatuses: new Map(next),
      version: s.version + 1,
    }));
  },
  getSetStatus(id) {
    return useVariableUIStore.getState().setStatuses.get(id) ?? 'enabled';
  },
  subscribe(cb) {
    providerListeners.add(cb);
    return () => providerListeners.delete(cb);
  },
};
