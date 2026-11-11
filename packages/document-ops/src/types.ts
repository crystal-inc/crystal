/**
 * The compact document operation model.
 *
 * A document is a set of ENTITIES. Each entity has an id, an immutable kind and
 * a flat property map `key → JSON value`. Every write is one of four ops:
 *
 * - `create(id, kind, props)` — a new entity with its initial properties;
 * - `set(id, key, value)` / `set(id, key, ABSENT)` — one property, last writer
 *   wins by server sequence;
 * - `tombstone(id)` — sets the reserved `sys:tombstone` property, so a delete is
 *   undone by writing that property ABSENT again;
 * - `text(id, update)` — an opaque Yjs update for the text body of one node.
 *
 * A client sends one user action as one {@link ClientBatch}. The server orders
 * batches (it alone assigns `seq`), validates each one against the state at its
 * head, and either accepts the whole batch or rejects the whole batch.
 */

/** A JSON value. `undefined`, functions, non-finite numbers and cycles are not. */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/**
 * Entity kinds. A node lives under a node or a page; a page under a page group
 * (or the root); a token in a token set; a theme in a theme group. `meta` holds
 * document-level settings (one entity, id `meta`, in converted documents); a
 * program is a file-level program definition (name, role, source, inputs).
 *
 * Every kind is its own id space — an entity is addressed by `(kind, id)`, as
 * the Yjs document already does (a Token Set and a Token Theme routinely share
 * an id) — so every op names the kind it addresses.
 */
export const ENTITY_KINDS = [
  'node',
  'page',
  'pageGroup',
  'tokenSet',
  'token',
  'theme',
  'themeGroup',
  'meta',
  // Appended last: a snapshot encodes a kind as its index here, so existing
  // kinds must keep theirs.
  'program',
] as const;

export type EntityKind = (typeof ENTITY_KINDS)[number];

/**
 * A hierarchy placement: the parent entity and a fractional sibling index.
 * `parentKind` is stated only when the parent is not of the entity's default
 * parent kind (`OWNER_RULES`): a ROOT node names its page as
 * `{ parentId: pageId, parentKind: 'page', index }`, so one write moves a
 * subtree between pages.
 */
export interface Placement {
  readonly parentId: string | null;
  readonly parentKind?: EntityKind;
  readonly index: string;
}

/** An entity address. */
export interface EntityRef {
  readonly kind: EntityKind;
  readonly id: string;
}

export interface CreateOp {
  readonly op: 'create';
  readonly id: string;
  readonly kind: EntityKind;
  readonly props: { readonly [key: string]: JsonValue };
}

/** `set(id, key, value)`. */
export interface SetValueOp {
  readonly op: 'set';
  readonly kind: EntityKind;
  readonly id: string;
  readonly key: string;
  readonly value: JsonValue;
}

/** `set(id, key, ABSENT)` — removes the property. */
export interface SetAbsentOp {
  readonly op: 'set';
  readonly kind: EntityKind;
  readonly id: string;
  readonly key: string;
  readonly absent: true;
}

export type SetOp = SetValueOp | SetAbsentOp;

export interface TombstoneOp {
  readonly op: 'tombstone';
  readonly kind: EntityKind;
  readonly id: string;
}

/** One Yjs update for a NODE's text body, base64 encoded so the op stays JSON. */
export interface TextOp {
  readonly op: 'text';
  readonly id: string;
  readonly update: string;
}

export type DocumentOp = CreateOp | SetOp | TombstoneOp | TextOp;

/** One user action, as the client sends it. */
export interface ClientBatch {
  /** Client-minted identity: idempotency key and the id the reply names. */
  readonly opId: string;
  /** The server sequence the client's state was at when it made the batch. */
  readonly baseSeq: number;
  readonly ops: readonly DocumentOp[];
}

/** Why a batch was refused. Every code names the first op that failed. */
export const REJECTION_CODES = [
  /** The batch or a value in it exceeds a bound in `DOCUMENT_OPS_LIMITS`. */
  'too-large',
  /** A key or value violates the schema (reserved keys, required props, kinds). */
  'schema',
  /** `create` on an id that already exists (live or tombstoned). */
  'id-collision',
  /** The op addresses an entity that does not exist. */
  'missing-entity',
  /** The op writes to an entity that is tombstoned. */
  'deleted-entity',
  /** A placement or owner reference names an entity that does not exist. */
  'missing-parent',
  /** The entity's owner chain, or the target of a placement, is tombstoned. */
  'deleted-parent',
  /** A placement or reference names an entity of a kind that cannot own this one. */
  'invalid-parent-kind',
  /** A placement would make the entity its own ancestor. */
  'cycle',
  /** An injected policy refused the op (e.g. engine placement rules). */
  'policy',
] as const;

export type RejectionCode = (typeof REJECTION_CODES)[number];

export interface Rejection {
  readonly code: RejectionCode;
  /** Index of the failing op in the batch; -1 for a batch-level refusal. */
  readonly opIndex: number;
  readonly entityKind?: EntityKind;
  readonly entityId?: string;
  readonly key?: string;
  readonly message: string;
}

/** The server's answer to a batch. */
export type BatchResult =
  | { readonly status: 'accepted'; readonly opId: string; readonly seq: number }
  | {
      readonly status: 'rejected';
      readonly opId: string;
      readonly rejection: Rejection;
    };

/** What the server broadcasts to every other client once a batch is durable. */
export interface BroadcastBatch {
  readonly seq: number;
  readonly opId: string;
  readonly actorId: string;
  readonly ops: readonly DocumentOp[];
}
