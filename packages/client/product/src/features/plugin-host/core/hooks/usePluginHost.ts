import {
  usePluginHostStore,
  type PluginHostIssue,
  type PluginHostUi,
  type PluginRuntimeView,
} from '../pluginHostStore';
import type { PluginInstallConfirmation } from '@crystal/plugin-runtime';
import type { InstalledPluginEntry } from '../../plugins/registry';

export interface UsePluginHost {
  readonly catalogStatus: 'loading' | 'ready' | 'error';
  readonly installedPlugins: readonly InstalledPluginEntry[];
  readonly runtime: PluginRuntimeView | null;
  readonly pendingInstall: PluginInstallConfirmation | null;
  readonly issue: PluginHostIssue | null;
  readonly ui: PluginHostUi | null;
  readonly setCatalog: (plugins: readonly InstalledPluginEntry[]) => void;
  readonly setCatalogError: (issue: PluginHostIssue) => void;
  readonly setRuntime: (runtime: PluginRuntimeView | null) => void;
  readonly setPendingInstall: (
    request: PluginInstallConfirmation | null,
  ) => void;
  readonly setIssue: (issue: PluginHostIssue | null) => void;
  readonly setUi: (ui: PluginHostUi) => void;
  readonly clearUi: (owner?: symbol) => void;
  readonly setSize: (width: number, height: number, owner?: symbol) => void;
}

export function usePluginHost(): UsePluginHost {
  return {
    catalogStatus: usePluginHostStore((state) => state.catalogStatus),
    installedPlugins: usePluginHostStore((state) => state.installedPlugins),
    runtime: usePluginHostStore((state) => state.runtime),
    pendingInstall: usePluginHostStore((state) => state.pendingInstall),
    issue: usePluginHostStore((state) => state.issue),
    ui: usePluginHostStore((state) => state.ui),
    setCatalog: usePluginHostStore((state) => state.setCatalog),
    setCatalogError: usePluginHostStore((state) => state.setCatalogError),
    setRuntime: usePluginHostStore((state) => state.setRuntime),
    setPendingInstall: usePluginHostStore((state) => state.setPendingInstall),
    setIssue: usePluginHostStore((state) => state.setIssue),
    setUi: usePluginHostStore((state) => state.setUi),
    clearUi: usePluginHostStore((state) => state.clearUi),
    setSize: usePluginHostStore((state) => state.setSize),
  };
}
