/**
 * Property test: history while an agent write is applied in parts.
 *
 * A large agent write lands as one held action (`holdAction(…,
 * 'first-write')`) whose parts arrive across tasks, so the user's own writes
 * — plain edits, atomic actions that commit or roll back, undo and redo —
 * interleave with them, and so do a peer's writes. The reference is a write
 * log, not a second history:
 *
 * - every write is recorded with the action it belongs to, in the order it
 *   was made; a rolled-back action's writes leave the log; a peer's writes,
 *   and a discarded agent write's, belong to no action and stay for good;
 * - `model(active)` is, for every property, the newest logged write that is
 *   permanent or made by one of the `active` actions (the initial value when
 *   there is none). The active actions are those on the undo stack, plus the
 *   agent's while it is held.
 *
 * Checked, after EVERY event and every undo and redo (exact timeline):
 *
 * (a) the document is `model(active)` — so undoing an action removes only its
 *     own writes from each property's timeline, the value left being the
 *     newest remaining write, and redo puts them back exactly;
 * (b) every undo and every redo changes the document unless it only runs the
 *     local effects its step owns;
 * (c) local effects run only with the step that owns them — their entry's,
 *     or the undo of the sliced write that absorbed that entry — and that
 *     entry is reported popped in the same step;
 * (d) while the agent write is held (its turn still running), undo and redo
 *     never reach past an entry it wrote over: that step is the entry's own,
 *     and changes nothing (an exception to (b)).
 *
 * The agent write is either sliced (`first-write`, landing where its first
 * write was) or a whole turn (`commit`, landing on top when the turn ends).
 *
 * Values are drawn from a small pool, so a write often stores a value some
 * other write already left (ABA), or the value already there. A transaction
 * writes a property at most once (as the Yjs recorder reports it). A write
 * storing the value already there is reported, as Yjs reports one, but
 * changes no timeline: in the log it takes a place only over its own
 * action's write when that write is the one counting, and its entry may undo to an unchanged document (it counts as
 * a change, see (b)). A peer's such write over the open atomic action's
 * counting write is the exception: a rollback never writes past it, so it
 * counts until that action settles, permanently if it rolls back.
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
  | { readonly kind: 'close'; readonly commit: boolean }
  | { readonly kind: 'undo' }
  | { readonly kind: 'redo' }
  | { readonly kind: 'clear' };

interface Scenario {
  readonly events: readonly Event[];
  /** How the held agent write ends. */
  readonly agentEnd: 'commit' | 'discard';
  /** A sliced write kept at its first write, or a whole agent turn, held
   * while the turn runs and landed on top when it ends. */
  readonly placement: 'first-write' | 'commit';
  /** The hold opens before everything else, or with the agent's first write
   * (as a turn's does), after edits it may write over. */
  readonly opens: 'first' | 'with-agent';
}

const write = (values: fc.Arbitrary<number>): fc.Arbitrary<Write> =>
  fc.record({ key: fc.constantFrom(...KEYS), value: values });

const scenarios = (values: fc.Arbitrary<number>): fc.Arbitrary<Scenario> => {
  // One write per property per transaction, as the Yjs recorder reports it.
  const writes = fc.uniqueArray(write(values), {
    minLength: 1,
    maxLength: 3,
    selector: (w) => w.key,
  });
  const events = fc.array(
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
      { weight: 1, arbitrary: fc.constant<Event>({ kind: 'undo' }) },
      { weight: 1, arbitrary: fc.constant<Event>({ kind: 'redo' }) },
      { weight: 1, arbitrary: fc.constant<Event>({ kind: 'clear' }) },
    ),
    { minLength: 1, maxLength: 16 },
  );
  const edits = fc.array(
    fc
      .tuple(writes, fc.boolean())
      .map(([w, effect]): Event => ({ kind: 'edit', writes: w, effect })),
    { maxLength: 4 },
  );
  const common = {
    agentEnd: fc.constantFrom('commit' as const, 'discard' as const),
    placement: fc.constantFrom('first-write' as const, 'commit' as const),
  };
  return fc.oneof(
    fc.record({ ...common, events, opens: fc.constant('first' as const) }),
    // Before a hold no write timeline is kept: only plain edits come first,
    // whose steps alone say what undoing them leaves, and no peer writes
    // later: a permanent write storing a value an edit left before the hold
    // is the step-only rule's known limit, not the hold's.
    fc.record({
      ...common,
      // A discarded write is permanent: one storing the value an edit made
      // before the hold left is the same limit.
      agentEnd: fc.constant('commit' as const),
      events: fc
        .tuple(edits, writes, events)
        .map(([before, first, after]): Event[] => [
          ...before,
          { kind: 'agent', writes: first },
          ...after.filter((event) => event.kind !== 'remote'),
        ]),
      opens: fc.constant('with-agent' as const),
    }),
  );
};

interface LoggedWrite extends Write {
  /** The action the write belongs to (see `keyOf`), or a sentinel. */
  entry: number;
  /** The value it replaced. */
  readonly before: unknown;
}

function run({ events: sequence, agentEnd, placement, opens }: Scenario): void {
  const { manager, store, routes, now } = setup();
  const user = { kind: 'local' };
  const agent = { kind: 'agent', label: 'Agent' };
  store.write(remote, () => store.create(NODE, { x: 0, y: 0, z: 0, w: 0 }));
  // A holder, not a `let`: the hold opens inside a closure, which control-flow
  // narrowing does not follow.
  const agentWrite: { held: ReturnType<typeof manager.holdAction> | null } = {
    held: null,
  };
  const hold = () => {
    if (agentWrite.held) return;
    const action = (agentWrite.held = manager.holdAction(agent, placement));
    routes.set(agent, (batch) => action.record(batch));
  };
  if (opens === 'first') hold();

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
  /** Entries whose effects joined the sliced write's step: no step of their own. */
  const absorbed = new Set<string>();

  const AGENT_PENDING = -1;
  /** A write no history can take back: a peer's, a discarded agent's. */
  const PERMANENT = -2;
  /** A peer's write storing the value the open action left: it counts only
   * for that action's rollback (permanent then), and is gone once it commits. */
  const PEER_HOLD = -3;
  let agentHeld = true;
  let log: LoggedWrite[] = [];
  /** Writes that stored the value already there (see the header). */
  let equal: { entry: number; key: string }[] = [];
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
        logged.push({ ...w, entry: 0, before: store.get(NODE, w.key) });
        store.set(NODE, w.key, w.value);
      }
    });
    const entry = landed();
    for (const w of logged) {
      if (w.before !== w.value) {
        log.push({ ...w, entry });
        continue;
      }
      const counting = countingWrite(w.key);
      if (entry === PERMANENT) {
        // A peer's over the open action's write re-bases that action's
        // rollback, and takes no place for undo.
        const open = scope;
        if (open && counting && actionEntries(open).has(counting.entry))
          log.push({ ...w, entry: PEER_HOLD });
        continue;
      }
      equal.push({ entry, key: w.key });
      // It takes a place only over its own action's write, when that is the
      // one counting: over another writer's value it would hide that writer.
      if (counting?.entry === entry) log.push({ ...w, entry });
    }
    return logged.length > 0;
  };

  function activeEntries() {
    const active = new Set(manager.undoEntries().map(keyOf));
    if (agentHeld) active.add(AGENT_PENDING);
    if (scope) active.add(PEER_HOLD);
    return active;
  }
  /** The newest logged write to `key` that counts now. */
  function countingWrite(key: string): LoggedWrite | undefined {
    const active = activeEntries();
    for (let at = log.length - 1; at >= 0; at -= 1) {
      const other = log[at]!;
      if (other.key === key && (other.entry === PERMANENT || active.has(other.entry)))
        return other;
    }
    return undefined;
  }
  function actionEntries(open: HistoryScope): Set<number> {
    return new Set([...open.entries].map(keyOf));
  }
  const read = () =>
    Object.fromEntries(KEYS.map((key) => [key, store.get(NODE, key)]));
  const model = () => {
    const active = activeEntries();
    const state: Record<string, unknown> = { x: 0, y: 0, z: 0 };
    for (const w of log)
      if (w.entry === PERMANENT || active.has(w.entry)) state[w.key] = w.value;
    return state;
  };
  const steps: string[] = [];
  const context = () =>
    `${JSON.stringify({ sequence, agentEnd, placement, opens })}\nsteps: ${steps.join(', ')}`;
  /** History was cleared while the agent write was held: from then on it
   * follows that write by its step alone, so only (c) and the release of
   * every timeline are checked. */
  let cleared = false;
  const check = (at: string) => {
    if (!cleared) expect(read(), `${at}: ${context()}`).toEqual(model());
  };

  const endsWhereItStarted = (entry: number) => {
    const first = new Map<string, unknown>();
    const last = new Map<string, unknown>();
    for (const w of log) {
      if (w.entry !== entry) continue;
      if (!first.has(w.key)) first.set(w.key, w.before);
      last.set(w.key, w.value);
    }
    return (
      equal.some((w) => w.entry === entry) ||
      [...first].some(([key, before]) => before === last.get(key))
    );
  };

  /** Properties the held agent write wrote, and entries it consumed (see (b)). */
  const agentKeys = new Set<string>();
  const consumed = new Set<number>();
  const overwrittenByAgent = (entry: number) =>
    [...log, ...equal].some((w) => w.entry === entry && agentKeys.has(w.key));

  /** One undo or redo, checked (a) – (c). Returns whether there was one. */
  const step = (kind: 'undo' | 'redo'): boolean => {
    const before = read();
    ran = [];
    popped = [];
    const top = kind === 'undo' ? manager.peekUndo() : manager.peekRedo();
    const entry = kind === 'undo' ? manager.undo(store) : manager.redo(store);
    // Only an undo or redo pairs a counterpart with the entry it replaces
    // (a rollback also reports its entries popped).
    counterpart = null;
    if (!entry) return false;
    steps.push(`${kind} ${entry.label}`);
    const at = `${kind} of ${entry.label}`;
    check(at);
    // (c) local effects run with the step that owns them: their own entry,
    // or the sliced write that absorbed it, popped with it so view sidecars
    // see the entry. From then on the absorbed entry is no step of its own:
    // its effects come and go with the write that absorbed it.
    for (const label of ran) {
      if (label === entry.label) continue;
      expect(entry.label, `${at}: ${context()}`).toBe('Agent');
      if (kind === 'undo' && !absorbed.has(label))
        expect(popped, `${at}: ${context()}`).toContain(label);
      absorbed.add(label);
    }
    // (b) a step that changes no document only runs local effects, or
    // undoes an entry that wrote a property back to where it started,
    // which history counts as a change of its own (see `keeps effects when
    // an ordinary coalesced edit ends where it started`).
    // An entry the held agent write wrote over is consumed as its own step
    // while that write is held, changing nothing rather than reaching past
    // it; from then on its redo and undo are its own no-op steps too.
    const key = keyOf(entry);
    // So is one a landed turn (still counting) wrote over.
    const turnCounts =
      placement === 'commit' &&
      manager.undoEntries().some((other) => other.label === 'Agent');
    if ((agentHeld || turnCounts) && overwrittenByAgent(key)) consumed.add(key);
    // (d) while the agent write is held, an undo or redo never reaches past
    // an entry it wrote over.
    if (!cleared && agentHeld && top && overwrittenByAgent(keyOf(top)))
      expect(key, `${at} reached past ${top.label}: ${context()}`).toBe(
        keyOf(top),
      );
    if (
      !cleared &&
      ran.length === 0 &&
      !endsWhereItStarted(key) &&
      !consumed.has(key)
    )
      expect(read(), `${at} was a no-op: ${context()}`).not.toEqual(before);
    return true;
  };

  const close = (commit: boolean) => {
    if (!scope) return;
    const closing = scope;
    scope = null;
    if (commit) {
      manager.commitScope(closing);
      log = log.filter((w) => w.entry !== PEER_HOLD);
    } else {
      for (const w of log) if (w.entry === PEER_HOLD) w.entry = PERMANENT;
      const gone = new Set([...closing.entries].map(keyOf));
      manager.rollbackScope(closing, store);
      log = log.filter((w) => !gone.has(w.entry));
      equal = equal.filter((w) => !gone.has(w.entry));
    }
  };

  for (const [index, event] of sequence.entries()) {
    steps.push(event.kind);
    if (event.kind === 'agent') {
      hold();
      for (const w of event.writes) agentKeys.add(w.key);
      apply(agent, event.writes, () => AGENT_PENDING);
    }
    else if (event.kind === 'remote')
      apply(remote, event.writes, () => PERMANENT);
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
    } else if (event.kind === 'close') close(event.commit);
    else if (event.kind === 'clear') {
      // An open action survives a clear (it restarts on the empty stack).
      manager.clear();
      cleared = true;
    } else if (!scope) step(event.kind);
    check(`after event ${index}`);
  }
  close(true);
  check('after closing the action');
  agentHeld = false;
  if (agentEnd === 'commit') {
    agentWrite.held?.commit(placement === 'commit' ? { keepRedo: true } : undefined);
    const agentEntry = manager
      .undoEntries()
      .find((entry) => entry.label === 'Agent');
    for (const w of [...log, ...equal])
      if (w.entry === AGENT_PENDING) w.entry = agentEntry ? keyOf(agentEntry) : PERMANENT;
  } else {
    agentWrite.held?.discard();
    for (const w of [...log, ...equal])
      if (w.entry === AGENT_PENDING) w.entry = PERMANENT;
  }
  check(`after the agent write ends (${agentEnd})`);

  // Undo everything, redo everything, then undo half and redo it again.
  while (step('undo'));
  while (step('redo'));
  const depth = manager.undoDepth;
  for (let i = 0; i < depth / 2 && step('undo'); i += 1);
  while (step('redo'));

  // Every timeline goes with the entries that wrote it: once all are undone
  // and a new edit drops them from redo, none is left.
  while (step('undo'));
  manager.stopCapturing();
  store.write({ label: 'Last' }, () => store.set(NODE, 'w', 1));
  expect(manager.timelineCount, context()).toBe(0);
}

describe('history across a sliced agent write', () => {
  it('keeps the exact write timeline through every undo and redo, with repeated values', () => {
    fc.assert(
      fc.property(scenarios(fc.integer({ min: 1, max: 3 })), (scenario) =>
        run(scenario),
      ),
      { numRuns: 1_500 },
    );
  });

  it('keeps the exact write timeline through every undo and redo, with distinct values', () => {
    let next = 0;
    const fresh = fc.constant(0).map(() => (next += 1));
    fc.assert(
      fc.property(scenarios(fresh), (scenario) => run(scenario)),
      { numRuns: 1_000 },
    );
  });
});
