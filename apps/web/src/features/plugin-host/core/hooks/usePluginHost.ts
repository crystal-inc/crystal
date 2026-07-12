/**
 * Domain hook wrapping the plugin-host store (R4). Components read the shown UI +
 * open-plugin id and the actions from HERE — never `pluginHostStore` directly,
 * matching the repo rule that components never import stores.
 */

import { usePluginHostStore, type PluginHostUi } from '../pluginHostStore';

export interface UsePluginHost {
  /** The UI the open plugin is currently showing, or `null`. */
  ui: PluginHostUi | null;
  /** Id of the running plugin, or `null` when none runs. */
  openPluginId: string | null;
  setUi: (ui: PluginHostUi) => void;
  clearUi: (owner?: symbol) => void;
  setSize: (width: number, height: number, owner?: symbol) => void;
  setOpenPlugin: (id: string | null) => void;
}

export function usePluginHost(): UsePluginHost {
  const ui = usePluginHostStore((s) => s.ui);
  const openPluginId = usePluginHostStore((s) => s.openPluginId);
  const setUi = usePluginHostStore((s) => s.setUi);
  const clearUi = usePluginHostStore((s) => s.clearUi);
  const setSize = usePluginHostStore((s) => s.setSize);
  const setOpenPlugin = usePluginHostStore((s) => s.setOpenPlugin);
  return { ui, openPluginId, setUi, clearUi, setSize, setOpenPlugin };
}
