/**
 * Canonical top-level Y.Map roots of a workspace document, plus the keys inside
 * its `meta` root and the helpers that BIND / INSPECT those roots.
 *
 * A `WorkspaceDoc`'s Y.Doc holds a fixed set of root maps (meta, pages,
 * pageGroups, tokenSets, themes, themeGroups, activeThemes, tokenSetStatuses,
 * editingSessions, images, fonts, pluginData, candidateCommits, canvasSync).
 * This module is the single source of truth for their names, packs
 * them into a typed `WorkspaceRoots` bundle (`bindWorkspaceRoots`), and gates a
 * hydrated document's roots for schema compatibility (`inspectHydratedRootTypes`).
 */

import * as Y from 'yjs';
import { WorkspaceSchemaVersionError } from './workspaceSchema';
import type { WorkspaceFontResource } from './WorkspaceDoc';

export const META = 'meta';
export const PAGES = 'pages';
export const PAGE_GROUPS = 'pageGroups';
export const SETS = 'tokenSets';
export const MODES = 'themes';
export const COLLECTIONS = 'themeGroups';
export const ACTIVE_MODES = 'activeThemes';
export const SET_STATUSES = 'tokenSetStatuses';
export const EDITING_SESSIONS = 'editingSessions';
export const IMAGES = 'images';
export const FONTS = 'fonts';
export const PLUGIN_DATA = 'pluginData';
/** Additive F0 commit ledger. Deliberately excluded from user Undo scope. */
export const CANDIDATE_COMMITS = 'candidateCommits';
/**
 * Canvas-sync pairing records. Deliberately excluded from user Undo scope, for
 * the same reason the image and font registries are: this is bookkeeping ABOUT
 * the document, not content OF it.
 *
 * The consequence is specific and load-bearing. Undoing a design change must not
 * also undo the record that the change had been synchronized — the record would
 * then say a state was delivered that no longer exists, and restoring an older
 * document state would silently re-pair or un-pair a page nobody asked about.
 * See `canvasSyncRecords.ts`.
 */
export const CANVAS_SYNC = 'canvasSync';

export const META_WORKSPACE_ID = 'workspaceId';
export const META_WORKSPACE_NAME = 'workspaceName';
export const META_UPDATED_AT = 'updatedAt';
export const META_CREATED_AT = 'createdAt';
export const META_STORE_VERSION = 'storeVersion';
export const META_BASE_FONT_SIZE = 'baseFontSize';

export const KNOWN_ROOTS = new Set([
  META,
  PAGES,
  PAGE_GROUPS,
  SETS,
  MODES,
  COLLECTIONS,
  ACTIVE_MODES,
  SET_STATUSES,
  EDITING_SESSIONS,
  IMAGES,
  FONTS,
  PLUGIN_DATA,
  CANDIDATE_COMMITS,
  CANVAS_SYNC,
]);

export interface WorkspaceRoots {
  readonly meta: Y.Map<unknown>;
  readonly pages: Y.Map<Y.Map<unknown>>;
  readonly pageGroups: Y.Map<Y.Map<unknown>>;
  readonly sets: Y.Map<Y.Map<unknown>>;
  readonly modes: Y.Map<Y.Map<unknown>>;
  readonly collections: Y.Map<Y.Map<unknown>>;
  readonly activeModes: Y.Map<string>;
  readonly setStatuses: Y.Map<string>;
  readonly editingSessions: Y.Map<string | null>;
  readonly images: Y.Map<Uint8Array>;
  readonly fonts: Y.Map<WorkspaceFontResource>;
  readonly pluginData: Y.Map<unknown>;
  readonly candidateCommits: Y.Map<unknown>;
  readonly canvasSync: Y.Map<unknown>;
}

/**
 * Roots decoded from an update initially use Yjs's bare AbstractType. Map
 * operations populate its keyed store while sequence types populate `_start`.
 * Inspect that evidence before asking Yjs for a typed getter, since the getter
 * itself would otherwise mask an incompatible persisted root type.
 */
export function isMapCompatibleHydratedRoot(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs exposes hydrated roots as AbstractType<YEvent<any>>.
  root: Y.AbstractType<any>,
): boolean {
  if (root instanceof Y.Map) return true;
  return (
    Object.getPrototypeOf(root) === Y.AbstractType.prototype &&
    root._start === null
  );
}

function bindRootMap<T>(doc: Y.Doc, name: string): Y.Map<T> {
  const existing = doc.share.get(name);
  if (existing === undefined) return doc.getMap<T>(name);
  if (!isMapCompatibleHydratedRoot(existing)) {
    throw new WorkspaceSchemaVersionError(`invalid root type ${name}`);
  }
  return existing instanceof Y.Map ? existing : doc.getMap<T>(name);
}

/** Bind every canonical root map into a typed `WorkspaceRoots` bundle. */
export function bindWorkspaceRoots(doc: Y.Doc): WorkspaceRoots {
  return {
    meta: bindRootMap<unknown>(doc, META),
    pages: bindRootMap<Y.Map<unknown>>(doc, PAGES),
    pageGroups: bindRootMap<Y.Map<unknown>>(doc, PAGE_GROUPS),
    sets: bindRootMap<Y.Map<unknown>>(doc, SETS),
    modes: bindRootMap<Y.Map<unknown>>(doc, MODES),
    collections: bindRootMap<Y.Map<unknown>>(doc, COLLECTIONS),
    activeModes: bindRootMap<string>(doc, ACTIVE_MODES),
    setStatuses: bindRootMap<string>(doc, SET_STATUSES),
    editingSessions: bindRootMap<string | null>(doc, EDITING_SESSIONS),
    images: bindRootMap<Uint8Array>(doc, IMAGES),
    fonts: bindRootMap<WorkspaceFontResource>(doc, FONTS),
    pluginData: bindRootMap<unknown>(doc, PLUGIN_DATA),
    candidateCommits: bindRootMap<unknown>(doc, CANDIDATE_COMMITS),
    canvasSync: bindRootMap<unknown>(doc, CANVAS_SYNC),
  };
}

/**
 * Classify a Y.Doc's current roots: `'fresh'` when nothing has been shared yet
 * (a cold document), `'persisted'` when it hydrated from an update. Throws a
 * `WorkspaceSchemaVersionError` on any unknown root name or incompatible root
 * type, so a foreign / corrupt document fails fast before runtime attachment.
 */
export function inspectHydratedRootTypes(doc: Y.Doc): 'fresh' | 'persisted' {
  if (doc.share.size === 0) return 'fresh';
  for (const [name, root] of doc.share) {
    if (!KNOWN_ROOTS.has(name)) {
      throw new WorkspaceSchemaVersionError(`unknown root ${name}`);
    }
    if (!isMapCompatibleHydratedRoot(root)) {
      throw new WorkspaceSchemaVersionError(`invalid root type ${name}`);
    }
  }
  return 'persisted';
}
