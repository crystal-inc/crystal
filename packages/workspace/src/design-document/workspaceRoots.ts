/**
 * Canonical top-level Y.Map roots of a workspace document, plus the keys inside
 * its `meta` root and the helpers that BIND / INSPECT those roots.
 *
 * A `WorkspaceDoc`'s Y.Doc holds a fixed set of root maps (meta, pages,
 * tokenSets, tokens, themes, themeGroups, activeThemes, tokenSetStatuses, programs,
 * images, fonts, fontBodies, pluginData, comments, candidateCommits, designAgentCommits), plus
 * legacy roots older documents may still carry. This module
 * is the single source of truth for their names, packs
 * them into a typed `WorkspaceRoots` bundle (`bindWorkspaceRoots`), and gates a
 * hydrated document's roots for schema compatibility (`inspectHydratedRootTypes`).
 */

import * as Y from 'yjs';
import type { ImageBodyUse } from '@repo/engine/nodes';
import { isStoredImageKey, sha256 } from '@repo/shared';
import { TOKENS_ROOT } from '@repo/engine/tokens';
import { WorkspaceSchemaVersionError } from './workspaceSchema';
import type { WorkspaceStoredFontResource } from './WorkspaceDoc';

export const META = 'meta';
export const PAGES = 'pages';
export const PAGE_GROUPS = 'pageGroups';
export const SETS = 'tokenSets';
/**
 * Flat token records (TokenId → record carrying its `setId`). Owned by the
 * engine's TokenStore; registered here so it hydrates, passes raw-update
 * protection and sits in Undo scope like every other token root.
 */
export const TOKENS = TOKENS_ROOT;
export const MODES = 'themes';
export const COLLECTIONS = 'themeGroups';
export const ACTIVE_MODES = 'activeThemes';
export const SET_STATUSES = 'tokenSetStatuses';
/**
 * File-level program definitions (id → record of `name`, `role`, `source`,
 * `inputs`, `pass`, `bleed`), owned by `@repo/engine/programs`. Introduced by
 * schema 6; document content, so it hydrates, passes raw-update protection and
 * sits in Undo scope.
 */
export const PROGRAMS = 'programs';
/**
 * LEGACY. Per-client text-editing slots that older documents stored in the
 * document. The editing target is now per-view local state (see
 * `LocalEditingSession`); the root is never bound or written, but a document
 * that carries it must still hydrate and pass raw-update protection, so the
 * name stays in `KNOWN_ROOTS`.
 */
export const EDITING_SESSIONS = 'editingSessions';
export const IMAGES = 'images';
export const FONTS = 'fonts';
export const FONT_BODIES = 'fontBodies';
export const PLUGIN_DATA = 'pluginData';
/**
 * Comment threads (`CommentStore`). Document content that syncs and persists
 * like any other root, but outside history: comments are never undone.
 */
export const COMMENTS = 'comments';
/** Additive F0 commit ledger. Deliberately excluded from user Undo scope. */
export const CANDIDATE_COMMITS = 'candidateCommits';
/** Additive v0.2 canonical transaction ledger. Server-write-only. */
export const DESIGN_AGENT_COMMITS = 'designAgentCommits';

/**
 * Exact protected-root inventory shared with authoritative document adapters.
 * Audit and outbox truth are closed fields inside this root, not extra roots.
 */
export const SERVER_WRITE_ONLY_WORKSPACE_ROOTS = Object.freeze([
  DESIGN_AGENT_COMMITS,
] as const);

export const META_WORKSPACE_ID = 'workspaceId';
export const META_WORKSPACE_NAME = 'workspaceName';
export const META_UPDATED_AT = 'updatedAt';
export const META_CREATED_AT = 'createdAt';
export const META_STORE_VERSION = 'storeVersion';
export const META_BASE_FONT_SIZE = 'baseFontSize';
/** Each imported omission merges independently; an arbitrary URL stays within the compact field limit. */
export function importedImagePlaceholderField(
  source: string,
  use: ImageBodyUse,
): string {
  return isStoredImageKey(source)
    ? `importedImage:hash:${source}`
    : `importedImage:${use}:${sha256(source)}`;
}

export const KNOWN_ROOTS = new Set([
  META,
  PAGES,
  PAGE_GROUPS,
  SETS,
  TOKENS,
  MODES,
  COLLECTIONS,
  ACTIVE_MODES,
  SET_STATUSES,
  PROGRAMS,
  EDITING_SESSIONS,
  IMAGES,
  FONTS,
  FONT_BODIES,
  PLUGIN_DATA,
  COMMENTS,
  CANDIDATE_COMMITS,
  DESIGN_AGENT_COMMITS,
]);

export interface WorkspaceRoots {
  readonly meta: Y.Map<unknown>;
  readonly pages: Y.Map<Y.Map<unknown>>;
  readonly pageGroups: Y.Map<Y.Map<unknown>>;
  readonly sets: Y.Map<Y.Map<unknown>>;
  readonly tokens: Y.Map<Y.Map<unknown>>;
  readonly modes: Y.Map<Y.Map<unknown>>;
  readonly collections: Y.Map<Y.Map<unknown>>;
  readonly activeModes: Y.Map<string>;
  readonly setStatuses: Y.Map<string>;
  readonly programs: Y.Map<Y.Map<unknown>>;
  readonly images: Y.Map<Uint8Array>;
  readonly fonts: Y.Map<WorkspaceStoredFontResource>;
  readonly fontBodies: Y.Map<Uint8Array>;
  readonly pluginData: Y.Map<unknown>;
  readonly comments: Y.Map<unknown>;
  readonly candidateCommits: Y.Map<unknown>;
  readonly designAgentCommits: Y.Map<unknown>;
}

/**
 * Roots decoded from an update initially use Yjs's bare AbstractType. Map
 * operations populate its keyed store while sequence types populate `_start`.
 * Inspect that evidence before asking Yjs for a typed getter, since the getter
 * itself would otherwise mask an incompatible persisted root type.
 */
export function isMapCompatibleHydratedRoot(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs exposes hydrated shared roots as AbstractType<YEvent<any>>.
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
    tokens: bindRootMap<Y.Map<unknown>>(doc, TOKENS),
    modes: bindRootMap<Y.Map<unknown>>(doc, MODES),
    collections: bindRootMap<Y.Map<unknown>>(doc, COLLECTIONS),
    activeModes: bindRootMap<string>(doc, ACTIVE_MODES),
    setStatuses: bindRootMap<string>(doc, SET_STATUSES),
    programs: bindRootMap<Y.Map<unknown>>(doc, PROGRAMS),
    images: bindRootMap<Uint8Array>(doc, IMAGES),
    fonts: bindRootMap<WorkspaceStoredFontResource>(doc, FONTS),
    fontBodies: bindRootMap<Uint8Array>(doc, FONT_BODIES),
    pluginData: bindRootMap<unknown>(doc, PLUGIN_DATA),
    comments: bindRootMap<unknown>(doc, COMMENTS),
    candidateCommits: bindRootMap<unknown>(doc, CANDIDATE_COMMITS),
    designAgentCommits: bindRootMap<unknown>(doc, DESIGN_AGENT_COMMITS),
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
