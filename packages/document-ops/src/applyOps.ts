/**
 * `applyOps` — validate one client batch against the state at the server's
 * head and, if every op passes, apply all of it at `seq`. `replayBatch` —
 * apply an ALREADY-ACCEPTED batch without validation, by clock, so a replica
 * receiving sequenced batches in any order converges.
 *
 * Both write through the same clocked merge (`CompactDocumentState.merge*`):
 * accepting a batch IS replaying it at a clock newer than every cell, which is
 * what keeps the two from drifting apart.
 *
 * Validation runs the batch op by op against an overlay of its own earlier
 * ops, so a batch may create a parent and place a child under it, or restore a
 * deleted node and then edit it. Nothing touches the state until every op has
 * passed.
 */
import { decodeBase64 } from './base64';
import {
  OWNER_RULES,
  REQUIRED_PROPS,
  SYS_NAME,
  SYS_PLACEMENT,
  SYS_TOMBSTONE,
  SYS_TYPE,
} from './keys';
import { DOCUMENT_OPS_LIMITS } from './limits';
import {
  CompactDocumentState,
  inheritsDeletion,
  isDeleted,
  ownerOf,
  placementParentKind,
  readPlacement,
  type DocumentView,
} from './state';
import {
  ENTITY_KINDS,
  type BatchResult,
  type ClientBatch,
  type DocumentOp,
  type EntityKind,
  type EntityRef,
  type JsonValue,
  type Rejection,
  type RejectionCode,
} from './types';

/**
 * Host rules this package cannot state itself: the engine's per-key value
 * schema and its placement rules (`canAcceptChild`). Return a message to refuse
 * the op with code `policy`, or `null` to allow it.
 */
export interface DocumentOpsPolicy {
  validateProperty?(
    kind: EntityKind,
    key: string,
    value: JsonValue,
  ): string | null;
  validatePlacement?(
    view: DocumentView,
    child: EntityRef,
    parent: EntityRef | null,
  ): string | null;
}

class Refusal {
  readonly rejection: Rejection;
  constructor(rejection: Rejection) {
    this.rejection = rejection;
  }
}

function refuse(
  code: RejectionCode,
  opIndex: number,
  message: string,
  entity?: EntityRef,
  key?: string,
): never {
  throw new Refusal({
    code,
    opIndex,
    message,
    ...(entity === undefined
      ? {}
      : { entityKind: entity.kind, entityId: entity.id }),
    ...(key === undefined ? {} : { key }),
  });
}

const ABSENT = Symbol('absent');
type Staged = JsonValue | typeof ABSENT;

/** The state as the batch has changed it so far. */
class Overlay implements DocumentView {
  readonly created = new Set<string>();
  readonly writes = new Map<string, Map<string, Staged>>();

  private readonly base: CompactDocumentState;

  constructor(base: CompactDocumentState) {
    this.base = base;
  }

  exists(kind: EntityKind, id: string): boolean {
    return this.created.has(slot(kind, id)) || this.base.exists(kind, id);
  }

  get(kind: EntityKind, id: string, key: string): JsonValue | undefined {
    const at = slot(kind, id);
    const staged = this.writes.get(at)?.get(key);
    if (staged !== undefined) return staged === ABSENT ? undefined : staged;
    return this.created.has(at) ? undefined : this.base.get(kind, id, key);
  }

  stage(kind: EntityKind, id: string, key: string, value: Staged): void {
    const at = slot(kind, id);
    let entity = this.writes.get(at);
    if (!entity) this.writes.set(at, (entity = new Map()));
    entity.set(key, value);
  }

  get bound(): number {
    return this.base.size + this.created.size;
  }
}

const slot = (kind: EntityKind, id: string): string => `${kind}\u0000${id}`;
const sameRef = (a: EntityRef, b: EntityRef): boolean =>
  a.kind === b.kind && a.id === b.id;
const isKind = (kind: unknown): kind is EntityKind =>
  (ENTITY_KINDS as readonly unknown[]).includes(kind);

function isValidId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length > 0 &&
    id.length <= DOCUMENT_OPS_LIMITS.maxIdLength
  );
}

function isValidKey(key: unknown): key is string {
  return (
    typeof key === 'string' &&
    key.length > 0 &&
    key.length <= DOCUMENT_OPS_LIMITS.maxKeyLength
  );
}

/**
 * Whether `value` is plain JSON inside the depth and size bounds. Returns the
 * failure as a rejection code, or null.
 */
export function checkJsonValue(value: unknown): 'schema' | 'too-large' | null {
  let size = 0;
  const visit = (
    current: unknown,
    depth: number,
  ): 'schema' | 'too-large' | null => {
    if (depth > DOCUMENT_OPS_LIMITS.maxValueDepth) return 'too-large';
    if (current === null || typeof current === 'boolean') {
      size += 4;
    } else if (typeof current === 'number') {
      if (!Number.isFinite(current)) return 'schema';
      size += 8;
    } else if (typeof current === 'string') {
      size += current.length + 2;
    } else if (Array.isArray(current)) {
      size += 2;
      for (let i = 0; i < current.length; i++) {
        if (!(i in current)) return 'schema';
        const failure = visit(current[i], depth + 1);
        if (failure) return failure;
      }
    } else if (typeof current === 'object') {
      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null) return 'schema';
      size += 2;
      for (const key of Object.keys(current)) {
        size += key.length + 3;
        const failure = visit(
          (current as Record<string, unknown>)[key],
          depth + 1,
        );
        if (failure) return failure;
      }
    } else {
      return 'schema';
    }
    return size > DOCUMENT_OPS_LIMITS.maxValueSize ? 'too-large' : null;
  };
  return visit(value, 0);
}

function validateValue(
  index: number,
  id: EntityRef,
  key: string,
  value: unknown,
): void {
  const failure = checkJsonValue(value);
  if (failure)
    refuse(failure, index, `value of ${key} is not bounded JSON`, id, key);
}

/** Owner reference checks shared by `create` and `set` of the owner key. */
function validateOwner(
  view: Overlay,
  policy: DocumentOpsPolicy | undefined,
  index: number,
  self: EntityRef,
  value: JsonValue | undefined,
): void {
  const rule = OWNER_RULES[self.kind];
  if (rule === null) return;
  if (value === undefined) {
    if (rule.required)
      refuse(
        'schema',
        index,
        `${self.kind} requires ${rule.key}`,
        self,
        rule.key,
      );
    return;
  }
  let parent: EntityRef | null;
  if (rule.placement) {
    const placement = readPlacement(value);
    const fields = Object.keys(value as object);
    if (
      placement === null ||
      fields.some(
        (field) =>
          field !== 'parentId' && field !== 'parentKind' && field !== 'index',
      ) ||
      placement.index.length === 0 ||
      placement.index.length > DOCUMENT_OPS_LIMITS.maxIndexLength ||
      (placement.parentId === null && placement.parentKind !== undefined)
    ) {
      refuse(
        'schema',
        index,
        `${rule.key} must be { parentId, parentKind?, index }`,
        self,
        rule.key,
      );
    }
    const parentKind = placementParentKind(self.kind, placement);
    parent =
      placement.parentId === null || parentKind === null
        ? null
        : { kind: parentKind, id: placement.parentId };
  } else {
    if (value !== null && typeof value !== 'string')
      refuse('schema', index, `${rule.key} must be an id`, self, rule.key);
    const parentKind = rule.parents.find(
      (kind): kind is EntityKind => kind !== null,
    )!;
    parent = value === null ? null : { kind: parentKind, id: value };
  }
  if (parent === null) {
    if (!rule.parents.includes(null))
      refuse(
        'invalid-parent-kind',
        index,
        `${self.kind} cannot be a root`,
        self,
        rule.key,
      );
  } else {
    if (!isValidId(parent.id))
      refuse('schema', index, 'invalid parent id', self, rule.key);
    if (!rule.parents.includes(parent.kind)) {
      refuse(
        'invalid-parent-kind',
        index,
        `${parent.kind} cannot own ${self.kind}`,
        self,
        rule.key,
      );
    }
    if (!view.exists(parent.kind, parent.id)) {
      refuse(
        'missing-parent',
        index,
        `${parent.kind} ${parent.id} does not exist`,
        self,
        rule.key,
      );
    }
    // The new parent may not be the entity or one of its descendants.
    let current: EntityRef | null = parent;
    for (let steps = 0; current !== null; steps++) {
      if (sameRef(current, self) || steps > view.bound) {
        refuse(
          'cycle',
          index,
          `placing ${self.id} under ${parent.id} makes a cycle`,
          self,
          rule.key,
        );
      }
      current = ownerOf(view, current.kind, current.id);
    }
    if (isDeleted(view, parent.kind, parent.id, view.bound)) {
      refuse(
        'deleted-parent',
        index,
        `${parent.kind} ${parent.id} is deleted`,
        self,
        rule.key,
      );
    }
  }
  if (rule.placement) {
    const message = policy?.validatePlacement?.(view, self, parent);
    if (message) refuse('policy', index, message, self, rule.key);
  }
}

/** Reserved-key schema shared by `create` props and `set`. */
function validateReserved(
  index: number,
  self: EntityRef,
  key: string,
  value: JsonValue | undefined,
): void {
  const required = REQUIRED_PROPS[self.kind].find(([name]) => name === key);
  if (required && typeof value !== required[1])
    refuse('schema', index, `${key} must be a ${required[1]}`, self, key);
  if (key === SYS_NAME && value !== undefined) {
    if (
      typeof value !== 'string' ||
      value.length > DOCUMENT_OPS_LIMITS.maxNameLength
    ) {
      refuse(
        'schema',
        index,
        `${SYS_NAME} must be a bounded string`,
        self,
        key,
      );
    }
  }
  if (key === SYS_PLACEMENT && OWNER_RULES[self.kind]?.key !== SYS_PLACEMENT) {
    refuse('schema', index, `${self.kind} has no placement`, self, key);
  }
}

function validateOp(
  view: Overlay,
  policy: DocumentOpsPolicy | undefined,
  index: number,
  op: DocumentOp,
): void {
  if (!isValidId(op.id)) refuse('schema', index, 'invalid entity id');
  const kind: unknown = op.op === 'text' ? 'node' : op.kind;
  if (!isKind(kind)) refuse('schema', index, 'unknown kind');
  const self: EntityRef = { kind, id: op.id };
  switch (op.op) {
    case 'create': {
      if (view.exists(kind, op.id))
        refuse('id-collision', index, `${kind} ${op.id} already exists`, self);
      if (
        typeof op.props !== 'object' ||
        op.props === null ||
        Array.isArray(op.props)
      ) {
        refuse('schema', index, 'props must be an object', self);
      }
      for (const key of Object.keys(op.props)) {
        if (!isValidKey(key)) refuse('schema', index, 'invalid key', self);
        if (key === SYS_TOMBSTONE)
          refuse('schema', index, 'an entity is created live', self, key);
        const value = op.props[key]!;
        validateValue(index, self, key, value);
        validateReserved(index, self, key, value);
      }
      for (const [key] of REQUIRED_PROPS[kind]) {
        if (!(key in op.props))
          refuse('schema', index, `${kind} requires ${key}`, self, key);
      }
      view.created.add(slot(kind, op.id));
      for (const key of Object.keys(op.props))
        view.stage(kind, op.id, key, op.props[key]!);
      const rule = OWNER_RULES[kind];
      if (rule) validateOwner(view, policy, index, self, op.props[rule.key]);
      for (const key of Object.keys(op.props)) {
        const message = policy?.validateProperty?.(kind, key, op.props[key]!);
        if (message) refuse('policy', index, message, self, key);
      }
      return;
    }
    case 'set': {
      if (!view.exists(kind, op.id))
        refuse(
          'missing-entity',
          index,
          `${kind} ${op.id} does not exist`,
          self,
        );
      if (!isValidKey(op.key)) refuse('schema', index, 'invalid key', self);
      const key = op.key;
      if ('absent' in op && op.absent !== true)
        refuse('schema', index, 'absent must be true', self, key);
      const value = 'absent' in op ? undefined : op.value;
      if (value !== undefined) validateValue(index, self, key, value);
      const owner = ownerOf(view, kind, op.id);
      if (key === SYS_TOMBSTONE) {
        if (value !== undefined && value !== true)
          refuse(
            'schema',
            index,
            `${SYS_TOMBSTONE} is true or absent`,
            self,
            key,
          );
        // Restoring needs a live owner; deleting never does.
        if (
          value === undefined &&
          owner !== null &&
          isDeleted(view, owner.kind, owner.id, view.bound)
        ) {
          refuse(
            'deleted-parent',
            index,
            `restore ${owner.id} first`,
            self,
            key,
          );
        }
        view.stage(kind, op.id, key, value ?? ABSENT);
        return;
      }
      // A TOMBSTONED entity may still have its owner reference rewritten — it
      // stays deleted, but a later restore (a re-created id) can then land
      // under a live owner instead of the deleted one it left. Nothing else is
      // written into a deleted entity, and a live entity that inherits a
      // deletion (a node on a deleted page, a token of a deleted Set) cannot
      // be moved out of it (delete wins). An orphan node — its parent node
      // tombstoned — inherits nothing: it is live, so it takes writes.
      const tombstoned = view.get(kind, op.id, SYS_TOMBSTONE) === true;
      const relocation = tombstoned && OWNER_RULES[kind]?.key === key;
      if (tombstoned && !relocation)
        refuse('deleted-entity', index, `${op.id} is deleted`, self, key);
      if (!relocation && inheritsDeletion(view, kind, op.id, view.bound)) {
        refuse(
          'deleted-parent',
          index,
          `${op.id} is inside a deleted entity`,
          self,
          key,
        );
      }
      validateReserved(index, self, key, value);
      view.stage(kind, op.id, key, value ?? ABSENT);
      if (OWNER_RULES[kind]?.key === key)
        validateOwner(view, policy, index, self, value);
      if (value !== undefined) {
        const message = policy?.validateProperty?.(kind, key, value);
        if (message) refuse('policy', index, message, self, key);
      }
      return;
    }
    case 'tombstone': {
      if (!view.exists(kind, op.id))
        refuse(
          'missing-entity',
          index,
          `${kind} ${op.id} does not exist`,
          self,
        );
      view.stage(kind, op.id, SYS_TOMBSTONE, true);
      return;
    }
    case 'text': {
      if (!view.exists('node', op.id))
        refuse('missing-entity', index, `node ${op.id} does not exist`, self);
      if (view.get('node', op.id, SYS_TYPE) !== 'text')
        refuse('schema', index, `${op.id} has no text body`, self);
      if (isDeleted(view, 'node', op.id, view.bound))
        refuse('deleted-entity', index, `${op.id} is deleted`, self);
      if (
        typeof op.update !== 'string' ||
        op.update.length > DOCUMENT_OPS_LIMITS.maxTextUpdateLength
      ) {
        refuse('too-large', index, 'text update is too large', self);
      }
      if (decodeBase64(op.update) === null)
        refuse('schema', index, 'text update is not base64', self);
      return;
    }
    default:
      refuse('schema', index, 'unknown op');
  }
}

/**
 * Why `batch` would be refused against `state` at its head, or `null` when it
 * would be accepted. Changes nothing: a server validates a batch here, wins its
 * durable sequence, and then applies the same bytes with `replayBatch`.
 */
export function validateBatch(
  state: CompactDocumentState,
  batch: ClientBatch,
  policy?: DocumentOpsPolicy,
): Rejection | null {
  if (!isValidId(batch.opId))
    return { code: 'schema', opIndex: -1, message: 'invalid opId' };
  if (
    !Number.isSafeInteger(batch.baseSeq) ||
    batch.baseSeq < 0 ||
    batch.baseSeq > state.headSeq
  ) {
    return {
      code: 'schema',
      opIndex: -1,
      message: `baseSeq ${batch.baseSeq} is not a sequence this document has reached`,
    };
  }
  if (!Array.isArray(batch.ops) || batch.ops.length === 0) {
    return {
      code: 'schema',
      opIndex: -1,
      message: 'a batch has at least one op',
    };
  }
  if (batch.ops.length > DOCUMENT_OPS_LIMITS.maxOpsPerBatch) {
    return { code: 'too-large', opIndex: -1, message: 'too many ops' };
  }
  const overlay = new Overlay(state);
  try {
    batch.ops.forEach((op, index) => validateOp(overlay, policy, index, op));
  } catch (error) {
    if (error instanceof Refusal) return error.rejection;
    throw error;
  }
  return null;
}

/**
 * Validate `batch` against `state` and, when every op passes, apply it at
 * `seq`. The state is changed only on acceptance. `seq` must be newer than
 * every batch the state holds: the server assigns it, in order.
 */
export function applyOps(
  state: CompactDocumentState,
  batch: ClientBatch,
  seq: number,
  policy?: DocumentOpsPolicy,
): BatchResult {
  if (!Number.isSafeInteger(seq) || seq <= state.headSeq) {
    throw new RangeError(`batch seq ${seq} must follow head ${state.headSeq}`);
  }
  const rejection = validateBatch(state, batch, policy);
  if (rejection) return { status: 'rejected', opId: batch.opId, rejection };
  replayBatch(state, batch, seq);
  return { status: 'accepted', opId: batch.opId, seq };
}

/**
 * Apply a batch the server has already accepted at `seq`, without validation.
 * Each op writes with clock `(seq, opIndex)` and only where that clock is newer
 * than the cell's, so any delivery order of the same sequenced batches gives
 * the same cells. A text update that fails to decode is skipped (an accepted
 * batch never carries one).
 */
export function replayBatch(
  state: CompactDocumentState,
  batch: ClientBatch,
  seq: number,
): void {
  batch.ops.forEach((op, index) => {
    const clock = { seq, op: index };
    switch (op.op) {
      case 'create': {
        const record = state.mergeCreate(op.kind, op.id, clock);
        for (const key of Object.keys(op.props))
          state.mergeSet(record, key, op.props[key]!, clock);
        return;
      }
      case 'set': {
        state.mergeSet(
          state.record(op.kind, op.id),
          op.key,
          'absent' in op ? undefined : op.value,
          clock,
        );
        return;
      }
      case 'tombstone': {
        state.mergeSet(
          state.record(op.kind, op.id),
          SYS_TOMBSTONE,
          true,
          clock,
        );
        return;
      }
      case 'text': {
        const bytes = decodeBase64(op.update);
        if (bytes) state.mergeText(op.id, bytes, clock);
        return;
      }
    }
  });
  if (seq > state.headSeq) state.headSeq = seq;
}
