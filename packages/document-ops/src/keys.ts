/**
 * Reserved property keys and the ownership rules the operation model enforces.
 *
 * Every other key is opaque here: its name and value schema belong to the
 * engine, which a host injects as a {@link DocumentOpsPolicy}. The reserved
 * names equal the engine's storage keys (`@repo/engine/scene` `SYS_*`); the
 * server pins that equality in a test, because this package may not import
 * the engine.
 */
import type { EntityKind } from './types';

/** `{ parentId, index }` — the ONE hierarchy property (engine `SYS_PLACEMENT`). */
export const SYS_PLACEMENT = 'sys:placement';
/** `true` while the entity is deleted. Written by `tombstone`, removed by undo. */
export const SYS_TOMBSTONE = 'sys:tombstone';
/** A node's engine type (`frame`, `text`, …) (engine `SYS_TYPE`). */
export const SYS_TYPE = 'sys:type';
/** Display name (engine `SYS_NAME`). */
export const SYS_NAME = 'sys:name';
/** A token's Token Set (engine `TOKEN_SET_ID`). */
export const TOKEN_SET_ID = 'setId';
/** A theme's Token Theme Group (engine `TOKEN_THEME_GROUP_ID`) — a reference, not an owner. */
export const TOKEN_THEME_GROUP_ID = 'themeGroupId';

/**
 * Which property names an entity's OWNER, and which kinds may own it. An
 * entity whose owner chain reaches a tombstoned page, page group or Token Set
 * is deleted with it, so writes into it are refused (`deleted-parent`) until
 * the owner is restored. A node's tombstone does not cascade to the nodes under
 * it: an orphan stays live as a root of its page (`inheritsDeletion`).
 *
 * `null` among the allowed parents means the property may be null (a root).
 */
export interface OwnerRule {
  readonly key: string;
  readonly parents: ReadonlyArray<EntityKind | null>;
  /** The reference is a `{ parentId, index }` placement rather than a bare id. */
  readonly placement: boolean;
  /** `create` must supply it. */
  readonly required: boolean;
}

export const OWNER_RULES: { readonly [K in EntityKind]: OwnerRule | null } = {
  // A root node's placement parent is its PAGE: one write moves a subtree
  // between pages, and a page's deletion deletes its nodes.
  node: {
    key: SYS_PLACEMENT,
    parents: ['node', 'page'],
    placement: true,
    required: true,
  },
  page: {
    key: SYS_PLACEMENT,
    parents: [null, 'pageGroup'],
    placement: true,
    required: true,
  },
  pageGroup: {
    key: SYS_PLACEMENT,
    parents: [null],
    placement: true,
    required: true,
  },
  token: {
    key: TOKEN_SET_ID,
    parents: ['tokenSet'],
    placement: false,
    required: true,
  },
  // A theme NAMES its Theme Group but is not owned by it: the engine keeps
  // themes whose group is the ungrouped sentinel or not (yet) a record, and
  // removing a group does not delete its themes.
  theme: null,
  tokenSet: null,
  themeGroup: null,
  meta: null,
  program: null,
};

/** Properties `create` must supply beyond the owner reference, with their JSON type. */
export const REQUIRED_PROPS: {
  readonly [K in EntityKind]: readonly (readonly [string, 'string'])[];
} = {
  node: [[SYS_TYPE, 'string']],
  page: [],
  pageGroup: [],
  token: [],
  theme: [],
  tokenSet: [],
  themeGroup: [],
  meta: [],
  program: [
    ['name', 'string'],
    ['role', 'string'],
    ['source', 'string'],
  ],
};
