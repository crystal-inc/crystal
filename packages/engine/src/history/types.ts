/**
 * The vocabulary of document history, independent of how a store keeps its
 * data.
 *
 * A document is a set of ENTITIES, each a flat map of PROPERTIES
 * (`key -> JSON value`). An entity is named by a path (`['pages', pageId,
 * 'nodes', nodeId]`, `['tokenSets', setId]`, …); a nested entity (a
 * collection row, an override map, a text body) is named by its parent's
 * path plus one segment. This is the target compact model's shape, and it is
 * also what the current Yjs storage already is underneath: every Y.Map is an
 * entity and every primitive key in it is a property.
 *
 * A store reports each change it commits as ordered {@link HistoryStep}s:
 *
 * - `property`: one key went from `before` to `after` (either may be
 *   {@link ABSENT}).
 * - `lifecycle`: an entity came into existence, stopped existing, or was
 *   replaced by another incarnation. An incarnation is an opaque
 *   {@link EntityInstance}: the store, not history, knows how to bring a
 *   removed incarnation back (a Yjs redo of the original item, or clearing a
 *   tombstone). Restoring the SAME incarnation, rather than re-creating one
 *   from recorded values, keeps every older step that refers to it
 *   applicable, which matters most for text bodies.
 * - `text`: an in-place edit of a text body, kept as the body's own opaque
 *   history unit ({@link TextChange}); it is reverted by the body's own
 *   machinery, which merges with concurrent edits character by character.
 *
 * Inverting a step never consults anything but the step and the store's
 * current state: a property is written back only while it still holds the
 * value this step wrote (so a later writer (another user, the agent) wins,
 * like merge3 "theirs wins"), and an incarnation is removed or restored only
 * while the entity is still in the state this step left it in.
 */

/** Marks a property that does not exist (as opposed to one holding `null`). */
export const ABSENT: unique symbol = Symbol('history.absent');
export type Absent = typeof ABSENT;

/** Returned by a read whose entity (or an ancestor of it) does not exist. */
export const UNRESOLVED: unique symbol = Symbol('history.unresolved');
export type Unresolved = typeof UNRESOLVED;

/** A property value: JSON-compatible data (or bytes), or absent. */
export type HistoryValue = unknown;

/** Path naming one entity. Compared by its segments. */
export type HistoryEntityPath = readonly string[];

/** Opaque handle to one incarnation of an entity, owned by its store. */
export interface EntityInstance {
  readonly __entityInstance: true;
}

/** Opaque per-body edit unit, owned by the body's store. */
export interface TextChange {
  readonly __textChange: true;
}

export interface PropertyStep {
  readonly kind: 'property';
  readonly entity: HistoryEntityPath;
  readonly key: string;
  readonly before: HistoryValue;
  readonly after: HistoryValue;
}

export interface LifecycleStep {
  readonly kind: 'lifecycle';
  readonly entity: HistoryEntityPath;
  /** The incarnation present before the change, or `null` (none). */
  readonly before: EntityInstance | null;
  /** The incarnation present after the change, or `null` (none). */
  readonly after: EntityInstance | null;
}

export interface TextStep {
  /** A local replacement supersedes earlier edits of the whole body. */
  readonly replacesBody?: boolean;
  readonly kind: 'text';
  /** The text body entity. */
  readonly entity: HistoryEntityPath;
  readonly change: TextChange;
}

export type HistoryStep = PropertyStep | LifecycleStep | TextStep;

/**
 * What one recorded batch keeps alive in its store so a later undo can bring
 * it back: removed incarnations and deleted text, which the store would
 * otherwise collect. History owns it for as long as the action is reachable
 * from either stack, then releases it exactly once.
 */
export interface HistoryRetention {
  release(): void;
}

/** One committed store transaction, as history sees it. */
export interface HistoryBatch {
  /** The transaction's origin, exactly as the writer supplied it. */
  readonly origin: unknown;
  readonly steps: readonly HistoryStep[];
  /** Present when the store retained removed content for this batch. */
  readonly retention?: HistoryRetention;
}

/** A restore request: bring `instance` back as `entity`. */
export interface InstanceRestore {
  readonly entity: HistoryEntityPath;
  readonly instance: EntityInstance;
}

/**
 * What history needs from a store to invert its own steps. Every method is
 * called inside {@link transact}; the store reports the writes it makes there
 * as an ordinary {@link HistoryBatch} carrying `origin`.
 */
export interface HistoryTarget {
  transact(origin: object, fn: () => void): void;
  /** Current value of `key`, {@link ABSENT}, or {@link UNRESOLVED} when the
   * entity does not exist. A key holding a nested entity reads as a value
   * no recorded property equals. */
  readProperty(entity: HistoryEntityPath, key: string): HistoryValue;
  writeProperty(
    entity: HistoryEntityPath,
    key: string,
    value: HistoryValue,
  ): void;
  /** Current incarnation, `null` when there is none, or {@link UNRESOLVED}
   * when the entity's parent does not exist. */
  currentInstance(
    entity: HistoryEntityPath,
  ): EntityInstance | null | Unresolved;
  /** Is `current` the incarnation `recorded` names (directly or because the
   * store has since restored `recorded` as `current`)? */
  sameInstance(
    current: EntityInstance,
    recorded: EntityInstance,
    entity: HistoryEntityPath,
  ): boolean;
  removeInstance(entity: HistoryEntityPath): void;
  /** Restore removed incarnations; true when anything changed. */
  restoreInstances(restores: readonly InstanceRestore[]): boolean;
  /** Revert one text change on its body; true when anything changed. */
  revertText(entity: HistoryEntityPath, change: TextChange): boolean;
  /** Does any content `change` inserted into its body still exist? */
  textChangeIsLive(entity: HistoryEntityPath, change: TextChange): boolean;
}

/** Combines two text changes of one body into one (`first` then `second`). */
export type TextChangeMerger = (
  first: TextChange,
  second: TextChange,
) => TextChange;

export function entityPathKey(path: HistoryEntityPath): string {
  return path.join('\u0001');
}

/** Structural equality for history values (JSON data and byte arrays). */
export function historyValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    a === null ||
    b === null
  )
    return false;
  if (a instanceof Uint8Array || b instanceof Uint8Array) {
    if (!(a instanceof Uint8Array) || !(b instanceof Uint8Array)) return false;
    if (a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1)
      if (a[index] !== b[index]) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    for (let index = 0; index < a.length; index += 1)
      if (!historyValuesEqual(a[index], b[index])) return false;
    return true;
  }
  const aKeys = Object.keys(a as object);
  const bKeys = Object.keys(b as object);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (
      !historyValuesEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
      )
    )
      return false;
  }
  return true;
}
