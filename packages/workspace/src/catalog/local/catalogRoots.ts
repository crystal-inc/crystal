import * as Y from 'yjs';
import { WORKSPACE_CATALOG_ROOT_KEYS } from '../catalogKeys';

export interface CatalogRoots {
  identity: Y.Map<unknown>;
  teams: Y.Map<Y.Map<unknown>>;
  projects: Y.Map<Y.Map<unknown>>;
  workspaces: Y.Map<Y.Map<unknown>>;
  visits: Y.Map<Y.Map<unknown>>;
}

export interface CatalogStorageRoots extends CatalogRoots {
  previews: Y.Map<unknown>;
}

export function getCatalogRoots(ydoc: Y.Doc): CatalogStorageRoots {
  return {
    identity: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.identity),
    teams: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.teams),
    projects: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.projects),
    workspaces: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.workspaces),
    visits: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.visits),
    previews: ydoc.getMap(WORKSPACE_CATALOG_ROOT_KEYS.previews),
  };
}
