import * as Y from 'yjs';
import { assertPluginDataRoot } from '../plugin-data/PluginDataStore';
import {
  META,
  META_STORE_VERSION,
  PLUGIN_DATA,
  isMapCompatibleHydratedRoot,
} from './workspaceRoots';
import {
  assertCurrentWorkspaceSchemaVersion,
  WorkspaceSchemaVersionError,
} from './workspaceSchema';

/**
 * The schema a persisted document must carry before a runtime attaches to it:
 * a `meta` root at the current store version and a valid `pluginData` root.
 * Hydration and snapshot inspection both ask it, so a snapshot the server
 * accepts is one a document can open.
 */
export function assertHydratedWorkspaceSchema(ydoc: Y.Doc): void {
  const rawMeta = ydoc.share.get(META);
  if (!rawMeta) throw new WorkspaceSchemaVersionError(`missing root ${META}`);
  if (!isMapCompatibleHydratedRoot(rawMeta))
    throw new WorkspaceSchemaVersionError(`invalid root type ${META}`);
  const meta = rawMeta instanceof Y.Map ? rawMeta : ydoc.getMap<unknown>(META);
  assertCurrentWorkspaceSchemaVersion(meta.get(META_STORE_VERSION));
  const rawPluginData = ydoc.share.get(PLUGIN_DATA);
  if (!rawPluginData)
    throw new WorkspaceSchemaVersionError(`missing root ${PLUGIN_DATA}`);
  if (!isMapCompatibleHydratedRoot(rawPluginData))
    throw new WorkspaceSchemaVersionError(`invalid root type ${PLUGIN_DATA}`);
  assertPluginDataRoot(
    rawPluginData instanceof Y.Map
      ? rawPluginData
      : ydoc.getMap<unknown>(PLUGIN_DATA),
  );
}
