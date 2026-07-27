/**
 * `PluginsView` — the left-panel "Plugins" view (registered in `SIDEBAR_VIEWS`). Thin
 * shell that composes the `PluginPanel` compound; the rail tab + panel rendering
 * are driven off the `SIDEBAR_VIEWS` registry, so this file is the whole view.
 */

import { PluginPanel } from './PluginPanel';

export function PluginsView() {
  return (
    <PluginPanel.Provider>
      <PluginPanel.Root />
    </PluginPanel.Provider>
  );
}
