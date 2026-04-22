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
  /** Plain listeners for the provider bridge — not React subscribers. */
  _providerListeners: Set<() => void>;
}

export const useVariableUIStore = create<VariableUIState>(() => ({
  activeModes: new Map(),
  setStatuses: new Map(),
  version: 0,
  _providerListeners: new Set(),
}));

function notifyProviderListeners(): void {
  const { _providerListeners } = useVariableUIStore.getState();
  for (const cb of [..._providerListeners]) cb();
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
    useVariableUIStore.setState((s) => ({
      setStatuses: new Map(next),
      version: s.version + 1,
    }));
  },
  getSetStatus(id) {
    return useVariableUIStore.getState().setStatuses.get(id) ?? 'enabled';
  },
  subscribe(cb) {
    const listeners = useVariableUIStore.getState()._providerListeners;
    listeners.add(cb);
    return () => listeners.delete(cb);
  },
};
