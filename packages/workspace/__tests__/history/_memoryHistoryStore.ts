/**
 * An in-memory property store for the history manager — no Yjs anywhere.
 * The store is the shape the compact model takes: entities with flat
 * property maps, tombstoned rather than destroyed, so an incarnation is the
 * entity plus its generation.
 */
import {
  ABSENT,
  UNRESOLVED,
  entityPathKey,
  type EntityInstance,
  type HistoryBatch,
  type HistoryEntityPath,
  type HistoryStep,
  type HistoryTarget,
  type TextChange,
} from '@repo/engine/history';
import { HistoryManager } from '../../src/history/HistoryManager';

interface Entity {
  generation: number;
  alive: boolean;
  readonly props: Map<string, unknown>;
}

type Instance = EntityInstance & { key: string; generation: number };

export class MemoryStore implements HistoryTarget {
  readonly entities = new Map<string, Entity>();
  private pending: HistoryStep[] | null = null;
  private origin: object | null = null;
  constructor(
    private readonly report: (origin: object, steps: HistoryStep[]) => void,
  ) {}

  /** A user write: one transaction under `origin`. */
  write(origin: object, fn: () => void): void {
    this.transact(origin, fn);
  }

  transact(origin: object, fn: () => void): void {
    const outer = this.pending === null;
    if (outer) {
      this.pending = [];
      this.origin = origin;
    }
    fn();
    if (outer) {
      const steps = this.pending!;
      this.pending = null;
      this.report(this.origin!, steps);
    }
  }

  create(path: HistoryEntityPath, props: Record<string, unknown> = {}): void {
    const key = entityPathKey(path);
    const entity = {
      generation: (this.entities.get(key)?.generation ?? 0) + 1,
      alive: true,
      props: new Map(Object.entries(props)),
    };
    this.entities.set(key, entity);
    this.pending!.push({
      kind: 'lifecycle',
      entity: path,
      before: null,
      after: this.instance(key, entity),
    });
  }

  remove(path: HistoryEntityPath): void {
    this.removeInstance(path);
  }

  set(path: HistoryEntityPath, key: string, value: unknown): void {
    this.writeProperty(path, key, value);
  }

  get(path: HistoryEntityPath, key: string): unknown {
    return this.readProperty(path, key);
  }

  setText(path: HistoryEntityPath, after: string): void {
    const entity = this.live(path)!;
    const before = entity.props.get('text') ?? '';
    entity.props.set('text', after);
    const change = { __textChange: true as const, before, after };
    this.pending!.push({ kind: 'text', entity: path, change });
  }

  private instance(key: string, entity: Entity): Instance {
    return { key, generation: entity.generation } as Instance;
  }

  private live(path: HistoryEntityPath): Entity | undefined {
    const entity = this.entities.get(entityPathKey(path));
    return entity?.alive ? entity : undefined;
  }

  readProperty(entity: HistoryEntityPath, key: string): unknown {
    const found = this.live(entity);
    if (!found) return UNRESOLVED;
    return found.props.has(key) ? found.props.get(key) : ABSENT;
  }

  writeProperty(entity: HistoryEntityPath, key: string, value: unknown): void {
    const found = this.live(entity);
    if (!found) return;
    const before = found.props.has(key) ? found.props.get(key) : ABSENT;
    if (value === ABSENT) found.props.delete(key);
    else found.props.set(key, value);
    this.pending!.push({ kind: 'property', entity, key, before, after: value });
  }

  currentInstance(entity: HistoryEntityPath) {
    const key = entityPathKey(entity);
    const found = this.live(entity);
    return found ? this.instance(key, found) : null;
  }

  sameInstance(current: EntityInstance, recorded: EntityInstance): boolean {
    const a = current as Instance;
    const b = recorded as Instance;
    return a.key === b.key && a.generation === b.generation;
  }

  removeInstance(entity: HistoryEntityPath): void {
    const key = entityPathKey(entity);
    const found = this.live(entity);
    if (!found) return;
    found.alive = false; // tombstone: properties are kept
    this.pending!.push({
      kind: 'lifecycle',
      entity,
      before: this.instance(key, found),
      after: null,
    });
  }

  restoreInstances(
    restores: readonly {
      entity: HistoryEntityPath;
      instance: EntityInstance;
    }[],
  ): boolean {
    let changed = false;
    for (const { entity, instance } of restores) {
      const found = this.entities.get(entityPathKey(entity));
      if (
        !found ||
        found.alive ||
        found.generation !== (instance as Instance).generation
      )
        continue;
      found.alive = true;
      changed = true;
      this.pending!.push({
        kind: 'lifecycle',
        entity,
        before: null,
        after: instance,
      });
    }
    return changed;
  }

  revertText(entity: HistoryEntityPath, change: TextChange): boolean {
    if (
      !('before' in change) ||
      !('after' in change) ||
      typeof change.before !== 'string'
    )
      return false;
    if ((this.live(entity)?.props.get('text') ?? '') !== change.after)
      return false;
    this.setText(entity, change.before);
    return true;
  }

  textChangeIsLive(): boolean {
    return false;
  }
}

/** An untracked writer: another user. */
export const remote = { kind: 'remote' };

export function setup(now = { value: 1000 }, limit?: number) {
  /** Every retention handed out, and whether it was released. */
  const retentions: Array<{ released: number }> = [];
  const retention = () => {
    const state = { released: 0 };
    retentions.push(state);
    return { release: () => (state.released += 1) };
  };
  /** Origins routed elsewhere (a held action's writes). */
  const routes = new Map<object, (batch: HistoryBatch) => void>();
  const store = new MemoryStore((origin, steps) => {
    if (steps.length === 0) return;
    const route = routes.get(origin);
    if (route) route({ origin, steps, retention: retention() });
    else if (origin === remote) manager.recordForeign({ origin, steps });
    else if (origin === manager.origin)
      manager.recordHistory({ origin, steps, retention: retention() });
    else manager.recordTracked({ origin, steps, retention: retention() });
  });
  const manager: HistoryManager = new HistoryManager({
    mergeText: (first: TextChange) => first,
    target: store,
    now: () => now.value,
    limit,
  });
  return { manager, store, now, retentions, routes };
}
