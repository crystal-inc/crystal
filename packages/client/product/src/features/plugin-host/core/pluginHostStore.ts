import { create } from 'zustand';
import type { PluginInstallConfirmation } from '@crystal/plugin-runtime';
import type { InstalledPluginEntry } from '../plugins/registry';

export interface PluginHostUi {
  readonly owner?: symbol;
  readonly sessionNonce: string;
  readonly kind: 'html';
  readonly source: string;
  readonly width: number;
  readonly height: number;
  readonly visible: boolean;
  readonly title?: string;
}

export type PluginRuntimeState =
  | 'starting'
  | 'running'
  | 'stopping'
  | 'failed'
  | 'crashed';

export interface PluginRuntimeView {
  readonly pluginId: string;
  readonly state: PluginRuntimeState;
}

export interface PluginHostIssue {
  readonly kind:
    | 'catalog'
    | 'install'
    | 'remove'
    | 'permissions'
    | 'runtime'
    | 'unavailable';
  readonly message: string;
}

export interface PluginHostState {
  readonly catalogStatus: 'loading' | 'ready' | 'error';
  readonly installedPlugins: readonly InstalledPluginEntry[];
  readonly runtime: PluginRuntimeView | null;
  readonly pendingInstall: PluginInstallConfirmation | null;
  readonly issue: PluginHostIssue | null;
  readonly ui: PluginHostUi | null;

  setCatalog: (plugins: readonly InstalledPluginEntry[]) => void;
  setCatalogError: (issue: PluginHostIssue) => void;
  setRuntime: (runtime: PluginRuntimeView | null) => void;
  setPendingInstall: (request: PluginInstallConfirmation | null) => void;
  setIssue: (issue: PluginHostIssue | null) => void;
  setUi: (ui: PluginHostUi) => void;
  clearUi: (owner?: symbol) => void;
  setSize: (width: number, height: number, owner?: symbol) => void;
  reset: () => void;
}

const initialState = {
  catalogStatus: 'loading' as const,
  installedPlugins: Object.freeze([]) as readonly InstalledPluginEntry[],
  runtime: null,
  pendingInstall: null,
  issue: null,
  ui: null,
};

export const usePluginHostStore = create<PluginHostState>((set) => ({
  ...initialState,
  setCatalog: (installedPlugins) =>
    set({ installedPlugins, catalogStatus: 'ready' }),
  setCatalogError: (issue) => set({ catalogStatus: 'error', issue }),
  setRuntime: (runtime) => set({ runtime }),
  setPendingInstall: (pendingInstall) => set({ pendingInstall }),
  setIssue: (issue) => set({ issue }),
  setUi: (ui) => set({ ui }),
  clearUi: (owner) =>
    set((state) =>
      !owner || state.ui?.owner === owner ? { ui: null } : state,
    ),
  setSize: (width, height, owner) =>
    set((state) =>
      state.ui && (!owner || state.ui.owner === owner)
        ? { ui: { ...state.ui, width, height } }
        : state,
    ),
  reset: () => set(initialState),
}));
