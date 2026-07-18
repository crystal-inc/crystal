import type { HostId } from '@glaze/universal-plugin';
import {
  openPluginSession,
  type PluginModule,
  type PluginSession,
  type OpenPluginSessionOptions,
} from '@glaze/universal-plugin/session';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import type { WorkspaceDoc } from '@repo/workspace';
import { createPluginBackend } from './pluginBackend';

/** apps/web-side open options: the SDK session options plus the host inputs R5's
 *  side-channel ports need — the `pluginId` (scopes clientStorage) and the `doc`
 *  (backs the image registry). */
export interface OpenPluginOptions extends OpenPluginSessionOptions {
  /** The running plugin's id — scopes its private clientStorage IndexedDB. */
  pluginId?: string;
  /** The mounted doc — backs `figma.createImage` / `getImageByHash`. */
  doc?: WorkspaceDoc;
}

/**
 * The apps/web entry point for running a plugin (R3 + R5). Builds a
 * `SessionBackend` off the workspace surface (with the R5 side-channel ports) and
 * opens a long-lived session.
 *
 * The `surface` is injected by the Plugins panel together with the mounted
 * workspace doc, the plugin id (for clientStorage scoping), and the
 * figma/penpot plugin module.
 */
export function openPlugin(
  module: PluginModule,
  host: HostId,
  surface: WorkspaceSurface,
  opts: OpenPluginOptions = {},
): Promise<PluginSession> {
  const { pluginId, doc, ...sessionOpts } = opts;
  // Thread the session signal to the backend so its UI host drops bridge
  // subscriptions on teardown (the panel aborts this signal on close/replace).
  return openPluginSession(
    createPluginBackend(surface, { pluginId, doc, signal: sessionOpts.signal }),
    host,
    module,
    sessionOpts,
  );
}
