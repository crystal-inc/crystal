import type { HostId } from '@uplug/sdk';
import {
  openPluginSession,
  type PluginModule,
  type PluginSession,
  type OpenPluginSessionOptions,
} from '@uplug/sdk/session';
import type { WorkspaceSurface } from '@repo/workspace/surface';
import { createPluginBackend } from './pluginBackend';

/**
 * The apps/web entry point for running a plugin (R3). Builds a `SessionBackend`
 * off the workspace surface and opens a long-lived session.
 *
 * The `surface` is INJECTED — the same shape `installAiFromEnv(surface)` follows
 * in `useBootstrapWorkspace` (a long-lived consumer wired at bootstrap). A dev
 * trigger — or the R4 Plugins panel — calls this with the mounted workspace's
 * surface and a figma/penpot plugin module.
 */
export function openPlugin(
  module: PluginModule,
  host: HostId,
  surface: WorkspaceSurface,
  opts?: OpenPluginSessionOptions,
): Promise<PluginSession> {
  return openPluginSession(createPluginBackend(surface), host, module, opts);
}
