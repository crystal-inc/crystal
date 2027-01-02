/**
 * The history manager over an in-memory property store: no Yjs anywhere.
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

  it('consumes an edit a foreign write replaced as its own step, without reaching past it', () => {
    const { manager, store, now } = setup();
    const rect = ['nodes', 'rect'];
    const frame = ['nodes', 'frame'];
    store.write(remote, () => {
      store.create(rect, { x: 0 });
      store.create(frame, { fill: 'white' });
    });
    store.write({ label: 'Move' }, () => store.set(rect, 'x', 10));
    manager.stopCapturing();
    now.value += 10;
    store.write({ label: 'Fill' }, () => store.set(frame, 'fill', 'red'));
    // The agent (outside history) writes over the user's fill.
    store.write(remote, () => store.set(frame, 'fill', 'blue'));

    expect(manager.undo(store)?.label).toBe('Fill');
    expect([store.get(frame, 'fill'), store.get(rect, 'x')]).toEqual([
      'blue',
      10,
    ]);
    expect(manager.undo(store)?.label).toBe('Move');
    expect(store.get(rect, 'x')).toBe(0);
    expect(manager.redo(store)?.label).toBe('Move');
    expect(manager.redo(store)?.label).toBe('Fill');
    expect([store.get(frame, 'fill'), store.get(rect, 'x')]).toEqual([
      'blue',
      10,
    ]);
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
    expect([store.get(node, 'width'), store.get(node, 'height')]).toEqual([
      100, 80,
    ]);
    manager.redo(store);
    expect([store.get(node, 'width'), store.get(node, 'height')]).toEqual([
      240, 120,
    ]);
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
    store.write({ kind: 'local', label: 'Other edit' }, () =>
      store.set(node, 'z', 2),
    );
    manager.commitScope(scope);
    expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
      undefined,
      'Duplicate page',
      'Other edit',
    ]);
    manager.undo(store);
    manager.undo(store);
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 'z'),
    ]).toEqual([1, 1, ABSENT]);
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
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 't'),
    ]).toEqual([2, 2, 1]);
    manager.undo(store);
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 't'),
    ]).toEqual([1, 1, 1]);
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
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 't'),
    ]).toEqual([2, 2, 1]);
    manager.undo(store);
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 't'),
    ]).toEqual([1, 1, 1]);
    manager.redo(store);
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 't'),
    ]).toEqual([2, 2, 1]);
    manager.redo(store);
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 't'),
    ]).toEqual([2, 2, 3]);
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
    expect([
      store.get(node, 'x'),
      store.get(node, 'k'),
      store.get(node, 't'),
    ]).toEqual([1, 5, 2]);
    expect(popped).toEqual(['Duplicate page']);
    expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
      undefined,
      undefined,
    ]);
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
    expect([
      store.get(node, 'x'),
      store.get(node, 'k'),
      store.get(node, 't'),
    ]).toEqual([2, 3, 1]);
    manager.undo(store);
    expect([
      store.get(node, 'x'),
      store.get(node, 'k'),
      store.get(node, 't'),
    ]).toEqual([1, 1, 1]);
    manager.redo(store);
    manager.redo(store);
    expect([
      store.get(node, 'x'),
      store.get(node, 'k'),
      store.get(node, 't'),
    ]).toEqual([2, 3, 5]);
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

  it('leaves a value another writer changed, consuming that entry as its own step', () => {
    const { manager, store, now } = setup();
    store.write(user, () => store.create(node, { x: 1, y: 1 }));
    manager.stopCapturing();
    now.value += 10;
    store.write(user, () => store.set(node, 'x', 2));
    manager.stopCapturing();
    // Another writer (not tracked) overwrites our x.
    store.transact(remote, () => store.set(node, 'x', 9));

    // The x entry changes nothing, but it is the step undone: not the creation.
    manager.undo(store);
    expect(store.get(node, 'x')).toBe(9);
    expect(manager.undoDepth).toBe(1);
    manager.undo(store);
    expect(store.get(node, 'x')).toBe(UNRESOLVED);
  });

  it('undoes coalesced edits to the value an untracked writer changed in between', () => {
    const { manager, store } = setup();
    store.write(remote, () => store.create(node, { name: 'Original', x: 0 }));
    store.write(user, () => {
      store.set(node, 'name', 'Mine1');
      store.set(node, 'x', 1);
    });
    store.write(remote, () => store.set(node, 'name', 'Agent'));
    store.write(user, () => store.set(node, 'name', 'Mine2'));
    expect(manager.undoDepth).toBe(1);
    manager.undo(store);
    expect([store.get(node, 'name'), store.get(node, 'x')]).toEqual([
      'Agent',
      0,
    ]);
    manager.redo(store);
    expect([store.get(node, 'name'), store.get(node, 'x')]).toEqual([
      'Mine2',
      1,
    ]);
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
    manager.recordLocalEffect(
      { apply: () => (editing = 'a'), revert: () => (editing = null) },
      user,
    );
    let amended = 0;
    manager.commitScope(scope);
    expect(
      manager.amend(origin, {
        apply: () => (amended += 1),
        revert: () => (amended -= 1),
      }),
    ).toBe(true);

    manager.undo(store);
    expect(editing).toBeNull();
    expect(amended).toBe(-1);
    manager.redo(store);
    expect(editing).toBe('a');
    expect(amended).toBe(0);
  });

  it('passes over an entry of effects a later change has overtaken', () => {
    const { manager, store } = setup();
    let editing: string | null = 'a';
    const enter = {
      apply: () => (editing = 'a'),
      revert: () => (editing = null),
      replays: (kind: 'undo' | 'redo') =>
        editing === (kind === 'undo' ? 'a' : null),
    };
    store.write(remote, () => store.create(node, { x: 0 }));
    store.write({ label: 'Edit' }, () => store.set(node, 'x', 1));
    manager.stopCapturing();
    manager.recordLocalEffect(enter, { label: 'Enter editing' });
    expect(manager.peekUndo()?.label).toBe('Enter editing');

    editing = null;

    expect(manager.peekUndo()?.label).toBe('Edit');
    expect(manager.nextPropertyWrites('undo', store)).toHaveLength(1);
    expect(manager.undo(store)?.label).toBe('Edit');
    expect(store.get(node, 'x')).toBe(0);
    expect(manager.undoDepth).toBe(0);
  });

  it('ends the newest step with an effect, which does not keep a dead step', () => {
    const { manager, store } = setup();
    let closed = 0;
    const close = { apply: () => (closed += 1), revert: () => (closed -= 1) };
    const other = [...node.slice(0, -1), 'other'];
    // No step to end: the change stays outside history.
    manager.endWithLocalEffect(close, null);
    expect(manager.undoDepth).toBe(0);

    store.write(remote, () => store.create(node, { x: 0 }));
    store.write({ label: 'Edit' }, () => store.set(node, 'x', 1));
    manager.endWithLocalEffect(close, null);
    // Added and removed again in one step: nothing to undo.
    store.write({ label: 'Nothing' }, () => store.create(other, {}));
    store.write({ label: 'Nothing' }, () => store.remove(other));
    manager.endWithLocalEffect(close, null);
    expect(manager.undoDepth).toBe(2);

    expect(manager.undo(store)?.label).toBe('Edit');
    expect(closed).toBe(-1);
    expect(manager.redo(store)?.label).toBe('Edit');
    expect(closed).toBe(0);
  });

  describe('an action that keeps redo', () => {
    const rect = ['nodes', 'rect'];
    /** Created, edited, the edit undone, then removed by an action that
     * tidies up after the undone step. */
    function tidied() {
      const context = setup();
      const { manager, store } = context;
      store.write({ label: 'Create' }, () => store.create(node, { x: 0 }));
      manager.stopCapturing();
      store.write({ label: 'Edit' }, () => store.set(node, 'x', 1));
      manager.stopCapturing();
      manager.undo(store);
      const tidy = (write: () => void = () => store.remove(node)) => {
        const origin = { label: 'Tidy' };
        const scope = manager.beginScope('Tidy', origin);
        manager.keepRedo();
        store.write(origin, write);
        return scope;
      };
      return { ...context, tidy };
    }

    it('is taken back by the redo it stands before', () => {
      const { manager, store, tidy } = tidied();
      manager.commitScope(tidy());
      expect(store.get(node, 'x')).toBe(UNRESOLVED);
      expect(manager.peekUndo()?.label).toBe('Tidy');
      expect(manager.peekRedo()?.label).toBe('Edit');
      // More than property writes: the node comes back first.
      expect(manager.nextPropertyWrites('redo', store)).toBeNull();

      expect(manager.redo(store)?.label).toBe('Edit');

      expect(store.get(node, 'x')).toBe(1);
      expect(manager.undoEntries().map(({ label }) => label)).toEqual([
        'Create',
        'Edit',
      ]);
      expect(manager.redoDepth).toBe(0);
    });

    it('is announced as undone before the redone step is added', () => {
      const { manager, store, tidy } = tidied();
      manager.commitScope(tidy());
      const announced: string[] = [];
      for (const event of ['added', 'popped'] as const)
        manager.on(event, ({ entry, type }) =>
          announced.push(`${event} ${type} ${entry.label}`),
        );

      manager.redo(store);

      expect(announced).toEqual([
        'popped undo Tidy',
        'added undo Edit',
        'popped redo Edit',
      ]);
    });

    it('leaves redo as it was when it is undone itself', () => {
      const { manager, store, tidy } = tidied();
      manager.commitScope(tidy());

      expect(manager.undo(store)?.label).toBe('Tidy');

      expect(store.get(node, 'x')).toBe(0);
      expect(manager.redoEntries().map(({ label }) => label)).toEqual(['Edit']);
      manager.redo(store);
      expect(store.get(node, 'x')).toBe(1);
    });

    it('is an ordinary step once a new edit dropped that redo', () => {
      const { manager, store, tidy } = tidied();
      manager.commitScope(tidy());
      manager.stopCapturing();
      store.write({ label: 'Other' }, () => store.create(rect, { x: 5 }));
      expect(manager.redoDepth).toBe(0);

      manager.undo(store);
      expect(manager.undo(store)?.label).toBe('Tidy');
      expect(store.get(node, 'x')).toBe(0);
      expect(manager.redo(store)?.label).toBe('Tidy');
      expect(store.get(node, 'x')).toBe(UNRESOLVED);
      expect(manager.redo(store)?.label).toBe('Other');
    });

    it('keeps redo through a rollback and when it wrote nothing', () => {
      const { manager, store, tidy } = tidied();
      manager.rollbackScope(tidy(), store);
      expect(store.get(node, 'x')).toBe(0);
      expect(manager.peekRedo()?.label).toBe('Edit');

      const empty = manager.beginScope('Nothing', { label: 'Nothing' });
      manager.keepRedo();
      manager.commitScope(empty);
      expect(manager.redo(store)?.label).toBe('Edit');
      expect(store.get(node, 'x')).toBe(1);
    });

    it('loses redo to another writer, and to what it wrote before asking', () => {
      const { manager, store, tidy } = tidied();
      const scope = tidy();
      store.write({ label: 'Typing' }, () => store.create(rect, { x: 5 }));
      manager.commitScope(scope);
      expect(manager.redoDepth).toBe(0);

      manager.undo(store);
      const late = { label: 'Late' };
      const second = manager.beginScope('Late', late);
      store.write(late, () => store.create(['nodes', 'late'], {}));
      manager.keepRedo();
      manager.commitScope(second);
      expect(manager.redoDepth).toBe(0);
    });
  });

  it('keeps effects when an ordinary coalesced edit ends where it started', () => {
    const { manager, store } = setup();
    const origin = { label: 'Edit' };
    const record = {
      apply: () => (effects += 1),
      revert: () => (effects -= 1),
    };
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

  describe('a property an entry set and removed again', () => {
    const add = (world: ReturnType<typeof setup>, props = {}) => {
      world.store.write({ label: 'Add' }, () =>
        world.store.create(node, props),
      );
      world.manager.stopCapturing();
    };
    const setAndRemove = ({ store }: ReturnType<typeof setup>) => {
      store.write({ label: 'Set and clear' }, () => store.set(node, 'k', 1));
      store.write({ label: 'Set and clear' }, () =>
        store.set(node, 'k', ABSENT),
      );
    };

    it('is no step of its own: undo and redo act on the entry before it', () => {
      const world = setup();
      const { manager, store } = world;
      add(world, { x: 1 });
      setAndRemove(world);
      expect(manager.undoDepth).toBe(2);

      expect(manager.undo(store)?.label).toBe('Add');
      expect(store.get(node, 'x')).toBe(UNRESOLVED);
      expect([manager.undoDepth, manager.redoDepth]).toEqual([0, 1]);
      expect(manager.redo(store)?.label).toBe('Add');
      expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([1, ABSENT]);
    });

    it('leaves the rest of its entry undoable', () => {
      const world = setup();
      const { manager, store } = world;
      add(world, { x: 1 });
      setAndRemove(world);
      store.write(user, () => store.set(node, 'x', 2));

      expect(manager.undo(store)?.label).toBe('Set and clear');
      expect(store.get(node, 'x')).toBe(1);
      manager.redo(store);
      expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([2, ABSENT]);
    });

    it('keeps a value a peer wrote there since', () => {
      const world = setup();
      const { manager, store } = world;
      store.write(remote, () => store.create(node, { x: 1 }));
      store.write({ label: 'Move' }, () => store.set(node, 'x', 2));
      manager.stopCapturing();
      setAndRemove(world);
      store.write(remote, () => store.set(node, 'k', 9));

      expect(manager.undo(store)?.label).toBe('Move');
      expect([store.get(node, 'x'), store.get(node, 'k')]).toEqual([1, 9]);
    });

    it('still reverts to what another writer set between its two writes', () => {
      const world = setup();
      const { manager, store, now } = world;
      const typing = { kind: 'prosemirror' };
      add(world);
      const action = { kind: 'local', label: 'Action' };
      const scope = manager.beginScope('Action', action, [user]);
      store.write(user, () => store.set(node, 'k', 1));
      now.value += 100;
      store.write(typing, () => store.set(node, 'k', 5));
      now.value += 100;
      store.write(user, () => store.set(node, 'k', ABSENT));
      manager.rollbackScope(scope, store);
      expect(store.get(node, 'k')).toBe(5);
    });
  });

  it('restores a whole tombstoned subtree in one store call', () => {
    const { manager, store } = setup();
    const children = Array.from({ length: 50 }, (_, index) => [
      'nodes',
      `c${index}`,
    ]);
    store.write(user, () =>
      children.forEach((path) => store.create(path, { x: 1 })),
    );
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
    expect([
      store.get(node, 'x'),
      store.get(node, 'y'),
      store.get(node, 't'),
    ]).toEqual([1, ABSENT, 2]);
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
      store.write({ label: `Later ${value}` }, () =>
        store.set(node, 'y', value),
      );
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
    expect(manager.retainedCount).toBe(
      retentions.filter((r) => r.released === 0).length,
    );
    manager.clear();
    expect(retentions.every((r) => r.released === 1)).toBe(true);
    expect(manager.retainedCount).toBe(0);
  });
  describe('held actions', () => {
    const importing = { kind: 'local', label: 'Import' };
    const held = (
      manager: HistoryManager,
      routes: Map<object, (batch: HistoryBatch) => void>,
    ) => {
      const action = manager.holdAction(importing);
      routes.set(importing, (batch) => action.record(batch));
      return action;
    };
    describe('while an import is open', () => {
      it('keeps the import out of reach: undo and redo act only on the user’s edits', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 1));
        manager.stopCapturing();
        store.write({ label: 'Edit' }, () => store.set(node, 'y', 1));
        store.write(importing, () => store.set(node, 'x', 2));

        expect(manager.undo(store)?.label).toBe('Edit');
        expect(manager.undo(store)).toBeNull();
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 0]);
        expect(manager.redo(store)?.label).toBe('Edit');
        expect(manager.redo(store)).toBeNull();
        expect(store.get(node, 'x')).toBe(2);

        action.commit();
        expect(manager.undo(store)?.label).toBe('Import');
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 1]);
      });

      it('consumes the undo of an edit the import wrote over, without reaching an older edit', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        store.write({ label: 'Older' }, () => store.set(node, 'y', 1));
        held(manager, routes);
        manager.stopCapturing();
        let reverted = 0;
        const edit = { label: 'Edit' };
        store.write(edit, () => store.set(node, 'x', 1));
        manager.recordLocalEffect(
          { apply: () => {}, revert: () => (reverted += 1) },
          edit,
        );
        store.write(importing, () => store.set(node, 'x', 2));

        const popped: (string | undefined)[] = [];
        manager.on('popped', (event) => popped.push(event.entry.label));
        expect(manager.undo(store)?.label).toBe('Edit');
        expect(popped).toEqual(['Edit']);
        expect(reverted).toBe(1);
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 1]);
        expect(manager.undo(store)?.label).toBe('Older');
        expect(store.get(node, 'y')).toBe(0);
      });

      it('consumes it without local effects too, and the completed import undoes past the undone edit', () => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        store.write({ label: 'Older' }, () => store.set(node, 'y', 1));
        const action = held(manager, routes);
        manager.stopCapturing();
        store.write({ label: 'Edit' }, () => store.set(node, 'x', 1));
        store.write(importing, () => store.set(node, 'x', 2));

        expect(manager.undo(store)?.label).toBe('Edit');
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 1]);

        action.commit();
        expect(manager.undo(store)?.label).toBe('Import');
        expect(store.get(node, 'x')).toBe(0);
        expect(manager.undo(store)?.label).toBe('Older');
        expect(store.get(node, 'y')).toBe(0);
        manager.redo(store);
        manager.redo(store);
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([2, 1]);
      });

      it('keeps the edits made before the import began in its timeline', () => {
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
        // The import begins only now, over both edits and the undone one.
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 4));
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

      it('consumes the undo of an edit whose node the import removed', () => {
        const { manager, store, routes } = setup();
        store.write({ label: 'Older' }, () => store.create(['nodes', 'b']));
        manager.stopCapturing();
        store.write({ label: 'Create' }, () => store.create(node, { x: 0 }));
        const action = held(manager, routes);
        store.write(importing, () => store.remove(node));

        expect(manager.undo(store)?.label).toBe('Create');
        expect(store.currentInstance(['nodes', 'b'])).not.toBeNull();
        action.commit();
        expect(manager.undo(store)?.label).toBe('Import');
      });

      it('keeps no per-property state for edits that left history while an import runs', () => {
        const { manager, store, routes, now } = setup({ value: 1000 }, 3);
        const keys = Array.from({ length: 50 }, (_, index) => `k${index}`);
        store.write(remote, () =>
          store.create(node, Object.fromEntries(keys.map((key) => [key, 0]))),
        );
        held(manager, routes);
        for (const key of keys) {
          manager.stopCapturing();
          now.value += 1_000;
          store.write({ label: key }, () => store.set(node, key, 1));
        }
        const firstWriters = (
          manager as unknown as { firstWriters: Map<string, unknown> }
        ).firstWriters;
        expect(firstWriters.size).toBe(3);
      });
    });

    describe('exact write timeline', () => {
      const x = (store: ReturnType<typeof setup>['store']) =>
        store.get(node, 'x');
      const edit = (
        { manager, store }: ReturnType<typeof setup>,
        label: string,
        value: number,
      ) => {
        manager.stopCapturing();
        store.write({ label }, () => store.set(node, 'x', value));
      };

      it('undoes an import with edits between its parts by removing only its writes', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = held(manager, routes);
        edit(world, 'Edit 1', 1);
        store.write(importing, () => store.set(node, 'x', 2));
        edit(world, 'Edit 2', 3);
        store.write(importing, () => store.set(node, 'x', 4));
        action.commit();

        const steps: [string | undefined, unknown][] = [];
        for (let entry; (entry = manager.undo(store));)
          steps.push([entry.label, x(store)]);
        expect(steps).toEqual([
          ['Import', 3],
          ['Edit 2', 1],
          ['Edit 1', 0],
        ]);
        steps.length = 0;
        for (let entry; (entry = manager.redo(store));)
          steps.push([entry.label, x(store)]);
        expect(steps).toEqual([
          ['Edit 1', 1],
          ['Edit 2', 3],
          ['Import', 4],
        ]);
      });

      it('undoes and redoes an edit made before the timeline began, under it', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        edit(world, 'Before', 1);
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 2));
        edit(world, 'Edit', 3);
        action.commit();

        const values: unknown[] = [];
        while (manager.undo(store)) values.push(x(store));
        while (manager.redo(store)) values.push(x(store));
        // The import's earlier value was entirely replaced before commit.
        expect(values).toEqual([1, 0, 1, 3]);
      });

      it('does not let an action storing the value another writer left hide that writer', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 1));
        edit(world, 'Typing', 2);
        store.write(importing, () => store.set(node, 'x', 2));
        action.commit();

        expect(manager.undo(store)?.label).toBe('Typing');
        expect(x(store)).toBe(0);
        expect(manager.undo(store)).toBeNull();
        manager.redo(store);
        manager.redo(store);
        expect(x(store)).toBe(2);
      });

      it('undoes a held action history stopped following without keeping its timeline', () => {
        const world = setup();
        const { manager, store, routes, now } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 1));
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
        expect(manager.undo(store)).toBeNull();
        expect(x(store)).toBe(1);
        manager.redo(store);
        expect(x(store)).toBe(2);
        expect(manager.undo(store)?.label).toBe('Action');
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
          const action = held(manager, routes);
          store.write(importing, () => store.set(node, 'y', 1));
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
          const action = held(manager, routes);
          store.write(importing, () => store.set(node, 'x', 1));
          edit(world, 'Edit 1', 2);
          expect(manager.timelineCount, end).toBe(1);
          manager[end]();
          expect(manager.timelineCount, end).toBe(0);
          // Its later parts and other writers start nothing.
          store.write(importing, () => store.set(node, 'x', 3));
          edit(world, 'Edit 2', 4);
          edit(world, 'Edit 3', 5);
          expect(manager.timelineCount, end).toBe(0);
          expect(action.commit(), end).toBe(true);
          expect(manager.timelineCount, end).toBe(0);
          if (end === 'clear') {
            // Writes before clear stay outside the new user history.
            expect(manager.undo(store)?.label).toBe('Edit 3');
            expect(manager.undo(store)?.label).toBe('Edit 2');
            expect(manager.undo(store)).toBeNull();
            expect(x(store)).toBe(3);
          }
        }
      });

      it('does not let a write storing the value already there hide an edit', () => {
        for (const writer of ['import', 'peer'] as const) {
          const world = setup();
          const { manager, store, routes } = world;
          store.write(remote, () => store.create(node, { x: 0, fill: 'red' }));
          const action = held(manager, routes);
          edit(world, 'Older', 1);
          manager.stopCapturing();
          store.write({ label: 'Fill' }, () => store.set(node, 'fill', 'blue'));
          // The Yjs recorder reports a set to an equal value as a change.
          store.write(writer === 'import' ? importing : remote, () =>
            store.set(node, 'fill', 'blue'),
          );
          expect(manager.undo(store)?.label, writer).toBe('Fill');
          expect([store.get(node, 'fill'), x(store)], writer).toEqual([
            'red',
            1,
          ]);
          action.commit();
        }
      });

      it('lets a peer write on top win, and keeps it when the entries under it are undone', () => {
        const world = setup();
        const { manager, store, routes } = world;
        store.write(remote, () => store.create(node, { x: 0 }));
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 1));
        edit(world, 'Edit', 2);
        store.write(remote, () => store.set(node, 'x', 9));
        store.write(importing, () => store.set(node, 'x', 3));
        action.commit();

        expect(manager.undo(store)?.label).toBe('Import');
        expect(x(store)).toBe(9);
        // The peer's write is newer than the edit's: the edit is consumed
        // as its own step and changes nothing.
        expect(manager.undo(store)?.label).toBe('Edit');
        expect(x(store)).toBe(9);
      });
    });

    it('can restore detached redo when the held action never wrote a step', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      store.write(user, () => store.set(node, 'x', 1));
      manager.undo(store);
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'y', 2));
      const action = held(manager, routes);
      action.record({ origin: importing, steps: [] });
      manager.rollbackScope(edit, store);
      expect(action.commit()).toBe(false);

      expect(manager.redoDepth).toBe(1);
      manager.redo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([1, 0]);
    });

    it.each([false, true])(
      'undoes an import without restoring a canceled edit (import commits first: %s)',
      (importFirst) => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0 }));
        const edit = manager.beginScope('Edit', user);
        store.write(user, () => store.set(node, 'x', 2));
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 3));
        if (importFirst) action.commit();
        manager.rollbackScope(edit, store);
        if (!importFirst) action.commit();

        expect(store.get(node, 'x')).toBe(3);
        expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
          'Import',
        ]);
        manager.undo(store);
        expect(store.get(node, 'x')).toBe(0);
        manager.redo(store);
        expect(store.get(node, 'x')).toBe(3);
      },
    );

    it.each([false, true])(
      'undoes an import across a split edit that rolls back (import commits first: %s)',
      (importFirst) => {
        const { manager, store, routes } = setup();
        store.write(remote, () => store.create(node, { x: 0, y: 0 }));
        const edit = manager.beginScope('Edit', user);
        store.write(user, () => store.set(node, 'x', 2));
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'y', 1));
        store.write(user, () => store.set(node, 'x', 3));
        store.write(importing, () => store.set(node, 'x', 4));
        if (importFirst) action.commit();
        manager.rollbackScope(edit, store);
        if (!importFirst) action.commit();

        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([4, 1]);
        manager.undo(store);
        expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
      },
    );

    it('keeps an independent older entry that wrote the same value as the canceled edit', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 2));
      store.write(typing, () => store.set(node, 'x', 5));
      manager.stopCapturing();
      store.write(typing, () => store.set(node, 'x', 2));
      const action = held(manager, routes);
      store.write(importing, () => store.set(node, 'x', 3));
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

    it.each([false, true])(
      'undoes the coalesced edit that actually wrote a repeated value (import commits first: %s)',
      (importFirst) => {
        const { manager, store, routes } = setup();
        const typing = { kind: 'local', label: 'Typing' };
        store.write(remote, () => store.create(node, { x: 0 }));
        const edit = manager.beginScope('Properties', user);
        store.write(user, () => store.set(node, 'x', 1));
        store.write(typing, () => store.set(node, 'x', 2));
        const action = held(manager, routes);
        store.write(importing, () => store.set(node, 'x', 0));
        store.write(typing, () => store.set(node, 'x', 1));
        store.write(user, () => store.set(node, 'x', 2));
        if (importFirst) action.commit();
        manager.commitScope(edit);
        if (!importFirst) action.commit();

        expect(manager.undo(store)?.label).toBe('Properties');
        expect(store.get(node, 'x')).toBe(0);
        expect(manager.undo(store)).toBeNull();
        expect(manager.redo(store)?.label).toBe('Properties');
        expect(store.get(node, 'x')).toBe(2);
      },
    );

    it('undoes text typing and then the owner of the repeated property value', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      const earlierImport = {
        kind: 'importing',
        label: 'Earlier importing write',
      };
      store.write(remote, () => store.create(node, { x: 0, text: '' }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 1));
      manager.stopCapturing();
      store.write(earlierImport, () => store.set(node, 'x', 2));
      manager.stopCapturing();
      const action = held(manager, routes);
      store.write(importing, () => store.set(node, 'x', 0));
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

    it('can attribute a repeated value before the import enters history', () => {
      const { manager, store, routes } = setup();
      const typing = { kind: 'local', label: 'Typing' };
      store.write(remote, () => store.create(node, { x: 0, text: '' }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'x', 1));
      const action = held(manager, routes);
      store.write(importing, () => store.set(node, 'x', 2));
      store.write(typing, () => store.setText(node, 'Typing'));
      store.write(user, () => store.set(node, 'x', 3));
      store.write(user, () => store.set(node, 'x', 2));
      manager.commitScope(edit);
      action.commit();

      expect(manager.undo(store)?.label).toBe('Typing');
      expect(manager.undo(store)?.label).toBe('Properties');
      expect([store.get(node, 'x'), store.get(node, 'text')]).toEqual([0, '']);
    });

    it('reaches under the writer that came last in time, not the newest on the stack', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      const edit = manager.beginScope('Properties', user);
      store.write(user, () => store.set(node, 'y', 1));
      const action = held(manager, routes);
      store.write(importing, () => store.set(node, 'x', 2));
      store.write({ label: 'Typing' }, () => store.set(node, 'x', 3));
      store.write(importing, () => store.set(node, 'x', 4));
      store.write(user, () => store.set(node, 'x', 5));
      manager.commitScope(edit);
      action.commit();

      // Typing and the importing were both overwritten by the action's x.
      expect(manager.undo(store)?.label).toBe('Properties');
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([0, 0]);
    });

    it('keeps discarded import writes outside history when the open edit rolls back', () => {
      const { manager, store, routes, retentions } = setup();
      store.write(remote, () => store.create(node, { x: 0, y: 0 }));
      store.write(user, () => store.set(node, 'y', 1));
      manager.undo(store);
      expect(manager.redoDepth).toBe(1);
      const edit = manager.beginScope('Edit', user);
      store.write(user, () => store.set(node, 'x', 2));
      const action = held(manager, routes);
      store.write(importing, () => store.set(node, 'x', 3));
      action.discard();
      manager.rollbackScope(edit, store);

      expect(store.get(node, 'x')).toBe(3);
      expect(manager.undoDepth).toBe(0);
      expect(manager.redoDepth).toBe(1);
      manager.redo(store);
      expect([store.get(node, 'x'), store.get(node, 'y')]).toEqual([3, 1]);
      manager.clear();
      expect(retentions.every((retention) => retention.released === 1)).toBe(
        true,
      );
    });

    it('lands as one new entry on top, after the entries made meanwhile', () => {
      const { manager, store, routes } = setup();
      const action = held(manager, routes);
      store.transact(importing, () => store.create(['nodes', 'i'], { x: 0 }));
      store.write(user, () => store.create(node, { k: 1 }));
      store.transact(importing, () => store.set(['nodes', 'i'], 'x', 1));
      expect(manager.undoDepth).toBe(1);
      expect(action.commit()).toBe(true);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
        undefined,
        'Import',
      ]);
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

    it('keeps resize writes in one action when the import commits between them', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { width: 100, height: 80 }));
      const action = held(manager, routes);
      store.write(importing, () => store.set(node, 'image', 1));
      const resize = manager.beginScope('Resize', { label: 'Resize' }, [user]);
      store.write(user, () => store.set(node, 'width', 240));
      action.commit();
      store.write(user, () => store.set(node, 'height', 120));
      manager.commitScope(resize);
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
        'Resize',
        'Import',
      ]);
      expect(manager.undo(store)?.label).toBe('Import');
      expect(store.get(node, 'image')).toBe(ABSENT);
      expect(manager.undo(store)?.label).toBe('Resize');
      expect([store.get(node, 'width'), store.get(node, 'height')]).toEqual([
        100, 80,
      ]);
      expect(manager.redo(store)?.label).toBe('Resize');
      expect([store.get(node, 'width'), store.get(node, 'height')]).toEqual([
        240, 120,
      ]);
    });

    it('respects write order when two imports of the same property commit in reverse', () => {
      const { manager, store, routes } = setup();
      store.write(remote, () => store.create(node, { x: 0 }));
      const first = held(manager, routes);
      const other = { kind: 'local', label: 'Second import' };
      const second = manager.holdAction(other);
      routes.set(other, second.record);
      store.write(importing, () => store.set(node, 'x', 1));
      store.write(other, () => store.set(node, 'x', 2));
      second.commit();
      first.commit();
      expect(manager.undo(store)?.label).toBe('Import');
      expect(store.get(node, 'x')).toBe(2);
      expect(manager.undo(store)?.label).toBe('Second import');
      expect(store.get(node, 'x')).toBe(0);
      expect(manager.redo(store)?.label).toBe('Second import');
      expect(store.get(node, 'x')).toBe(2);
      expect(manager.redo(store)?.label).toBe('Import');
      expect(store.get(node, 'x')).toBe(2);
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
      const scope = manager.beginScope('Add page', { label: 'Add page' }, [
        user,
      ]);
      store.write(user, () => store.create(page, { name: 'Local' }));
      store.transact(importing, () => {
        for (let index = 0; index < 1000; index += 1)
          store.create(['pages', 'import', `n${index}`], { x: index });
        store.create(child, { x: 1 });
      });
      // Only the write under the page the action created is indexed.
      const indexed = [...scope.foreign.byPrefix.values()].reduce(
        (sum, list) => sum + list.length,
        0,
      );
      expect(indexed).toBe(1);
      expect(action.commit()).toBe(true);
      manager.rollbackScope(scope, store);
      expect(store.get(child, 'x')).toBe(1);
      expect(store.get(page, 'name')).toBe('Local');
      // It landed during the action: kept, and undone on its own.
      expect(manager.undoEntries().map((entry) => entry.label)).toEqual([
        'Import',
      ]);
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
