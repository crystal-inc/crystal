/**
 * The history manager over an in-memory property store — no Yjs anywhere.
 * The store is the shape the compact model takes: entities with flat
 * property maps, tombstoned rather than destroyed, so an incarnation is the
 * entity plus its generation.
 */
import { describe, expect, it } from 'vitest';
import { ABSENT, UNRESOLVED, type HistoryBatch } from '@repo/engine/history';
import type { HistoryManager } from '../../src/history/HistoryManager';
import { remote, setup } from './_memoryHistoryStore';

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

  it('keeps an action one entry, and rolls back what it wrote after, when history clears while it runs', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { x: 1, y: 1, z: 1 }));
    manager.stopCapturing();
    now.value += 10;
    store.write(user, () => store.set(node, 'z', 2));
    manager.stopCapturing();
    const action = { kind: 'local', label: 'Duplicate page' };
    const committed = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 2));
    manager.clear();
    now.value += 2_000;
    store.write(user, () => store.set(node, 'y', 2));
    now.value += 2_000;
    store.write(user, () => store.set(node, 'z', 3));
    manager.commitScope(committed);
    expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
      'Duplicate page',
    ]);

    manager.clear();
    const failing = manager.beginScope('Duplicate page', action, [user]);
    store.write(user, () => store.set(node, 'x', 4));
    manager.clear();
    store.write(user, () => store.set(node, 'y', 4));
    store.write(user, () => store.set(node, 'z', 4));
    manager.rollbackScope(failing, store);
    // What it wrote after the clear goes; history no longer holds the rest.
    expect([store.get(node, 'y'), store.get(node, 'z')]).toEqual([2, 3]);
    expect(manager.undoDepth).toBe(0);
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

  it('undoes a writer over a rolled-back write back to the value that write reached under', () => {
    const { manager, store, now } = setup();
    store.write(remote, () => store.create(node, { x: 0, z: 0 }));
    const scope = manager.beginScope('Edit', { label: 'Edit' }, [user]);
    store.write(user, () => store.set(node, 'x', 1));
    manager.stopCapturing();
    now.value += 1_000;
    store.write({ label: 'First' }, () => store.set(node, 'z', 2));
    now.value += 1_000;
    // The action writes over First's value, from its older entry.
    store.write(user, () => store.set(node, 'z', 3));
    manager.stopCapturing();
    now.value += 1_000;
    store.write({ label: 'Second' }, () => store.set(node, 'z', 4));
    manager.rollbackScope(scope, store);
    expect(store.get(node, 'z')).toBe(4);

    expect(manager.undo(store)?.label).toBe('Second');
    expect(store.get(node, 'z')).toBe(2);
    expect(manager.undo(store)?.label).toBe('First');
    expect(store.get(node, 'z')).toBe(0);
  });

  it('keeps a write timeline only for properties two entries wrote, until they leave history', () => {
    const { manager, store, now } = setup();
    const typing = { kind: 'prosemirror' };
    store.write(user, () => store.create(node, { k: 1, x: 1 }));
    manager.stopCapturing();
    const scope = manager.beginScope('Edit', { label: 'Edit' }, [user]);
    store.write(user, () => store.set(node, 'k', 2));
    store.write(user, () => store.set(node, 'x', 2));
    now.value += 100;
    // x: the action's write alone, which its own step describes.
    expect(manager.timelineCount).toBe(0);
    store.write(typing, () => store.set(node, 'k', 3));
    expect(manager.timelineCount).toBe(1);
    manager.commitScope(scope);
    expect(manager.timelineCount).toBe(1);
    manager.undo(store);
    manager.undo(store);
    manager.redo(store);
    expect(manager.timelineCount).toBe(1);
    // A new write drops the redo branch, and with it the typing's write.
    store.write(user, () => store.set(node, 'z', 1));
    expect(manager.timelineCount).toBe(1);
    manager.clear();
    expect(manager.timelineCount).toBe(0);
  });

  it('releases a timeline once every entry that wrote it is trimmed', () => {
    const { manager, store, now } = setup({ value: 1000 }, 2);
    store.write(remote, () => store.create(node, { k: 0 }));
    const scope = manager.beginScope('Edit', { label: 'Edit' }, [user]);
    store.write(user, () => store.set(node, 'k', 1));
    now.value += 100;
    store.write({ label: 'Typing' }, () => store.set(node, 'k', 2));
    manager.commitScope(scope);
    expect(manager.timelineCount).toBe(1);
    for (const value of [3, 4]) {
      manager.stopCapturing();
      store.write({ label: `Later ${value}` }, () => store.set(node, 'y', value));
    }
    expect(manager.undoDepth).toBe(2);
    expect(manager.timelineCount).toBe(0);
    // Trimmed writes stand: undoing what is left never reaches under them.
    manager.undo(store);
    manager.undo(store);
    expect(store.get(node, 'k')).toBe(2);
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

    describe('an agent turn still running', () => {
      const turn = (manager: HistoryManager, routes: Map<object, (batch: HistoryBatch) => void>) => {
        const action = manager.holdAction(agent);
        routes.set(agent, (batch) => action.record(batch));
        return action;
      };

      it('keeps the turn out of reach: undo and redo act only on the user’s edits', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        const action = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        manager.stopCapturing();
        store.write({ label: 'Edit' }, () => store.set(node, 'y', 1));
        store.write(agent, () => store.set(node, 'x', 2));

        expect(manager.undo(store)?.label).toBe('Edit');
        expect(manager.undo(store)).toBeNull();
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 0]);
        expect(manager.redo(store)?.label).toBe('Edit');
        expect(manager.redo(store)).toBeNull();
        expect(store.get(node, 'x')).toBe(2);

        action.commit();
        expect(manager.undo(store)?.label).toBe('Agent');
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 1]);
      });

      it('consumes the undo of an edit the turn wrote over, without reaching an older edit', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        store.write({ label: 'Older' }, () => store.set(node, 'y', 1));
        turn(manager, routes);
        manager.stopCapturing();
        let reverted = 0;
        const edit = { label: 'Edit' };
        store.write(edit, () => store.set(node, 'x', 1));
        manager.recordLocalEffect({ apply: () => {}, revert: () => (reverted += 1) }, edit);
        store.write(agent, () => store.set(node, 'x', 2));

        const popped: (string | undefined)[] = [];
        manager.on('popped', (event) => popped.push(event.entry.label));
        expect(manager.undo(store)?.label).toBe('Edit');
        expect(popped).toEqual(['Edit']);
        expect(reverted).toBe(1);
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 1]);
        expect(manager.undo(store)?.label).toBe('Older');
        expect(store.get(node, 'y')).toBe(0);
      });

      it('consumes it without local effects too, and the landed turn undoes past the undone edit', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        store.write({ label: 'Older' }, () => store.set(node, 'y', 1));
        const action = turn(manager, routes);
        manager.stopCapturing();
        store.write({ label: 'Edit' }, () => store.set(node, 'x', 1));
        store.write(agent, () => store.set(node, 'x', 2));

        expect(manager.undo(store)?.label).toBe('Edit');
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 1]);

        action.commit();
        expect(manager.undo(store)?.label).toBe('Agent');
        expect(store.get(node, 'x')).toBe(0);
        expect(manager.undo(store)?.label).toBe('Older');
        expect(store.get(node, 'y')).toBe(0);
        manager.redo(store);
        manager.redo(store);
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 1]);
      });

      it('keeps the edits made before the turn began in its timeline', () => {
        const { manager, store, routes, now } = setup();
        store.write(remote, () => store.create(node, { x: 0 }));
        const edit = (label: string, value: number) => {
          manager.stopCapturing();
          now.value += 1_000;
          store.write({ label }, () => store.set(node, 'x', value));
        };
        edit('Edit 1', 1);
        edit('Edit 2', 2);
        edit('Edit 3', 3);
        manager.undo(store);
        expect(store.get(node, 'x')).toBe(2);
        // The turn begins only now, over both edits and the undone one.
        const action = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 4));
        expect(manager.redo(store)?.label).toBe('Edit 3');
        expect(manager.undo(store)?.label).toBe('Edit 3');
        expect(manager.undo(store)?.label).toBe('Edit 2');
        expect(store.get(node, 'x')).toBe(4);
        action.commit();
        manager.undo(store);
        expect(store.get(node, 'x')).toBe(1);
        manager.redo(store);
        expect(store.get(node, 'x')).toBe(4);
      });

      it('consumes the undo of an edit whose node the turn removed', () => {
        const { manager, store, routes } = setup();
        store.write({ label: 'Older' }, () => store.create(['nodes', 'b']));
        manager.stopCapturing();
        store.write({ label: 'Create' }, () => store.create(node, { x: 0 }));
        const action = turn(manager, routes);
        store.write(agent, () => store.remove(node));

        expect(manager.undo(store)?.label).toBe('Create');
        expect(store.currentInstance(['nodes', 'b'])).not.toBeNull();
        action.commit();
        expect(manager.undo(store)?.label).toBe('Agent');
      });

      it('lands a turn written over several holds as one step, an edit between included', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0, z: 0 }));
        const first = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        first.commit({ keepRedo: true });
        manager.stopCapturing();
        store.write({ label: 'Edit' }, () => store.set(node, 'y', 1));
        // The turn's tail arrives after it landed and after the edit.
        const tail = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 2));
        store.write(agent, () => store.set(node, 'z', 2));
        tail.commit({ continues: first, keepRedo: true });
        expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Agent', 'Edit']);
        manager.undo(store);
        manager.undo(store);
        expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([0, 0, 0]);
        manager.redo(store);
        manager.redo(store);
        expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([2, 1, 2]);

        // Once undone, a later write of the turn is a step of its own.
        manager.undo(store);
        manager.undo(store);
        const late = turn(manager, routes);
        store.write(agent, () => store.set(node, 'z', 3));
        late.commit({ continues: tail, keepRedo: true });
        expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Agent']);
        expect(manager.redoEntries()).toHaveLength(2);
      });

      it('keeps the user’s redo across a turn landing, still exact', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        const action = turn(manager, routes);
        manager.stopCapturing();
        store.write({ label: 'Edit' }, () => store.set(node, 'x', 1));
        store.write({ label: 'Other' }, () => store.set(node, 'y', 1));
        manager.undo(store);
        manager.undo(store);
        store.write(agent, () => store.set(node, 'x', 2));
        action.commit({ keepRedo: true });
        expect(manager.redoEntries()).toHaveLength(1);
        // Redoing the edit the turn wrote over is its own step and keeps the turn's value.
        expect(manager.redo(store)?.label).toBe('Edit');
        expect(store.get(node, 'x')).toBe(2);
        expect(manager.undo(store)?.label).toBe('Edit');
        expect(manager.undo(store)?.label).toBe('Agent');
        expect(store.get(node, 'x')).toBe(0);
      });

      it('undoes an edit made after the turn landed that its tail overwrote as its own step', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        store.write({ label: 'Older' }, () => store.set(node, 'y', 1));
        const first = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        first.commit({ keepRedo: true });
        manager.stopCapturing();
        store.write({ label: 'Edit' }, () => store.set(node, 'x', 2));
        const tail = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 3));
        tail.commit({ continues: first, keepRedo: true });

        expect(manager.undo(store)?.label).toBe('Edit');
        expect(store.get(node, 'x')).toBe(3);
        expect(manager.undo(store)?.label).toBe('Agent');
        expect(store.get(node, 'x')).toBe(0);
        expect(store.get(node, 'y')).toBe(1);
      });

      it('forgets a turn taken back outside history without undoing an older edit', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        store.write({ label: 'Older' }, () => store.set(node, 'y', 1));
        const action = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        action.commit({ keepRedo: true });
        // The server's undo of the turn arrives as another writer's.
        store.write(remote, () => store.set(node, 'x', 0));
        expect(manager.forgetHeld(action)).toBe(true);
        expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Older']);
        expect(manager.forgetHeld(action)).toBe(false);
      });

      describe('after the server took the turn back (Undo turn)', () => {
        // User x=1, agent x=2, user x=3, agent x=4; the turn lands on top.
        const landedTurn = () => {
          const world = setup();
          const { manager, store, routes, now } = world;
          store.write(remote, () => store.create(node, { x: 0, y: 0 }));
          const edit = (label: string, value: number) => {
            manager.stopCapturing();
            now.value += 1_000;
            store.write({ label }, () => store.set(node, 'x', value));
          };
          edit('Edit 1', 1);
          const action = turn(manager, routes);
          store.write(agent, () => store.set(node, 'x', 2));
          edit('Edit 3', 3);
          store.write(agent, () => store.set(node, 'x', 4));
          action.commit({ keepRedo: true });
          return { ...world, action, edit };
        };
        const undoAll = ({ manager, store }: ReturnType<typeof setup>) => {
          const steps: [string | undefined, unknown][] = [];
          for (let entry; (entry = manager.undo(store)); )
            steps.push([entry.label, store.get(node, 'x')]);
          return steps;
        };

        it.each([
          ['the takeback arrives first', 'takeback-first'],
          ['the turn is forgotten first', 'forget-first'],
        ] as const)('Cmd+Z undoes the user’s own edit when %s', (_, order) => {
          const world = landedTurn();
          const { manager, store, action } = world;
          // The server's compensation restores what the user's x=3 left.
          const takeBack = () => store.write(remote, () => store.set(node, 'x', 3));
          if (order === 'takeback-first') takeBack();
          expect(manager.forgetHeld(action)).toBe(true);
          if (order === 'forget-first') takeBack();
          expect(undoAll(world)).toEqual([
            ['Edit 3', 1],
            ['Edit 1', 0],
          ]);
        });

        it('Cmd+Z made before the takeback arrives still undoes the user’s edit', () => {
          const world = landedTurn();
          const { manager, store, action } = world;
          manager.forgetHeld(action);
          expect(store.get(node, 'x')).toBe(4);
          expect(manager.undo(store)?.label).toBe('Edit 3');
          expect(store.get(node, 'x')).toBe(1);
        });

        it('never undoes a later overlapping edit back to the turn’s value', () => {
          const world = landedTurn();
          const { manager, action, edit } = world;
          edit('Edit 5', 5);
          // The server skips x: the user's later edit wins over the turn.
          manager.forgetHeld(action);
          expect(undoAll(world)).toEqual([
            ['Edit 5', 3],
            ['Edit 3', 1],
            ['Edit 1', 0],
          ]);
        });

        it('never undoes a later edit of a property only the turn wrote back to its value', () => {
          const { manager, store, routes, now } = setup();
          store.write(remote, () => store.create(node, { x: 0, y: 0 }));
          const action = turn(manager, routes);
          store.write(agent, () => store.set(node, 'y', 4));
          action.commit({ keepRedo: true });
          manager.stopCapturing();
          now.value += 1_000;
          store.write({ label: 'Edit' }, () => store.set(node, 'y', 5));
          manager.forgetHeld(action);
          expect(manager.undo(store)?.label).toBe('Edit');
          expect(store.get(node, 'y')).toBe(0);
        });
      });

      it('keeps the user’s redo when an atomic action open while a turn landed rolls back', () => {
        const { manager, store, routes, now } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0, z: 0 }));
        store.write({ label: 'Edit' }, () => store.set(node, 'x', 1));
        manager.undo(store);
        const scope = manager.beginScope('Action', { label: 'Action' }, [user]);
        store.write(user, () => store.set(node, 'y', 1));
        const action = turn(manager, routes);
        store.write(agent, () => store.set(node, 'z', 1));
        action.commit({ keepRedo: true });
        now.value += 1_000;
        manager.rollbackScope(scope, store);
        expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Agent']);
        expect(manager.redo(store)?.label).toBe('Edit');
        expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([1, 0, 1]);
      });

      it('forgets a turn during an open atomic action that then rolls back', () => {
        const { manager, store, routes, now } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0, z: 0 }));
        const landed = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        landed.commit({ keepRedo: true });
        const undone = turn(manager, routes);
        store.write(agent, () => store.set(node, 'z', 1));
        undone.commit({ keepRedo: true });
        manager.undo(store);
        now.value += 1_000;
        const scope = manager.beginScope('Action', { label: 'Action' }, [user]);
        store.write(user, () => store.set(node, 'y', 1));
        expect(manager.forgetHeld(landed)).toBe(true);
        expect(manager.forgetHeld(undone)).toBe(true);
        manager.rollbackScope(scope, store);
        expect(store.get(node, 'y')).toBe(0);
        expect(manager.undoEntries()).toEqual([]);
        expect(manager.redoDepth).toBe(0);
      });

      it('bounds the redo stack that landings keep, releasing what trimmed entries retain', () => {
        const { manager, store, routes, retentions } = setup({ value: 1000 }, 3);
        store.write(remote, () => store.create(node, { x: 0 }));
        for (let value = 1; value <= 6; value += 1) {
          const action = turn(manager, routes);
          store.write(agent, () => store.set(node, 'x', value));
          action.commit({ keepRedo: true });
          manager.undo(store);
        }
        expect(manager.redoDepth).toBe(3);
        expect(manager.retainedCount).toBe(
          retentions.filter((retention) => retention.released === 0).length,
        );
        expect(retentions.every((retention) => retention.released <= 1)).toBe(true);
        expect(manager.redo(store)).not.toBeNull();
      });

      it('trims the redo stack without touching a joined step still on the undo stack', () => {
        const { manager, store, routes } = setup({ value: 1000 }, 3);
        store.write(remote, () => store.create(node, { x: 0, y: 0, z: 0 }));
        const first = turn(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        first.commit({ keepRedo: true });
        const tail = turn(manager, routes);
        store.write(agent, () => store.set(node, 'z', 1));
        tail.commit({ continues: first, keepRedo: true });
        const other = { kind: 'agent', label: 'Other' };
        for (let value = 1; value <= 5; value += 1) {
          const action = manager.holdAction(other);
          routes.set(other, (batch) => action.record(batch));
          store.write(other, () => store.set(node, 'y', value));
          action.commit({ keepRedo: true });
          manager.undo(store);
        }
        expect(manager.redoDepth).toBe(3);
        expect(manager.undo(store)?.label).toBe('Agent');
        expect([store.get(node, 'x'), store.get(node, 'z')]).toEqual([0, 0]);
        expect(manager.redo(store)?.label).toBe('Agent');
        expect([store.get(node, 'x'), store.get(node, 'z')]).toEqual([1, 1]);
      });

      it('keeps no per-property state for edits that left history while a turn runs', () => {
        const { manager, store, routes, now } = setup({ value: 1000 }, 3);
        const keys = Array.from({ length: 50 }, (_, index) => `k${index}`);
        store.write(remote, () =>
          store.create(node, Object.fromEntries(keys.map((key) => [key, 0]))),
        );
        turn(manager, routes);
        for (const key of keys) {
          manager.stopCapturing();
          now.value += 1_000;
          store.write({ label: key }, () => store.set(node, key, 1));
        }
        const firstWriters = (manager as unknown as { firstWriters: Map<string, unknown> })
          .firstWriters;
        expect(firstWriters.size).toBe(3);
      });
    });

    describe('exact write timeline', () => {
      const x = (store: ReturnType<typeof setup>['store']) => store.get(node, 'x');
      const edit = (
        { manager, store }: ReturnType<typeof setup>,
        label: string,
        value: number,
      ) => {
        manager.stopCapturing();
        store.write({ label }, () => store.set(node, 'x', value));
      };

      it('undoes an agent turn the user edited between its parts by removing only its writes', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = manager.holdAction(agent);
        routes.set(agent, (batch) => action.record(batch));
        edit(world, 'Edit 1', 1);
        store.write(agent, () => store.set(node, 'x', 2));
        edit(world, 'Edit 2', 3);
        store.write(agent, () => store.set(node, 'x', 4));
        action.commit();

        const steps: [string | undefined, unknown][] = [];
        for (let entry; (entry = manager.undo(store)); ) steps.push([entry.label, x(store)]);
        expect(steps).toEqual([
          ['Agent', 3],
          ['Edit 2', 1],
          ['Edit 1', 0],
        ]);
        steps.length = 0;
        for (let entry; (entry = manager.redo(store)); ) steps.push([entry.label, x(store)]);
        expect(steps).toEqual([
          ['Edit 1', 1],
          ['Edit 2', 3],
          ['Agent', 4],
        ]);
      });

      it('undoes a sliced turn kept at its first write together with an edit it wrote over later', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = sliced(manager, routes);
        edit(world, 'Edit 1', 1);
        store.write(agent, () => store.set(node, 'x', 2));
        edit(world, 'Edit 2', 3);
        store.write(agent, () => store.set(node, 'x', 4));
        action.commit();
        expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
          'Edit 1',
          'Agent',
          'Edit 2',
        ]);

        // Removing Edit 2's write leaves the agent's later 4: Edit 2 is
        // dropped and the same Cmd+Z undoes the agent's turn.
        expect(manager.undo(store)?.label).toBe('Agent');
        expect(x(store)).toBe(1);
        expect(manager.undo(store)?.label).toBe('Edit 1');
        expect(x(store)).toBe(0);
        manager.redo(store);
        expect(x(store)).toBe(1);
        manager.redo(store);
        expect(x(store)).toBe(4);
      });

      it('undoes a slice back to the newest surviving write, not the first one of the entry below', () => {
        const world = setup();
        const { manager, store, routes, now } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = sliced(manager, routes);
        const scope = manager.beginScope('Action', { label: 'Action' }, [user]);
        store.write(user, () => store.set(node, 'x', 1));
        store.write(agent, () => store.set(node, 'x', 2));
        now.value += 1_000;
        edit(world, 'Edit 1', 3);
        now.value += 1_000;
        store.write(user, () => store.set(node, 'x', 4));
        now.value += 1_000;
        edit(world, 'Edit 2', 5);
        store.write(agent, () => store.set(node, 'x', 6));
        manager.commitScope(scope);
        action.commit();

        // Both edits are older than the slice's 6: dropped with it.
        expect(manager.undo(store)?.label).toBe('Agent');
        expect(x(store)).toBe(4);
        expect(manager.undo(store)?.label).toBe('Action');
        expect(x(store)).toBe(0);
        manager.redo(store);
        expect(x(store)).toBe(4);
        manager.redo(store);
        expect(x(store)).toBe(6);
      });

      it('redoes a write that a later write hid when it was undone, once that later write is gone', () => {
        const world = setup();
        const { manager, store, routes, now } = world;
        store.write(remote, () => store.create(node, { x: 0, z: 0 }));
        const action = sliced(manager, routes);
        const scope = manager.beginScope('Action', { label: 'Action' }, [user]);
        store.write(user, () => store.set(node, 'x', 1));
        store.write(agent, () => store.set(node, 'x', 2));
        now.value += 1_000;
        edit(world, 'Edit 1', 1);
        now.value += 1_000;
        store.write(user, () => store.set(node, 'x', 3));
        now.value += 1_000;
        manager.stopCapturing();
        store.write({ label: 'Edit 2' }, () => {
          store.set(node, 'z', 1);
          store.set(node, 'x', 1);
        });
        store.write(agent, () => store.set(node, 'x', 3));
        manager.commitScope(scope);
        action.commit();

        // The agent's later 3 hides Edit 2's x: only its z is undone.
        expect(manager.undo(store)?.label).toBe('Edit 2');
        expect([x(store), store.get(node, 'z')]).toEqual([3, 0]);
        // Edit 1 and then the agent change nothing (the action wrote 3 too):
        // both are dropped, and the action is undone.
        expect(manager.undo(store)?.label).toBe('Action');
        expect(x(store)).toBe(0);
        manager.redo(store);
        expect(x(store)).toBe(3);
        // Nothing newer hides Edit 2's write any more.
        expect(manager.redo(store)?.label).toBe('Edit 2');
        expect([x(store), store.get(node, 'z')]).toEqual([1, 1]);
      });

      it('undoes and redoes an edit made before the timeline began, under it', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        edit(world, 'Before', 1);
        const action = sliced(manager, routes);
        store.write(agent, () => store.set(node, 'x', 2));
        edit(world, 'Edit', 3);
        action.commit();

        const values: unknown[] = [];
        while (manager.undo(store)) values.push(x(store));
        while (manager.redo(store)) values.push(x(store));
        expect(values).toEqual([2, 1, 0, 1, 2, 3]);
      });

      it('does not let an action storing the value another writer left hide that writer', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = sliced(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        edit(world, 'Typing', 2);
        store.write(agent, () => store.set(node, 'x', 2));
        action.commit();

        expect(manager.undo(store)?.label).toBe('Typing');
        expect(x(store)).toBe(1);
        expect(manager.undo(store)?.label).toBe('Agent');
        expect(x(store)).toBe(0);
        manager.redo(store);
        manager.redo(store);
        expect(x(store)).toBe(2);
      });

      it('undoes a held action history stopped following without keeping its timeline', () => {
        const world = setup();
        const { manager, store, routes, now } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = sliced(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        manager.clear();
        const scope = manager.beginScope('Action', { label: 'Action' }, [user]);
        store.write(user, () => store.set(node, 'x', 2));
        now.value += 1_000;
        store.write({ label: 'Typing' }, () => store.set(node, 'x', 1));
        manager.commitScope(scope);
        action.commit();
        expect(manager.timelineCount).toBe(1);

        expect(manager.undo(store)?.label).toBe('Typing');
        expect(manager.undo(store)?.label).toBe('Action');
        expect(manager.undo(store)?.label).toBe('Agent');
        expect(x(store)).toBe(0);
        manager.redo(store);
        expect(x(store)).toBe(1);
        // A new edit drops what is left to redo: nothing keeps the timeline.
        edit(world, 'Later', 5);
        expect(manager.timelineCount).toBe(0);
      });

      it('starts no timeline for later edits once the held action settles', () => {
        for (const end of ['commit', 'discard'] as const) {
          const world = setup();
          const { manager, store, routes } = world;
          store.write(remote, () => store.create(node, { x: 0, y: 0 }));
          const action = sliced(manager, routes);
          store.write(agent, () => store.set(node, 'y', 1));
          action[end]();
          edit(world, 'Edit 1', 1);
          edit(world, 'Edit 2', 2);
          expect(manager.timelineCount, end).toBe(0);
        }
      });

      it('stops following a held action when history is cleared or destroyed', () => {
        for (const end of ['clear', 'destroy'] as const) {
          const world = setup();
          const { manager, store, routes } = world;
          store.write(remote, () => store.create(node, { x: 0 }));
          const action = sliced(manager, routes);
          store.write(agent, () => store.set(node, 'x', 1));
          edit(world, 'Edit 1', 2);
          expect(manager.timelineCount, end).toBe(1);
          manager[end]();
          expect(manager.timelineCount, end).toBe(0);
          // Its later parts and other writers start nothing.
          store.write(agent, () => store.set(node, 'x', 3));
          edit(world, 'Edit 2', 4);
          edit(world, 'Edit 3', 5);
          expect(manager.timelineCount, end).toBe(0);
          expect(action.commit(), end).toBe(true);
          expect(manager.timelineCount, end).toBe(0);
          if (end === 'clear') {
            // Its step alone (from before its first part) undoes it.
            expect(manager.undo(store)?.label).toBe('Edit 3');
            expect(manager.undo(store)?.label).toBe('Edit 2');
            expect(manager.undo(store)?.label).toBe('Agent');
            expect(x(store)).toBe(0);
          }
        }
      });

      it('does not let a write storing the value already there hide an edit', () => {
        for (const writer of ['agent', 'peer'] as const) {
          const world = setup();
          const { manager, store, routes } = world;
          store.write(remote, () => store.create(node, { x: 0, fill: 'red' }));
          const action = sliced(manager, routes);
          edit(world, 'Older', 1);
          manager.stopCapturing();
          store.write({ label: 'Fill' }, () => store.set(node, 'fill', 'blue'));
          // The Yjs recorder reports a set to an equal value as a change.
          store.write(writer === 'agent' ? agent : remote, () =>
            store.set(node, 'fill', 'blue'),
          );
          expect(manager.undo(store)?.label, writer).toBe('Fill');
          expect([store.get(node, 'fill'), x(store)], writer).toEqual(['red', 1]);
          action.commit();
        }
      });

      it('lets a peer write on top win, and keeps it when the entries under it are undone', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = sliced(manager, routes);
        store.write(agent, () => store.set(node, 'x', 1));
        edit(world, 'Edit', 2);
        store.write(remote, () => store.set(node, 'x', 9));
        store.write(agent, () => store.set(node, 'x', 3));
        action.commit();

        expect(manager.undo(store)?.label).toBe('Agent');
        expect(x(store)).toBe(9);
        // The peer's write is newer than the edit's: nothing left to undo.
        expect(manager.undo(store)).toBeNull();
        expect(x(store)).toBe(9);
      });
    });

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

    const edited = (manager: HistoryManager, origin: object, log: string[], name: string) =>
      manager.recordLocalEffect(
        { apply: () => log.push(`${name}+`), revert: () => log.push(`${name}-`) },
        origin,
      );

    it('keeps the effects of an absorbed edit as their own step when an older entry is in between', () => {
      const { manager, store, routes } = setup();
      const origin = { label: 'Edit' };
      const log: string[] = [];
      const popped: unknown[] = [];
      manager.on('popped', (event) => popped.push(event.entry.label));
      store.write(remote, () => store.create(node, { x: 0, y: 0, z: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write({ label: 'Other' }, () => store.set(node, 'z', 5));
      manager.stopCapturing();
      store.write(origin, () => store.set(node, 'y', 2));
      edited(manager, origin, log, 'edit');
      store.write(agent, () => store.set(node, 'y', 3));
      action.commit();
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Agent', 'Other', 'Edit']);

      // The edit changes nothing any more: Cmd+Z restores its own local
      // state, and the unrelated edit below keeps its own step.
      expect(manager.undo(store)?.label).toBe('Edit');
      expect([store.get(node, 'x'), store.get(node, 'y'), store.get(node, 'z')]).toEqual([1, 3, 5]);
      expect(log).toEqual(['edit-']);
      expect(manager.undo(store)?.label).toBe('Other');
      expect(store.get(node, 'z')).toBe(0);
      expect(log).toEqual(['edit-']);
      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
      expect(log).toEqual(['edit-']);
      expect(popped).toEqual(['Edit', 'Other', 'Agent']);
      // Each comes back on its own step.
      expect(manager.redo(store)?.label).toBe('Agent');
      expect(manager.redo(store)?.label).toBe('Other');
      expect(manager.redo(store)?.label).toBe('Edit');
      expect(log).toEqual(['edit-', 'edit+']);
    });

    it('keeps the effects of an absorbed edit when the write that absorbed it changes nothing either', () => {
      const { manager, store, routes } = setup();
      const origin = { label: 'Edit' };
      const log: string[] = [];
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write(origin, () => store.set(node, 'y', 2));
      edited(manager, origin, log, 'edit');
      store.write(agent, () => store.set(node, 'y', 3));
      action.commit();
      // A peer overwrites everything the agent left.
      store.write(remote, () => {
        store.set(node, 'x', 8);
        store.set(node, 'y', 9);
      });

      expect(manager.undo(store)?.label).toBe('Edit');
      expect(log).toEqual(['edit-']);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([8, 9]);
      expect(manager.undo(store)).toBeNull();
      expect(manager.redo(store)?.label).toBe('Edit');
      expect(log).toEqual(['edit-', 'edit+']);
    });

    it('keeps an absorbed edit on the stack when the undo it rides with fails', () => {
      const { manager, store, routes } = setup();
      const origin = { label: 'Edit' };
      const log: string[] = [];
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write(origin, () => store.set(node, 'y', 2));
      edited(manager, origin, log, 'edit');
      store.write(agent, () => store.set(node, 'y', 3));
      action.commit();
      const failing = Object.create(store) as typeof store;
      failing.writeProperty = () => {
        throw new Error('store failed');
      };

      expect(() => manager.undo(failing)).toThrow('store failed');
      expect(log).toEqual([]);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Edit']);
      expect(manager.undo(store)?.label).toBe('Edit');
      expect(log).toEqual(['edit-']);
    });

    it('carries the effects of an edit a later slice replaced into the next undo step', () => {
      const { manager, store, routes } = setup();
      const origin = { label: 'Edit' };
      const log: string[] = [];
      let applied = true;
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 1));
      store.write(origin, () => store.set(node, 'y', 2));
      manager.recordLocalEffect(
        {
          apply: () => ((applied = true), log.push('edit+')),
          revert: () => ((applied = false), log.push('edit-')),
        },
        origin,
      );
      store.write(agent, () => store.set(node, 'y', 3));
      store.write(agent, () => store.set(node, 'y', 2));
      action.commit();

      // The edit changes nothing any more, so Cmd+Z is no step of its own:
      // it undoes the agent and reverts the edit's effects with it.
      expect(manager.undo(store)?.label).toBe('Agent');
      expect(applied).toBe(false);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
      expect(manager.undoDepth).toBe(0);
      expect(manager.redo(store)?.label).toBe('Agent');
      expect(applied).toBe(true);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([1, 2]);
      expect(manager.redoDepth).toBe(0);
      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
      expect(log).toEqual(['edit-', 'edit+', 'edit-']);
    });

    it('reaches an action under a slice still held when the action overwrites it', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, z: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 1));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'z', 2));
      store.write({ label: 'Typing' }, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'z', 4));
      manager.commitScope(edit);
      action.commit();
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual(['Properties', 'Agent', 'Typing']);

      expect(manager.undo(store)?.label).toBe('Typing');
      expect([store.get(node, 'x'), store.get(node, 'z')]).toEqual([1, 4]);
      // The agent's z was overwritten, so the action's undo reaches past it.
      expect(manager.undo(store)?.label).toBe('Properties');
      expect([store.get(node, 'x'), store.get(node, 'z')]).toEqual([0, 0]);
      expect(manager.undo(store)).toBeNull();
    });

    it('reaches under the writer that came last in time, not the newest on the stack', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'y', 1));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 2));
      store.write({ label: 'Typing' }, () => store.set(node, 'x', 3));
      store.write(agent, () => store.set(node, 'x', 4));
      store.write(user, () => store.set(node, 'x', 5));
      manager.commitScope(edit);
      action.commit();

      // Typing and the agent were both overwritten by the action's x.
      expect(manager.undo(store)?.label).toBe('Properties');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it('undoes a slice back to the value an action below it wrote in between', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, z: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 1));
      const action = sliced(manager, routes);
      store.write(agent, () => store.set(node, 'x', 2));
      store.write({ label: 'Typing' }, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'x', 4));
      store.write(agent, () => store.set(node, 'x', 5));
      store.write(user, () => store.set(node, 'z', 6));
      manager.commitScope(edit);
      action.commit();

      expect(manager.undo(store)?.label).toBe('Agent');
      expect([store.get(node, 'x'), store.get(node, 'z')]).toEqual([4, 6]);
      expect(manager.undo(store)?.label).toBe('Properties');
      expect([store.get(node, 'x'), store.get(node, 'z')]).toEqual([0, 0]);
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
