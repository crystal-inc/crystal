/**
 * The file-level registry of program definitions (`ProgramDefinition` from
 * `@repo/paint`): the shaders a document's program fills and program effects
 * name by `programId`. A node referencing an id the registry does not hold
 * simply resolves no definition — the reference is soft.
 *
 * Storage is one entity per definition with the flat fields `name`, `role`,
 * `source`, `inputs` (JSON), `pass` (JSON, fill only) and `bleed` (number,
 * effect only). The Yjs store keeps them in the `programs` root
 * (`Y.Map<id, Y.Map>`); the compact store keeps them as `program` entities.
 * Both validate every write with `validateProgramDefinition`, and every read
 * too: a stored record a peer wrote that does not validate reads as absent.
 */
import * as Y from 'yjs';
import { hashCanonicalJsonValue, type CanonicalJsonValue } from '@repo/shared';
import { validateProgramDefinition, type ProgramDefinition } from '@repo/paint';
import { transact } from '../crdt/transact';

export interface ProgramRegistry {
  /** Whether a live record occupies this id, including unreadable definitions. */
  has(id: string): boolean;
  get(id: string): ProgramDefinition | undefined;
  /** Every valid definition, ordered by id. */
  list(): readonly ProgramDefinition[];
  /** Validates with `validateProgramDefinition`; throws {@link ProgramDefinitionError}. */
  upsert(def: ProgramDefinition): void;
  remove(id: string): void;
  /** The first definition (by id) whose {@link programSourceHash} is `hash`. */
  findBySourceHash(hash: string): ProgramDefinition | undefined;
  /** Increases with every change to the definitions — a local write as soon as
   * it is made, any other before a listener hears of it — so a cache keyed on it
   * is never stale, not even while listeners are being notified. */
  readonly version: number;
  /** Called once per committed change with the ids it touched. */
  subscribe(listener: (changedIds: readonly string[]) => void): () => void;
}

/** A definition `upsert` refused; `errors` are the validator's messages. */
export class ProgramDefinitionError extends Error {
  override readonly name = 'ProgramDefinitionError';
  readonly errors: readonly string[];

  constructor(errors: readonly string[]) {
    super(`invalid program definition: ${errors.join('; ')}`);
    this.errors = errors;
  }
}

/**
 * The identity of what a program DOES: role, source, pass, inputs and bleed —
 * not its id or name — so two definitions that would render alike hash alike.
 * `bleed` is in it because it decides how far an effect's output reaches: the
 * same source with another bleed paints another area.
 */
export function programSourceHash(
  def: Pick<ProgramDefinition, 'role' | 'source' | 'pass' | 'inputs' | 'bleed'>,
): string {
  const value: Record<string, unknown> = {
    role: def.role,
    source: def.source,
    inputs: def.inputs,
  };
  if (def.pass !== undefined) value.pass = def.pass;
  if (def.bleed !== undefined) value.bleed = def.bleed;
  return hashCanonicalJsonValue(toPlainJson(value) as CanonicalJsonValue);
}

/** The stored fields of a definition (everything but its id). */
export const PROGRAM_FIELDS = [
  'name',
  'role',
  'source',
  'inputs',
  'pass',
  'bleed',
] as const;
type ProgramField = (typeof PROGRAM_FIELDS)[number];

/** A JSON copy: drops `undefined` members, turns tuples into plain arrays. */
function toPlainJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

/** Validate `def` and return its stored fields (absent optional fields omitted). */
export function programFields(
  def: ProgramDefinition,
): Partial<Record<ProgramField, unknown>> {
  const result = validateProgramDefinition(def);
  if (!result.ok) throw new ProgramDefinitionError(result.errors);
  const plain = toPlainJson(def) as Record<string, unknown>;
  const fields: Partial<Record<ProgramField, unknown>> = {};
  for (const field of PROGRAM_FIELDS)
    if (plain[field] !== undefined) fields[field] = plain[field];
  return fields;
}

/** The definition a stored record describes, or `undefined` when it does not validate. */
export function programFromFields(
  id: string,
  read: (field: ProgramField) => unknown,
): ProgramDefinition | undefined {
  const candidate: Record<string, unknown> = { id };
  for (const field of PROGRAM_FIELDS) {
    const value = read(field);
    if (value !== undefined) candidate[field] = value;
  }
  const result = validateProgramDefinition(candidate);
  return result.ok ? result.value : undefined;
}

/** The registry over a Yjs document's `programs` root. */
export class YjsProgramRegistry implements ProgramRegistry {
  private readonly listeners = new Set<
    (changedIds: readonly string[]) => void
  >();

  private readonly ydoc: Y.Doc;
  private readonly root: Y.Map<Y.Map<unknown>>;
  private readonly origin: unknown;
  private changeCount = 0;

  constructor(ydoc: Y.Doc, root: Y.Map<Y.Map<unknown>>, origin: unknown) {
    this.ydoc = ydoc;
    this.root = root;
    this.origin = origin;
    ydoc.on('beforeObserverCalls', this.noteTransaction);
    root.observeDeep(this.observe);
  }

  get version(): number {
    return this.changeCount;
  }

  /** Runs before ANY observer of the transaction, so none reads a stale version. */
  private readonly noteTransaction = (transaction: Y.Transaction): void => {
    for (const type of transaction.changed.keys())
      if (
        Object.is(type, this.root) ||
        Object.is(type._item?.parent, this.root)
      ) {
        this.changeCount++;
        return;
      }
  };

  private readonly observe = (
    events: Y.YEvent<Y.AbstractType<unknown>>[],
  ): void => {
    const ids = new Set<string>();
    for (const event of events) {
      if (event.target === this.root)
        for (const key of event.changes.keys.keys()) ids.add(key);
      else if (typeof event.path[0] === 'string') ids.add(event.path[0]);
    }
    if (ids.size === 0) return;
    const changed = [...ids];
    for (const listener of [...this.listeners]) listener(changed);
  };

  has(id: string): boolean {
    return this.root.has(id);
  }

  get(id: string): ProgramDefinition | undefined {
    const record = this.root.get(id);
    if (!(record instanceof Y.Map)) return undefined;
    return programFromFields(id, (field) => record.get(field));
  }

  list(): readonly ProgramDefinition[] {
    const out: ProgramDefinition[] = [];
    for (const id of [...this.root.keys()].sort()) {
      const def = this.get(id);
      if (def) out.push(def);
    }
    return out;
  }

  /**
   * A definition is ONE value: an upsert replaces the whole record, so two peers
   * upserting concurrently converge on one author's definition rather than a
   * field-wise merge neither wrote (Yjs resolves the two records at the same key
   * as a unit). Keys a newer writer stored outside the definition carry over.
   */
  upsert(def: ProgramDefinition): void {
    const fields = programFields(def);
    transact(this.ydoc, this.origin, () => {
      const existing = this.root.get(def.id);
      const record = new Y.Map<unknown>();
      if (existing instanceof Y.Map)
        for (const [key, value] of existing.entries())
          if (
            !(PROGRAM_FIELDS as readonly string[]).includes(key) &&
            !(value instanceof Y.AbstractType)
          )
            record.set(key, value);
      for (const field of PROGRAM_FIELDS)
        if (fields[field] !== undefined) record.set(field, fields[field]);
      this.root.set(def.id, record);
      this.changeCount++;
    });
  }

  remove(id: string): void {
    if (!this.root.has(id)) return;
    transact(this.ydoc, this.origin, () => {
      this.root.delete(id);
      this.changeCount++;
    });
  }

  findBySourceHash(hash: string): ProgramDefinition | undefined {
    return this.list().find((def) => programSourceHash(def) === hash);
  }

  subscribe(listener: (changedIds: readonly string[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    this.ydoc.off('beforeObserverCalls', this.noteTransaction);
    this.root.unobserveDeep(this.observe);
    this.listeners.clear();
  }
}
