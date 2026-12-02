/**
 * Property test: history while an agent write is applied in parts.
 *
 * A large agent write lands as one held action (`holdAction(…,
 * 'first-write')`) whose parts arrive across tasks, so the user's own writes
 * — plain edits, and atomic actions that commit or roll back — interleave
 * with them. The reference is a write log, not a second history:
 *
 * - every write is recorded with the undo entry it landed in, in the order
 *   it was made; a rolled-back action's writes leave the log; a peer's
 *   writes are in the log for good;
 * - `model(entries)` is, for every property, the newest logged write made in
 *   one of `entries` (the initial value when there is none): the document
 *   once exactly those writes are applied in the order they really had —
 *   the same writes without slicing.
 *
 * A literal differential against an unsliced apply is not possible: an
 * unsliced agent write is one transaction at one instant, so the user's
 * writes cannot fall between its parts, and that interleaving is exactly
 * what is under test. Checked:
 *
 * (a) after the sequence, the document is `model(every logged write)`, and
 *     also `model(the entries on the undo stack)`;
 * (b) every undo and every redo changes the document — no Cmd+Z is a step of
 *     its own unless its entry wrote a property back to where it started,
 *     which history still counts as a change, or it restores that entry's
 *     own local effects;
 * (c) local effects run only with the step that owns them — their entry's,
 *     or the undo of the sliced write that absorbed that entry — and that
 *     entry is reported popped in the same step.
 *
 * Not checked: that each intermediate undo lands on `model(the entries left
 * on the stack)`. History stores one `before` per property and entry, so
 * when two entries' writes to one property interleave in time it can only
 * approximate the newest surviving write (an action writes x, a slice x, an
 * edit x, the action x again, another edit x, the slice x again: once both
 * edits are found dead, undoing the slice restores the action's FIRST x).
 *
 * Every write changes its property, values never repeat (with repeated
 * values the store cannot tell which entry left a value, and history judges
 * by value), and a transaction writes a property at most once (as the Yjs
 * recorder reports it).
 *
 * Vanilla `fc.assert(fc.property(...))`, as elsewhere in this package.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type {
  HistoryEntry,
  HistoryScope,
} from '../../../src/history/HistoryManager';
import { remote, setup } from '../_memoryHistoryStore';

const KEYS = ['x', 'y', 'z'] as const;
const NODE = ['nodes', 'a'];

type Write = { readonly key: (typeof KEYS)[number]; readonly value: number };

type Event =
  | { readonly kind: 'agent'; readonly writes: readonly Write[] }
  | { readonly kind: 'remote'; readonly writes: readonly Write[] }
  | {
      readonly kind: 'edit';
      readonly writes: readonly Write[];
      readonly effect: boolean;
    }
  | { readonly kind: 'open' }
  | { readonly kind: 'scopeWrite'; readonly writes: readonly Write[] }
  | { readonly kind: 'close'; readonly commit: boolean };

const write = (values: fc.Arbitrary<number>): fc.Arbitrary<Write> =>
  fc.record({ key: fc.constantFrom(...KEYS), value: values });

const events = (values: fc.Arbitrary<number>): fc.Arbitrary<Event[]> => {
  // One write per property per transaction, as the Yjs recorder reports it.
  const writes = fc.uniqueArray(write(values), {
    minLength: 1,
    maxLength: 3,
    selector: (w) => w.key,
  });
  return fc.array(
    fc.oneof(
      {
        weight: 3,
        arbitrary: writes.map((w): Event => ({ kind: 'agent', writes: w })),
      },
      {
        weight: 1,
        arbitrary: writes.map((w): Event => ({ kind: 'remote', writes: w })),
      },
      {
        weight: 3,
        arbitrary: fc
          .tuple(writes, fc.boolean())
          .map(([w, effect]): Event => ({ kind: 'edit', writes: w, effect })),
      },
      { weight: 1, arbitrary: fc.constant<Event>({ kind: 'open' }) },
      {
        weight: 3,
        arbitrary: writes.map(
          (w): Event => ({ kind: 'scopeWrite', writes: w }),
        ),
      },
      {
        weight: 1,
        arbitrary: fc
          .boolean()
          .map((commit): Event => ({ kind: 'close', commit })),
      },
    ),
    { minLength: 1, maxLength: 14 },
  );
};

interface LoggedWrite extends Write {
  /** The undo entry the write landed in (see `keyOf`). */
  entry: number;
}

function run(sequence: readonly Event[]): void {
  const { manager, store, routes, now } = setup();
  const user = { kind: 'local' };
  const agent = { kind: 'agent', label: 'Agent' };
  store.write(remote, () => store.create(NODE, { x: 0, y: 0, z: 0 }));
  const held = manager.holdAction(agent, 'first-write');
  routes.set(agent, (batch) => held.record(batch));

  // An undo or redo replaces an entry with its counterpart: both are one
  // action, keyed by the id of the entry first written.
  const identity = new Map<number, number>();
  const keyOf = (entry: HistoryEntry) => identity.get(entry.id) ?? entry.id;
  let counterpart: HistoryEntry | null = null;
  // One step may pop several entries; the counterpart is the last one's.
  let popped: (string | undefined)[] = [];
  manager.on('added', (event) => {
    if (event.origin === manager) counterpart = event.entry;
  });
  manager.on('popped', (event) => {
    if (counterpart) identity.set(counterpart.id, keyOf(event.entry));
    popped.push(event.entry.label);
  });
  /** Labels of the entries whose local effects ran in the current step. */
  let ran: string[] = [];

  const AGENT_PENDING = -1;
  /** A peer's write: in every document, never undone. */
  const FOREIGN = -2;
  let log: LoggedWrite[] = [];
  let scope: HistoryScope | null = null;
  let actions = 0;
  const apply = (
    origin: object,
    writes: readonly Write[],
    landed: () => number,
  ) => {
    now.value += 1_000;
    const logged: LoggedWrite[] = [];
    store.write(origin, () => {
      for (const w of writes) {
        // A write storing the value already there still counts as a change
        // for its entry (see `keeps effects when an ordinary coalesced edit
        // ends where it started`), so the log holds real changes only.
        if (store.get(NODE, w.key) === w.value) continue;
        logged.push({ ...w, entry: 0 });
        store.set(NODE, w.key, w.value);
      }
    });
    if (logged.length === 0) return false;
    const entry = landed();
    for (const w of logged) log.push({ ...w, entry });
    return true;
  };
  const close = (commit: boolean) => {
    if (!scope) return;
    const closing = scope;
    scope = null;
    if (commit) manager.commitScope(closing);
    else {
      const gone = new Set([...closing.entries].map(keyOf));
      manager.rollbackScope(closing, store);
      log = log.filter((w) => !gone.has(w.entry));
    }
  };

  for (const event of sequence) {
    if (event.kind === 'agent') apply(agent, event.writes, () => AGENT_PENDING);
    else if (event.kind === 'remote')
      apply(remote, event.writes, () => FOREIGN);
    else if (event.kind === 'edit') {
      manager.stopCapturing();
      const origin = { label: `Edit ${(actions += 1)}` };
      const wrote = apply(origin, event.writes, () =>
        keyOf(manager.peekUndo()!),
      );
      // A change outside the document (an editing target) joins the entry;
      // while an atomic action is open, such a change is the action's.
      if (wrote && event.effect && !scope)
        manager.recordLocalEffect(
          {
            apply: () => ran.push(origin.label),
            revert: () => ran.push(origin.label),
          },
          origin,
        );
    } else if (event.kind === 'open') {
      if (scope) continue;
      const label = `Action ${(actions += 1)}`;
      scope = manager.beginScope(label, { label }, [user]);
    } else if (event.kind === 'scopeWrite') {
      const open = scope;
      if (open) apply(user, event.writes, () => keyOf(open.entry!));
    } else close(event.commit);
  }
  close(true);
  held.commit();
  const agentEntry = manager
    .undoEntries()
    .find((entry) => entry.label === 'Agent');
  for (const w of log)
    if (w.entry === AGENT_PENDING) w.entry = keyOf(agentEntry!);

  const read = () =>
    Object.fromEntries(KEYS.map((key) => [key, store.get(NODE, key)]));
  const model = (included: ReadonlySet<number>) => {
    const state: Record<string, unknown> = { x: 0, y: 0, z: 0 };
    for (const w of log)
      if (w.entry === FOREIGN || included.has(w.entry)) state[w.key] = w.value;
    return state;
  };
  const onStack = () => new Set(manager.undoEntries().map(keyOf));
  const context = () => JSON.stringify(sequence);
  /** Undoing an entry must change the document unless one of its
   * properties ended where its writes started: such an entry still counts as
   * a change of its own (see `keeps effects when an ordinary coalesced edit
   * ends where it started`). What a write replaced is read off the log, so a
   * rolled-back action's values are not counted. */
  const mustChange = (entry: number) => {
    const current: Record<string, unknown> = { x: 0, y: 0, z: 0 };
    const first = new Map<string, unknown>();
    const last = new Map<string, unknown>();
    for (const w of log) {
      if (w.entry === entry) {
        if (!first.has(w.key)) first.set(w.key, current[w.key]);
        last.set(w.key, w.value);
      }
      current[w.key] = w.value;
    }
    return (
      first.size > 0 &&
      [...first].every(([key, before]) => before !== last.get(key))
    );
  };

  // (a) the document is every committed action, applied in order.
  expect(read(), context()).toEqual(model(new Set(log.map((w) => w.entry))));
  expect(read(), context()).toEqual(model(onStack()));

  // (b) + (c), undoing everything and then redoing everything.
  for (const kind of ['undo', 'redo'] as const) {
    for (;;) {
      const before = read();
      ran = [];
      popped = [];
      const entry = kind === 'undo' ? manager.undo(store) : manager.redo(store);
      if (!entry) break;
      const after = read();
      const at = `${kind} of ${entry.label}: ${context()}`;
      // (c) local effects run with the step that owns them: their own entry,
      // or the sliced write that absorbed it, popped with it so view
      // sidecars see the entry.
      // On redo the absorbed entry is no step any more: its effects come
      // back with the write that absorbed it.
      for (const label of ran) {
        if (label === entry.label) continue;
        expect(entry.label, at).toBe('Agent');
        if (kind === 'undo') expect(popped, at).toContain(label);
      }
      // A step that changes no document is one that only restores the local
      // effects of its own entry.
      if (mustChange(keyOf(entry)) && !ran.includes(entry.label!))
        expect(after, `${at} was a no-op`).not.toEqual(before);
    }
  }
}

describe('history across a sliced agent write', () => {
  it('lands the write log, and every undo and redo changes the document', () => {
    let next = 0;
    // Distinct values: with repeated ones the store cannot tell which entry
    // left a value, and history's rule judges by value (see the header).
    const fresh = fc.constant(0).map(() => (next += 1));
    fc.assert(
      fc.property(events(fresh), (sequence) => run(sequence)),
      { numRuns: 1_000 },
    );
  });
});
