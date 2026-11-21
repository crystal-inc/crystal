import type { JsonValue } from '@repo/document-ops';
import type { ProgramDefinition } from '@repo/paint';
import type {
  CompactDocument,
  DocumentChange,
} from '../compact/CompactDocument';
import {
  PROGRAM_FIELDS,
  programFields,
  programFromFields,
  programSourceHash,
  type ProgramRegistry,
} from './ProgramRegistry';

const KIND = 'program';

/**
 * The registry over a compact document's `program` entities. Removing a
 * definition tombstones it (undo clears the tombstone); upserting a removed id
 * brings the record back as a new incarnation holding only the new fields.
 * Every upsert writes all definition fields, so concurrent upserts resolve to
 * one author's whole definition.
 */
export class CompactProgramRegistry implements ProgramRegistry {
  private readonly listeners = new Set<
    (changedIds: readonly string[]) => void
  >();
  private readonly unsubscribe: () => void;

  private readonly compact: CompactDocument;
  private readonly origin: unknown;
  private changeCount = 0;

  constructor(compact: CompactDocument, origin: unknown) {
    this.compact = compact;
    this.origin = origin;
    this.unsubscribe = compact.subscribe(this.onChange);
  }

  get version(): number {
    return this.changeCount;
  }

  private readonly onChange = (change: DocumentChange): void => {
    const ids: string[] = [];
    for (const entity of change.entities.values())
      if (entity.kind === KIND) ids.push(entity.id);
    if (ids.length === 0) return;
    this.changeCount++;
    for (const listener of [...this.listeners]) listener(ids);
  };

  has(id: string): boolean {
    return this.compact.isLive(KIND, id);
  }

  get(id: string): ProgramDefinition | undefined {
    if (!this.compact.isLive(KIND, id)) return undefined;
    return programFromFields(id, (field) => this.compact.get(KIND, id, field));
  }

  list(): readonly ProgramDefinition[] {
    const out: ProgramDefinition[] = [];
    for (const id of [...this.compact.ids(KIND)].sort()) {
      const def = this.get(id);
      if (def) out.push(def);
    }
    return out;
  }

  upsert(def: ProgramDefinition): void {
    const fields = programFields(def) as Record<string, JsonValue | undefined>;
    this.compact.transact(this.origin, () => {
      if (!this.compact.exists(KIND, def.id)) {
        const props: Record<string, JsonValue> = {};
        for (const field of PROGRAM_FIELDS)
          if (fields[field] !== undefined) props[field] = fields[field]!;
        this.compact.create(KIND, def.id, props);
        this.changeCount++;
        return;
      }
      if (!this.compact.isLive(KIND, def.id)) {
        // A new incarnation starts clean, as a re-created Yjs record does:
        // nothing the removed one held outside the definition carries over.
        this.compact.untombstone(KIND, def.id, true);
        const stale: string[] = [];
        this.compact.forEachProp(KIND, def.id, (key) => {
          if (
            !key.startsWith('sys:') &&
            !(PROGRAM_FIELDS as readonly string[]).includes(key)
          )
            stale.push(key);
        });
        for (const key of stale) this.compact.set(KIND, def.id, key, undefined);
      }
      // Every field is written, changed or not (absent ones as ABSENT): the
      // whole definition is one write, so a concurrent upsert sequenced after
      // it replaces all of it rather than merging field by field.
      for (const field of PROGRAM_FIELDS)
        this.compact.set(KIND, def.id, field, fields[field]);
      this.changeCount++;
    });
  }

  remove(id: string): void {
    if (!this.compact.isLive(KIND, id)) return;
    this.compact.transact(this.origin, () => {
      this.compact.tombstone(KIND, id);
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
    this.unsubscribe();
    this.listeners.clear();
  }
}
