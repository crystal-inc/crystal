/**
 * The v1 in-memory plugin registry (R4). There is NO plugin marketplace yet —
 * this ships ONE bundled sample plugin so the Plugins panel + the end-to-end
 * MAIN ↔ UI ↔ scene loop have something real to run.
 *
 * TODO(phase: plugin-registry): a real install-from-URL / manifest flow (fetch +
 * validate a plugin manifest, persist the user's installed plugins, per-host
 * `networkAccess` gating) replaces this list. The panel + session machinery stay
 * unchanged — only the source of `PluginEntry`s changes.
 */

import type { HostId } from '@glaze/universal-plugin';
import type { PluginModule } from '@glaze/universal-plugin/session';
import { sampleRectPlugin } from './sampleRectPlugin';

/** One installable/runnable plugin the panel lists. */
export interface PluginEntry {
  /** Stable id (drives `openPluginId` + the "is running" check). */
  id: string;
  /** Display name shown in the panel row. */
  name: string;
  /** The plugin dialect its `main` is written against (figma / penpot). */
  host: HostId;
  /** The runnable module — its `main(global)` receives the session host façade. */
  module: PluginModule;
}

export const AVAILABLE_PLUGINS: readonly PluginEntry[] = [
  {
    id: 'sample-rect',
    name: 'Sample: Rectangle maker',
    host: 'figma',
    module: sampleRectPlugin,
  },
];
