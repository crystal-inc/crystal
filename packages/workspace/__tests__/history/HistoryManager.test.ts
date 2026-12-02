/**
 * The history manager over an in-memory property store — no Yjs anywhere.
 * The store is the shape the compact model takes: entities with flat
 * property maps, tombstoned rather than destroyed, so an incarnation is the
 * entity plus its generation.
 */
import { describe, expect, it } from 'vitest';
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

class MemoryStore implements HistoryTarget {
  readonly entities = new Map<string, Entity>();
  private pending: HistoryStep[] | null = null;
  private origin: object | null = null;
  constructor(private readonly report: (origin: object, steps: HistoryStep[]) => void) {}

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
    const entity = { generation: (this.entities.get(key)?.generation ?? 0) + 1, alive: true, props: new Map(Object.entries(props)) };
    this.entities.set(key, entity);
    this.pending!.push({ kind: 'lifecycle', entity: path, before: null, after: this.instance(key, entity) });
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
    this.pending!.push({ kind: 'lifecycle', entity, before: this.instance(key, found), after: null });
  }

  restoreInstances(restores: readonly { entity: HistoryEntityPath; instance: EntityInstance }[]): boolean {
    let changed = false;
    for (const { entity, instance } of restores) {
      const found = this.entities.get(entityPathKey(entity));
      if (!found || found.alive || found.generation !== (instance as Instance).generation) continue;
      found.alive = true;
      changed = true;
      this.pending!.push({ kind: 'lifecycle', entity, before: null, after: instance });
    }
    return changed;
  }

  revertText(entity: HistoryEntityPath, change: TextChange): boolean {
    if (!('before' in change) || !('after' in change) || typeof change.before !== 'string')
      return false;
    if ((this.live(entity)?.props.get('text') ?? '') !== change.after) return false;
    this.setText(entity, change.before);
    return true;
  }

  textChangeIsLive(): boolean {
    return false;
  }
}

/** An untracked writer: another user. */
const remote = { kind: 'remote' };

function setup(now = { value: 1000 }, limit?: number) {
  const manager = new HistoryManager({
    mergeText: (first: TextChange) => first,
    now: () => now.value,
    limit,
  });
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
  return { manager, store, now, retentions, routes };
}

const user = { kind: 'local' };
const node = ['nodes', 'a'];

describe('HistoryManager (store-agnostic)', () => {
  it('undoes and redoes property writes and entity lifecycle', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { x: 1 }));
    manager.stopCapturing();
    now.value += 10;
    store.write(user, () => store.set(node, 'x', 2));

    manager.undo(store);
    expect(store.get(node, 'x')).toBe(1);
    manager.undo(store);
    expect(store.get(node, 'x')).toBe(UNRESOLVED);
    manager.redo(store);
    expect(store.get(node, 'x')).toBe(1);
    manager.redo(store);
    expect(store.get(node, 'x')).toBe(2);
  });

  it('undoes one atomic resize even when layout outlasts the typing capture window', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { width: 100, height: 80 }));
    manager.stopCapturing();
    const resize = { kind: 'local', label: 'Resize' };
    const scope = manager.beginScope('Resize', resize, [user]);
    store.write(resize, () => store.set(node, 'width', 240));
    now.value += 1_000;
    store.write(resize, () => store.set(node, 'height', 120));
    manager.commitScope(scope);
    expect(manager.undoDepth).toBe(2);
    manager.undo(store);
    expect([store.get(node, 'width'), store.get(node, 'height')]).toEqual([100, 80]);
    manager.redo(store);
    expect([store.get(node, 'width'), store.get(node, 'height')]).toEqual([240, 120]);
  });

  it('keeps an atomic action one entry when its host-origin writes outlast the capture window', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { x: 1, y: 1 }));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    // The graph writes under the document's own origin, not the action's.
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 2_000;
    store.write(user, () => store.set(node, 'y', 2));
    // A writer with a label of its own keeps an entry of its own.
    now.value += 2_000;
    store.write({ kind: 'agent', label: 'Agent edit' }, () => store.set(node, 'z', 2));
    manager.commitScope(scope);
    expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
      undefined,
      'Duplicate page',
      'Agent edit',
    ]);
    manager.undo(store);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([1, 1, ABSENT]);
  });

  it("keeps another tracked writer (typing) out of a long action's entry", () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, y: 1, t: 1 }));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    // The action's first write is the document's, after an await.
    now.value += 2_000;
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 2_000;
    store.write(typing, () => store.set(node, 't', 2));
    now.value += 2_000;
    store.write(user, () => store.set(node, 'y', 2));
    manager.commitScope(scope);
    expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
      undefined,
      'Duplicate page',
      undefined,
    ]);
    // The typing is its own step; the action stays one.
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 't')]).toEqual([2, 2, 1]);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 't')]).toEqual([1, 1, 1]);
  });

  it("keeps typing inside the capture window out of a long action's entry", () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, y: 1, t: 1 }));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 100;
    store.write(typing, () => store.set(node, 't', 2));
    now.value += 100;
    store.write(user, () => store.set(node, 'y', 2));
    now.value += 100;
    // Typing keeps coalescing with its own previous keystroke.
    store.write(typing, () => store.set(node, 't', 3));
    manager.commitScope(scope);
    expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
      undefined,
      'Duplicate page',
      undefined,
    ]);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 't')]).toEqual([2, 2, 1]);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 't')]).toEqual([1, 1, 1]);
    manager.redo(store);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 't')]).toEqual([2, 2, 1]);
    manager.redo(store);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 't')]).toEqual([2, 2, 3]);
  });

  it("rolls a failed action back without taking another writer's entries", () => {
    const { manager, store, now, retentions } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, k: 1, t: 1 }));
    manager.stopCapturing();
    const popped: unknown[] = [];
    manager.on('popped', (event) => popped.push(event.entry.label));
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 2));
    store.write(user, () => store.set(node, 'k', 2));
    now.value += 100;
    store.write(typing, () => {
      store.set(node, 't', 2);
      store.set(node, 'k', 5);
    });
    now.value += 100;
    // The action writes over the typed value afterwards.
    store.write(user, () => store.set(node, 'k', 3));
    manager.rollbackScope(scope, store);
    // The action is gone; the typing and its value survive.
    expect([store.get(node, 'x'), store.get(node, 'k'), store.get(node, 't')]).toEqual([1, 5, 2]);
    expect(popped).toEqual(['Duplicate page']);
    expect(manager.undoEntries().map((entry) => entry.label)).toEqual([undefined, undefined]);
    manager.undo(store);
    expect([store.get(node, 'k'), store.get(node, 't')]).toEqual([1, 1]);
    // Nothing the rollback dropped is still held.
    manager.clear();
    expect(retentions.every((state) => state.released === 1)).toBe(true);
  });

  it('undoes an action that wrote over typing newer than its entry back past the typing', () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, k: 1, t: 1 }));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 100;
    store.write(typing, () => {
      store.set(node, 'k', 5);
      store.set(node, 't', 5);
    });
    now.value += 100;
    // The action's write to k comes after the typing's, in an older entry.
    store.write(user, () => store.set(node, 'k', 3));
    manager.commitScope(scope);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'k'), store.get(node, 't')]).toEqual([2, 3, 1]);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'k'), store.get(node, 't')]).toEqual([1, 1, 1]);
    manager.redo(store);
    manager.redo(store);
    expect([store.get(node, 'x'), store.get(node, 'k'), store.get(node, 't')]).toEqual([2, 3, 5]);
  });

  it('rolls an action that wrote over typing newer than its entry back to the typed value', () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, k: 1 }));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 100;
    store.write(typing, () => store.set(node, 'k', 5));
    now.value += 100;
    store.write(user, () => store.set(node, 'k', 3));
    manager.rollbackScope(scope, store);
    expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([1, 5]);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([1, 1]);
  });

  it('coalesces writes inside the capture window unless capturing stopped', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node));
    store.write(user, () => store.set(node, 'x', 1));
    expect(manager.undoDepth).toBe(1);
    now.value += 600;
    store.write(user, () => store.set(node, 'x', 2));
    manager.stopCapturing();
    store.write(user, () => store.set(node, 'x', 3));
    expect(manager.undoDepth).toBe(3);
  });

  it('leaves a value another writer changed, and skips an entry that no longer changes anything', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { x: 1, y: 1 }));
    manager.stopCapturing();
    now.value += 10;
    store.write(user, () => store.set(node, 'x', 2));
    manager.stopCapturing();
    // Another writer (not tracked) overwrites our x.
    store.transact(remote, () => store.set(node, 'x', 9));

    // The x entry is dead, so the undo reaches the creation instead.
    manager.undo(store);
    expect(store.get(node, 'x')).toBe(UNRESOLVED);
    expect(manager.undoDepth).toBe(0);
  });

  it('detaches redo for an atomic scope and restores it on rollback', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { x: 1 }));
    manager.stopCapturing();
    now.value += 10;
    store.write(user, () => store.set(node, 'x', 2));
    manager.undo(store);
    expect(manager.redoDepth).toBe(1);

    const scope = manager.beginScope('Failing', { label: 'Failing' }, [user]);
    store.write(user, () => store.set(node, 'y', 1));
    manager.rollbackScope(scope, store);
    expect(store.get(node, 'y')).toBe(ABSENT);
    expect(manager.undoDepth).toBe(1);
    expect(manager.redoDepth).toBe(1);
    manager.redo(store);
    expect(store.get(node, 'x')).toBe(2);

    const committed = manager.beginScope('Edit', { label: 'Edit' }, [user]);
    store.write(user, () => store.set(node, 'z', 1));
    manager.commitScope(committed);
    expect(manager.redoDepth).toBe(0);
    expect(manager.peekUndo()?.label).toBe('Edit');
  });

  it('carries local effects and amendments with the entry in both directions', () => {
    const { manager, store } = setup();
    const origin = { label: 'Enter editing' };
    let editing: string | null = null;
    const scope = manager.beginScope('Enter editing', origin, [user]);
    editing = 'a';
    manager.recordLocalEffect({ apply: () => (editing = 'a'), revert: () => (editing = null) }, user);
    let amended = 0;
    manager.commitScope(scope);
    expect(manager.amend(origin, { apply: () => (amended += 1), revert: () => (amended -= 1) })).toBe(true);

    manager.undo(store);
    expect(editing).toBeNull();
    expect(amended).toBe(-1);
    manager.redo(store);
    expect(editing).toBe('a');
    expect(amended).toBe(0);
  });

  it('keeps effects when an ordinary coalesced edit ends where it started', () => {
    const { manager, store } = setup();
    const origin = { label: 'Edit' };
    const record = { apply: () => (effects += 1), revert: () => (effects -= 1) };
    let effects = 2;
    store.write(remote, () => store.create(node, { x: 0 }));
    store.write(origin, () => store.set(node, 'x', 1));
    manager.recordLocalEffect(record, origin);
    expect(manager.amend(origin, record)).toBe(true);
    store.write(origin, () => store.set(node, 'x', 0));

    expect(manager.undo(store)?.label).toBe('Edit');
    expect(effects).toBe(0);
    expect(manager.redo(store)?.label).toBe('Edit');
    expect(effects).toBe(2);
  });

  it('restores a whole tombstoned subtree in one store call', () => {
    const { manager, store } = setup();
    const children = Array.from({ length: 50 }, (_, index) => ['nodes', `c${index}`]);
    store.write(user, () => children.forEach((path) => store.create(path, { x: 1 })));
    manager.stopCapturing();
    store.write(user, () => children.forEach((path) => store.remove(path)));

    let calls = 0;
    const restore = store.restoreInstances.bind(store);
    store.restoreInstances = (restores) => {
      calls += 1;
      return restore(restores);
    };
    manager.undo(store);
    expect(calls).toBe(1);
    expect(children.every((path) => store.get(path, 'x') === 1)).toBe(true);
  });

  it('rolls back an action without removing what it created while another writer wrote into it', () => {
    const { manager, store } = setup();
    const page = ['pages', 'p'];
    const own = ['pages', 'p', 'own'];
    const theirs = ['pages', 'p', 'theirs'];
    const scope = manager.beginScope('Add page', { label: 'Add page' }, [user]);
    store.write(user, () => store.create(page, { name: 'Local' }));
    store.write(user, () => store.create(own, { x: 1 }));
    store.write(user, () => store.set(page, 'name', 'Renamed'));
    store.transact(remote, () => store.create(theirs, { x: 2 }));
    manager.rollbackScope(scope, store);
    // The peer's node keeps the page; the action's own writes are gone.
    expect(store.get(theirs, 'x')).toBe(2);
    expect(store.get(own, 'x')).toBe(UNRESOLVED);
    expect(store.get(page, 'name')).toBe('Local');
    expect(manager.undoDepth).toBe(0);
  });

  it('removes what a rolled-back action created when the peer content is gone again', () => {
    const { manager, store } = setup();
    const page = ['pages', 'p'];
    const scope = manager.beginScope('Add page', { label: 'Add page' }, [user]);
    store.write(user, () => store.create(page, { name: 'Local' }));
    store.transact(remote, () => store.set(page, 'remote', 1));
    store.transact(remote, () => store.set(page, 'remote', ABSENT));
    manager.rollbackScope(scope, store);
    expect(store.get(page, 'name')).toBe(UNRESOLVED);
  });

  it('rolls a key a peer wrote during the action back to the peer value, never past it', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { name: 'Saved' }));
    manager.stopCapturing();
    now.value += 10;
    const scope = manager.beginScope('Rename', { label: 'Rename' }, [user]);
    store.write(user, () => store.set(node, 'name', 'First'));
    store.transact(remote, () => store.set(node, 'name', 'Remote'));
    store.write(user, () => store.set(node, 'name', 'Second'));
    manager.rollbackScope(scope, store);
    expect(store.get(node, 'name')).toBe('Remote');
  });

  it('drops the detached redo when a rolled-back action leaves another writer above it', () => {
    const { manager, store, now, retentions } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, t: 1 }));
    manager.stopCapturing();
    now.value += 10;
    store.write(user, () => store.set(node, 'x', 2));
    manager.undo(store);
    expect(manager.redoDepth).toBe(1);
    const scope = manager.beginScope('Failing', { label: 'Failing' }, [user]);
    store.write(user, () => store.set(node, 'y', 1));
    now.value += 100;
    store.write(typing, () => store.set(node, 't', 2));
    manager.rollbackScope(scope, store);
    // Redo would replay x over a state the typing changed since.
    expect(manager.redoDepth).toBe(0);
    expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 't')]).toEqual([1, ABSENT, 2]);
    manager.clear();
    expect(retentions.every((state) => state.released === 1)).toBe(true);
  });

  it("undoes typing coalesced over an action's write back to the action's value", () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, k: 'v0' }));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 100;
    store.write(typing, () => store.set(node, 'k', 't1'));
    now.value += 100;
    store.write(user, () => store.set(node, 'k', 'a2'));
    now.value += 100;
    // The same keystroke run writes k again, over the action's value.
    store.write(typing, () => store.set(node, 'k', 't2'));
    manager.commitScope(scope);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([2, 'a2']);
    manager.undo(store);
    expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([1, 'v0']);
  });

  it('rolls an action back under typing coalesced over its write', () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { x: 1, k: 'v0' }));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const scope = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 100;
    store.write(typing, () => store.set(node, 'k', 't1'));
    now.value += 100;
    store.write(user, () => store.set(node, 'k', 'a2'));
    now.value += 100;
    store.write(typing, () => store.set(node, 'k', 't2'));
    manager.rollbackScope(scope, store);
    expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([1, 't2']);
    manager.undo(store);
    expect(store.get(node, 'k')).toBe('v0');
  });

  it('forgets rollback values once the action commits', () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { k: 1 }));
    manager.stopCapturing();
    const scope = manager.beginScope('Edit', { label: 'Edit' }, [user]);
    store.write(user, () => store.set(node, 'k', 2));
    now.value += 100;
    store.write(typing, () => store.set(node, 'k', 3));
    const [entry] = [...scope.entries];
    expect(entry!.rollbackBefore?.size).toBe(1);
    manager.commitScope(scope);
    expect(entry!.rollbackBefore).toBeUndefined();
  });

  it('releases retentions when entries are trimmed or cleared, and hands top-discarded ones down', () => {
    const now = { value: 1000 };
    const { manager, store, retentions } = setup(now, 3);
    store.write(user, () => store.create(node, { x: 0 }));
    for (let index = 1; index <= 4; index += 1) {
      manager.stopCapturing();
      store.write(user, () => store.set(node, 'x', index));
    }
    // Five entries, three kept: the two oldest retentions are released.
    expect(manager.undoDepth).toBe(3);
    expect(retentions.map((r) => r.released)).toEqual([1, 1, 0, 0, 0]);
    // An undone entry hands its retention to its redo counterpart.
    manager.undo(store);
    expect(manager.retainedCount).toBe(4);
    // A new write invalidates redo: those retentions move to the newest undo
    // entry (an older entry may still reach content through them).
    manager.stopCapturing();
    store.write(user, () => store.set(node, 'y', 1));
    expect(retentions.every((r) => r.released <= 1)).toBe(true);
    expect(manager.retainedCount).toBe(retentions.filter((r) => r.released === 0).length);
    manager.clear();
    expect(retentions.every((r) => r.released === 1)).toBe(true);
    expect(manager.retainedCount).toBe(0);
  });
  describe('held actions', () => {
    const importing = { kind: 'local', label: 'Import' };
    const agent = { kind: 'agent', label: 'Agent' };
    const held = (manager: HistoryManager, routes: Map<object, (batch: HistoryBatch) => void>) => {
      const action = manager.holdAction(importing);
      routes.set(importing, (batch) => action.record(batch));
      return action;
    };
    const sliced = (manager: HistoryManager, routes: Map<object, (batch: HistoryBatch) => void>) => {
      const action = manager.holdAction(agent, 'first-write');
      routes.set(agent, (batch) => action.record(batch));
      return action;
    };

    it('rebases a later slice over a user write whose entry is above it', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write(user, () => store.set(node, 'y', 2));
      store.write(agent, () => store.set(node, 'y', 3));
      expect(manager.undoDepth).toBe(1);
      action.commit();
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Agent', undefined]);

      manager.undo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it('keeps a reserved entry below an atomic action opened after its first write', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'y', 2));
      action.commit();
      manager.rollbackScope(edit, store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([1, 0]);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Agent']);
      manager.undo(store);
      expect(store.get(node, 'x')).toBe(0);
    });

    it.each([false, true])('invalidates redo predating a sliced write when an edit rolls back (agent commits first: %s)', (agentFirst) => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0, z: 0 }));
      store.write(user, () => store.set(node, 'z', 1));
      manager.undo(store);
      expect(manager.redoDepth).toBe(1);

      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'y', 2));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      if (agentFirst) action.commit();
      manager.rollbackScope(edit, store);
      expect(manager.redoDepth).toBe(0);
      expect(manager.redo(store)).toBeNull();
      if (!agentFirst) action.commit();

      expect(manager.redoDepth).toBe(0);
      expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([1, 0, 0]);
    });

    it('can restore detached redo when the held action never wrote a step', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      store.write(user, () => store.set(node, 'x', 1));
      manager.undo(store);
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'y', 2));
      const action = sliced(manager, routes);
      action.record({ origin: agent, steps: [] });
      manager.rollbackScope(edit, store);
      expect(action.commit()).toBe(false);

      expect(manager.redoDepth).toBe(1);
      manager.redo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([1, 0]);
    });

    it.each([false, true])('undoes a sliced write without restoring a canceled edit (agent commits first: %s)', (agentFirst) => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0 }));
      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'x', 2));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 3));
      if (agentFirst) action.commit();
      manager.rollbackScope(edit, store);
      if (!agentFirst) action.commit();

      expect(store.get(node, 'x')).toBe(3);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Agent']);
      manager.undo(store);
      expect(store.get(node, 'x')).toBe(0);
      manager.redo(store);
      expect(store.get(node, 'x')).toBe(3);
    });

    it('keeps the first before value when a later agent part overwrites an open edit', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(agent, () => store.set(node, 'x', 3));
      action.commit();
      manager.rollbackScope(edit, store);

      expect(store.get(node, 'x')).toBe(3);
      manager.undo(store);
      expect(store.get(node, 'x')).toBe(0);
    });

    it.each([false, true])('undoes a later slice across a split edit that rolls back (agent commits first: %s)', (agentFirst) => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'x', 2));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'y', 1));
      store.write(user, () => store.set(node, 'x', 3));
      store.write(agent, () => store.set(node, 'x', 4));
      if (agentFirst) action.commit();
      manager.rollbackScope(edit, store);
      if (!agentFirst) action.commit();

      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([4, 1]);
      manager.undo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it('does not undo a surviving writer before a later slice reservation', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(typing, () => store.set(node, 'x', 5));
      manager.stopCapturing();
      store.write(user, () => store.set(node, 'x', 3));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'y', 1));
      store.write(user, () => store.set(node, 'x', 8));
      store.write(agent, () => store.set(node, 'x', 4));
      action.commit();
      manager.rollbackScope(edit, store);

      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([4, 1]);
      manager.undo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([5, 0]);
      manager.undo(store);
      expect(store.get(node, 'x')).toBe(0);
    });

    it('keeps an independent older entry that wrote the same value as the canceled edit', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(typing, () => store.set(node, 'x', 5));
      manager.stopCapturing();
      store.write(typing, () => store.set(node, 'x', 2));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 3));
      action.commit();
      manager.rollbackScope(edit, store);

      expect(store.get(node, 'x')).toBe(3);
      manager.undo(store);
      expect(store.get(node, 'x')).toBe(2);
      manager.undo(store);
      expect(store.get(node, 'x')).toBe(5);
      manager.undo(store);
      expect(store.get(node, 'x')).toBe(0);
    });

    it.each([
      { agentFirst: false, agentValue: 4 },
      { agentFirst: true, agentValue: 4 },
      { agentFirst: false, agentValue: 2 },
      { agentFirst: true, agentValue: 2 },
    ])('undoes typing through a canceled edit back to agent value $agentValue (agent commits first: $agentFirst)', ({ agentFirst, agentValue }) => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 2));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'y', 1));
      store.write(user, () => store.set(node, 'x', 3));
      store.write(agent, () => store.set(node, 'x', agentValue));
      store.write(user, () => store.set(node, 'x', 5));
      store.write(typing, () => store.set(node, 'x', 6));
      if (agentFirst) action.commit();
      manager.rollbackScope(edit, store);
      if (!agentFirst) action.commit();

      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([6, 1]);
      expect(manager.undo(store)?.label).toBe('Typing');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([agentValue, 1]);
      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it.each([false, true])('keeps the typing baseline when a canceled edit writes again (agent commits first: %s)', (agentFirst) => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'y', 1));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(agent, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'x', 4));
      store.write(typing, () => store.set(node, 'x', 5));
      store.write(user, () => store.set(node, 'x', 6));
      if (agentFirst) action.commit();
      manager.rollbackScope(edit, store);
      if (!agentFirst) action.commit();

      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([5, 1]);
      expect(manager.undo(store)?.label).toBe('Typing');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([3, 1]);
      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it.each([['agent', agent], ['peer', remote]] as const)('uses the newer %s value as the typing baseline after a rollback', (_writer, origin) => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'y', 1));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(agent, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'x', 4));
      store.write(typing, () => store.set(node, 'x', 5));
      store.write(origin, () => store.set(node, 'x', 7));
      store.write(typing, () => store.set(node, 'x', 8));
      manager.rollbackScope(edit, store);
      action.commit();

      expect(manager.undo(store)?.label).toBe('Typing');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([7, 1]);
    });

    it.each([false, true])('undoes a slice past a coalesced canceled edit above its reservation (agent commits first: %s)', (agentFirst) => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'y', 1));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(typing, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'x', 4));
      store.write(agent, () => store.set(node, 'x', 5));
      if (agentFirst) action.commit();
      manager.rollbackScope(edit, store);
      if (!agentFirst) action.commit();

      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([5, 1]);
      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it.each([false, true])('undoes the coalesced edit that actually wrote a repeated value (agent commits first: %s)', (agentFirst) => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 1));
      store.write(typing, () => store.set(node, 'x', 2));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 0));
      store.write(typing, () => store.set(node, 'x', 1));
      store.write(user, () => store.set(node, 'x', 2));
      if (agentFirst) action.commit();
      manager.commitScope(edit);
      if (!agentFirst) action.commit();

      expect(manager.undo(store)?.label).toBe('Properties');
      expect(store.get(node, 'x')).toBe(0);
      expect(manager.undo(store)).toBeNull();
      expect(manager.redo(store)?.label).toBe('Properties');
      expect(store.get(node, 'x')).toBe(2);
    });

    it('undoes text typing and then the owner of the repeated property value', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      const earlierAgent = { kind: 'agent', label: 'Earlier agent write' };
      store.write(remote, () => store.create(node, { x: 0, text: '' }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 1));
      manager.stopCapturing();
      store.write(earlierAgent, () => store.set(node, 'x', 2));
      manager.stopCapturing();
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 0));
      action.commit();
      store.write(typing, () => store.setText(node, 'Typing'));
      store.write(user, () => store.set(node, 'x', 2));
      manager.commitScope(edit);

      expect(manager.undo(store)?.label).toBe('Typing');
      expect([store.get(node, 'x'), store.get(node, 'text')]).toEqual([2, '']);
      expect(manager.undo(store)?.label).toBe('Properties');
      expect(store.get(node, 'x')).toBe(0);
      expect(manager.undo(store)).toBeNull();
    });

    it('can attribute a repeated value before the overwritten slice enters history', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, text: '' }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 1));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 2));
      store.write(typing, () => store.setText(node, 'Typing'));
      store.write(user, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'x', 2));
      manager.commitScope(edit);
      action.commit();

      expect(manager.undo(store)?.label).toBe('Typing');
      expect(manager.undo(store)?.label).toBe('Properties');
      expect([store.get(node, 'x'), store.get(node, 'text')]).toEqual([0, '']);
    });

    it('undoes typing across slices back to the last agent value', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, y: 0, z: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'z', 1));
      store.write(typing, () => store.set(node, 'y', 2));
      store.write(agent, () => store.set(node, 'y', 3));
      store.write(typing, () => store.set(node, 'y', 4));
      action.commit();
      manager.commitScope(edit);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
        'Agent', 'Properties', 'Typing',
      ]);

      manager.undo(store);
      expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([1, 3, 1]);
      manager.undo(store);
      manager.undo(store);
      expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([0, 0, 0]);
    });

    it('undoes a committed edit across slices back to the last agent value', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'y', 1));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(agent, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'x', 4));
      action.commit();
      manager.commitScope(edit);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
        'Agent', 'Properties',
      ]);

      manager.undo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([3, 1]);
      manager.undo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
      manager.redo(store);
      manager.redo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([4, 1]);
    });

    it('skips a newer edit when a later slice already supplies its value', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write(user, () => store.set(node, 'y', 2));
      store.write(agent, () => store.set(node, 'y', 3));
      store.write(agent, () => store.set(node, 'y', 2));
      action.commit();

      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it('undoes and redoes the effects of an edit whose property a later slice replaced', () => {
      const { manager, store, routes } = setup();
      const origin = { label: 'Edit' };
      let applied = true;
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write(origin, () => store.set(node, 'y', 2));
      manager.recordLocalEffect({ apply: () => (applied = true), revert: () => (applied = false) }, origin);
      store.write(agent, () => store.set(node, 'y', 3));
      store.write(agent, () => store.set(node, 'y', 2));
      action.commit();

      expect(manager.undo(store)?.label).toBe('Edit');
      expect(applied).toBe(false);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([1, 2]);
      expect(manager.redo(store)?.label).toBe('Edit');
      expect(applied).toBe(true);
      expect(manager.undo(store)?.label).toBe('Edit');
      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it('keeps redo created by undoing a later user edit during a sliced write', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write(user, () => store.set(node, 'y', 2));
      manager.undo(store);
      action.commit();

      expect(manager.redoDepth).toBe(1);
      manager.redo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([1, 2]);
    });

    it('keeps discarded slice writes outside history when the open edit rolls back', () => {
      const { manager, store, routes, retentions } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      store.write(user, () => store.set(node, 'y', 1));
      manager.undo(store);
      expect(manager.redoDepth).toBe(1);
      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'x', 2));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 3));
      action.discard();
      manager.rollbackScope(edit, store);

      expect(store.get(node, 'x')).toBe(3);
      expect(manager.undoDepth).toBe(0);
      expect(manager.redoDepth).toBe(0);
      expect(retentions.every((retention) => retention.released === 1)).toBe(true);
    });

    it('lands as one new entry on top, after the entries made meanwhile', () => {
      const { manager, store, routes } = setup();
      const action = held(manager, routes);
      store.transact(importing, () => store.create(['nodes', 'i'], { x: 0 }));
      store.write(user, () => store.create(node, { k: 1 }));
      store.transact(importing, () => store.set(['nodes', 'i'], 'x', 1));
      expect(manager.undoDepth).toBe(1);
      expect(action.commit()).toBe(true);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual([undefined, 'Import']);
      manager.undo(store);
      expect(store.get(['nodes', 'i'], 'x')).toBe(UNRESOLVED);
      expect(store.get(node, 'k')).toBe(1);
      manager.redo(store);
      expect(store.get(['nodes', 'i'], 'x')).toBe(1);
    });

    it('leaves both stacks alone until it lands, then drops redo like any action', () => {
      const { manager, store, routes } = setup();
      store.write(user, () => store.create(node, { k: 1 }));
      const action = held(manager, routes);
      manager.undo(store);
      store.transact(importing, () => store.create(['nodes', 'i']));
      expect([manager.undoDepth, manager.redoDepth]).toEqual([0, 1]);
      manager.redo(store);
      manager.undo(store);
      expect(action.commit()).toBe(true);
      expect([manager.undoDepth, manager.redoDepth]).toEqual([1, 0]);
    });

    it('is not coalesced with a write right after it lands', () => {
      const { manager, store, routes } = setup();
      const action = held(manager, routes);
      store.transact(importing, () => store.create(['nodes', 'i']));
      action.commit();
      store.write(user, () => store.create(node));
      expect(manager.undoDepth).toBe(2);
    });

    it('adds no entry when nothing was written, and releases a discarded hold', () => {
      const { manager, store, routes, retentions } = setup();
      expect(held(manager, routes).commit()).toBe(false);
      routes.clear();
      const action = held(manager, routes);
      store.transact(importing, () => store.create(['nodes', 'i']));
      action.discard();
      expect(manager.undoDepth).toBe(0);
      expect(retentions.every((state) => state.released === 1)).toBe(true);
      expect(action.commit()).toBe(false);
    });

    it("is another writer's work to an action open meanwhile, kept by its rollback", () => {
      const { manager, store, routes } = setup();
      const action = held(manager, routes);
      const page = ['pages', 'p'];
      const child = ['pages', 'p', 'c'];
      const scope = manager.beginScope('Add page', { label: 'Add page' }, [user]);
      store.write(user, () => store.create(page, { name: 'Local' }));
      store.transact(importing, () => {
        for (let index = 0; index < 1000; index += 1)
          store.create(['pages', 'import', `n${index}`], { x: index });
        store.create(child, { x: 1 });
      });
      // Only the write under the page the action created is indexed.
      const indexed = [...scope.foreign.byPrefix.values()].reduce((sum, list) => sum + list.length, 0);
      expect(indexed).toBe(1);
      expect(action.commit()).toBe(true);
      manager.rollbackScope(scope, store);
      expect(store.get(child, 'x')).toBe(1);
      expect(store.get(page, 'name')).toBe('Local');
      // It landed during the action: kept, and undone on its own.
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Import']);
      manager.undo(store);
      expect(store.get(['pages', 'import', 'n0'], 'x')).toBe(UNRESOLVED);
    });
  });

  describe('follow-up writes', () => {
    const followUp = { kind: 'follow-up' };
    const followed = () => {
      const kit = setup();
      kit.routes.set(followUp, (batch) => kit.manager.recordFollowUp(batch));
      return kit;
    };

    it('join the edit they complete, so one undo takes both back', () => {
      const { manager, store, now } = followed();
      const other = ['nodes', 'b'];
      store.write(user, () => {
        store.create(node, { parent: 'page', x: 1 });
        store.create(other);
      });
      manager.stopCapturing();
      now.value += 10;
      store.write(user, () => store.set(node, 'parent', 'frame'));
      store.write(followUp, () => {
        store.set(node, 'parent', 'page');
        store.set(node, 'x', 5);
      });
      expect(manager.undoDepth).toBe(2);
      manager.undo(store);
      expect(store.get(node, 'parent')).toBe('page');
      expect(store.get(node, 'x')).toBe(1);
      // The edit before it stays.
      expect(store.get(other, 'x')).toBe(ABSENT);
      manager.redo(store);
      expect(store.get(node, 'parent')).toBe('page');
      expect(store.get(node, 'x')).toBe(5);
    });

    it('stay outside history when no edit made what they replace', () => {
      const { manager, store, now, retentions } = followed();
      store.write(user, () => store.create(node, { parent: 'page' }));
      manager.stopCapturing();
      now.value += 10;
      store.write(remote, () => store.set(node, 'parent', 'frame'));
      store.write(followUp, () => store.set(node, 'parent', 'page'));
      expect(manager.undoEntries()[0]!.steps).toHaveLength(1);
      expect(retentions.at(-1)!.released).toBe(1);
    });
  });
});
