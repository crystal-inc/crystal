import { deepClone } from '../../utils/clone';
import { deepFreezePersistedData } from '../persistedVariable';
import type { MaterializedVariable, VariableId } from '../types';

export type VariablePreviewOwner = symbol;

export interface VariablePreviewChange {
  readonly revision: number;
  readonly affectedVariableIds: readonly VariableId[];
  readonly affectedOwners: readonly VariablePreviewOwner[];
}

export interface OwnedVariablePreviewStore {
  set(variable: MaterializedVariable): void;
  remove(variableId: VariableId): void;
  batch<T>(action: () => T): T;
  clear(): void;
}

interface PreviewEntry {
  readonly sequence: number;
  readonly variable: MaterializedVariable;
}

type Listener = (change: VariablePreviewChange) => void;

/** Owner-scoped, ID-addressed variable substitutions used only by effective reads. */
export class VariablePreviewStore {
  private readonly owners = new Map<
    VariablePreviewOwner,
    Map<VariableId, PreviewEntry>
  >();
  private readonly listeners = new Set<Listener>();
  private sequence = 0;
  private revision = 0;
  private contextRevision = 0;
  private readonly ownerContextRevisions = new Map<VariablePreviewOwner, number>();
  private batchDepth = 0;
  private readonly pendingIds = new Set<VariableId>();
  private readonly pendingOwners = new Set<VariablePreviewOwner>();

  forOwner(owner: VariablePreviewOwner): OwnedVariablePreviewStore {
    return Object.freeze({
      set: (variable: MaterializedVariable) => this.set(owner, variable),
      remove: (variableId: VariableId) => this.remove(owner, variableId),
      batch: <T>(action: () => T) => this.batch(action),
      clear: () => this.clear(owner),
    });
  }

  getRevision(): number {
    return this.revision;
  }

  getContextRevision(excludingOwner?: VariablePreviewOwner): number {
    return (
      this.contextRevision -
      (excludingOwner === undefined
        ? 0
        : (this.ownerContextRevisions.get(excludingOwner) ?? 0))
    );
  }

  /** Stable cache key for the effective preview layer visible to one reader. */
  getContextKey(excludingOwner?: VariablePreviewOwner): string {
    if (excludingOwner === undefined) return String(this.revision);
    const sequences: number[] = [];
    for (const [owner, entries] of this.owners) {
      if (owner === excludingOwner) continue;
      for (const entry of entries.values()) sequences.push(entry.sequence);
    }
    return sequences.sort((left, right) => left - right).join(',');
  }

  hasPreviews(): boolean {
    return this.owners.size > 0;
  }

  getEffective(
    canonical: MaterializedVariable,
    excludingOwner?: VariablePreviewOwner,
  ): MaterializedVariable {
    let winner: PreviewEntry | undefined;
    for (const [owner, entries] of this.owners) {
      if (owner === excludingOwner) continue;
      const candidate = entries.get(canonical.id);
      if (candidate && (!winner || candidate.sequence > winner.sequence))
        winner = candidate;
    }
    return winner?.variable ?? canonical;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private set(
    owner: VariablePreviewOwner,
    variable: MaterializedVariable,
  ): void {
    let entries = this.owners.get(owner);
    if (!entries) {
      entries = new Map();
      this.owners.set(owner, entries);
    }
    const owned = deepFreezePersistedData(
      deepClone(variable),
    ) as MaterializedVariable;
    entries.set(variable.id, { sequence: ++this.sequence, variable: owned });
    this.changed(owner, variable.id);
  }

  private remove(owner: VariablePreviewOwner, variableId: VariableId): void {
    const entries = this.owners.get(owner);
    if (!entries?.delete(variableId)) return;
    if (entries.size === 0) this.owners.delete(owner);
    this.changed(owner, variableId);
  }

  private clear(owner: VariablePreviewOwner): void {
    const entries = this.owners.get(owner);
    if (!entries) return;
    this.owners.delete(owner);
    this.batch(() => {
      for (const variableId of entries.keys()) this.changed(owner, variableId);
    });
  }

  private batch<T>(action: () => T): T {
    this.batchDepth += 1;
    try {
      return action();
    } finally {
      this.batchDepth -= 1;
      if (this.batchDepth === 0) this.flush();
    }
  }

  private changed(owner: VariablePreviewOwner, variableId: VariableId): void {
    this.pendingIds.add(variableId);
    this.pendingOwners.add(owner);
    if (this.batchDepth === 0) this.flush();
  }

  private flush(): void {
    if (this.pendingIds.size === 0) return;
    const affectedOwners = Object.freeze([...this.pendingOwners]);
    this.contextRevision += affectedOwners.length;
    for (const owner of affectedOwners) {
      this.ownerContextRevisions.set(
        owner,
        (this.ownerContextRevisions.get(owner) ?? 0) + 1,
      );
    }
    const change = Object.freeze({
      revision: ++this.revision,
      affectedVariableIds: Object.freeze([...this.pendingIds]),
      affectedOwners,
    });
    this.pendingIds.clear();
    this.pendingOwners.clear();
    for (const listener of [...this.listeners]) listener(change);
  }
}
