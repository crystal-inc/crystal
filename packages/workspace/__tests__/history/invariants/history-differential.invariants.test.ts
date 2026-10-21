/**
 * Differential property test: the history manager against `Y.UndoManager`.
 *
 * Random action sequences — atomic and coalesced writes over nodes,
 * collections, text bodies, pages, Token Sets and Tokens, rolled-back
 * actions, editing-session effects, interleaved remote edits with explicit
 * sync windows, undo and redo — run in two lockstep worlds (see
 * `_historyWorlds.ts`). In one `Y.UndoManager` performs undo while the
 * manager shadows it; in the other the manager performs it. After every
 * action both documents, their history depths and labels must agree, and
 * the shadow must have grouped every write exactly as the UndoManager did.
 *
 * Vanilla `fc.assert(fc.asyncProperty(...))`, as elsewhere in this package
 * (`@fast-check/vitest` pins an incompatible vitest).
 */
import { describe, expect, it, vi } from 'vitest';

// Yjs reads its clock through `lib0/time`, which captures `Date.now` when it
// is first imported: the fake clock must be installed before any import, and
// stay installed for the whole file.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

import fc from 'fast-check';
import { action } from './_historyArbitraries';
import {
  createWorlds,
  destroyWorlds,
  deterministic,
  documentState,
  historyState,
  runAction,
  type Action,
  type World,
} from './_historyWorlds';

/** The shadow manager in the Yjs world must mirror the UndoManager exactly. */
function expectShadowAligned(world: World): void {
  const undo = world.local.undo;
  expect(undo.history.diagnostics.groupingMismatches).toBe(0);
  expect(undo.history.diagnostics.unlinkedEntries).toBe(0);
  expect(undo.history.undoDepth).toBe(undo.manager.undoStack.length);
  expect(undo.history.redoDepth).toBe(undo.manager.redoStack.length);
}

const outcomes = { compared: 0, intendedDifference: 0 };

/**
 * Run one sequence in both worlds, comparing after every action. A sequence
 * reaching a documented, intended rule difference (the shadow's
 * `ruleDifferences`; see `history-semantics.test.ts`) stops being compared
 * from that action on: the two histories have deliberately parted.
 */
async function runScenario(actions: readonly Action[]): Promise<void> {
  const { yjs, history } = await createWorlds();
  try {
    let now = 1_000_000;
    for (const [index, step] of actions.entries()) {
      now += step.kind === 'wait' ? step.ms : 10;
      vi.setSystemTime(now);
      await deterministic(index + 1, () => runAction(yjs, step));
      if (
        yjs.local.undo.history.diagnostics.ruleDifferences > 0 ||
        yjs.yjsDefect.current !== null
      ) {
        outcomes.intendedDifference += 1;
        return;
      }
      await deterministic(index + 1, () => runAction(history, step));
      const context = `after action ${index}: ${JSON.stringify(step)}`;
      expect(documentState(history.local), context).toEqual(
        documentState(yjs.local),
      );
      expect(historyState(history.local), context).toEqual(
        historyState(yjs.local),
      );
      expectShadowAligned(yjs);
    }
    outcomes.compared += 1;
  } finally {
    await destroyWorlds(yjs, history);
  }
}

describe('HistoryManager ≡ Y.UndoManager (differential)', () => {
  it('produces the same document after random action / undo / redo / remote sequences', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(action, { minLength: 1, maxLength: 30 }), (actions) =>
        runScenario(actions),
      ),
      { numRuns: 1000 },
    );
    // The documented differences are rare; nearly every run compares fully.
    expect(outcomes.compared).toBeGreaterThan(outcomes.intendedDifference * 10);
  }, 600_000);
});

describe('differential harness sanity', () => {
  it('actually changes and restores the document in both worlds', async () => {
    const { yjs, history } = await createWorlds();
    try {
      const steps: Action[] = [
        { kind: 'local', edit: { kind: 'addRect', id: 'n5', parent: null } },
        { kind: 'local', edit: { kind: 'move', target: 'n5', x: 77 } },
        { kind: 'undo' },
      ];
      for (const [index, step] of steps.entries()) {
        vi.setSystemTime(1_000_000 + index * 10);
        await deterministic(index + 1, () => runAction(yjs, step));
        await deterministic(index + 1, () => runAction(history, step));
      }
      for (const world of [yjs, history]) {
        const node = world.local.getPages()[0]!.sceneGraph.getNode('n5');
        expect(node?.components.transform.x, world.name).toBe(10);
        expect(world.local.undo.canRedo(), world.name).toBe(true);
      }
      expect(documentState(history.local)).toEqual(documentState(yjs.local));
    } finally {
      await destroyWorlds(yjs, history);
    }
  });

  it('runs both histories on the same clock (coalescing follows it)', async () => {
    const { yjs, history } = await createWorlds();
    try {
      const steps: Action[] = [
        { kind: 'local', edit: { kind: 'addText', id: 'n4', text: 'a' } },
        { kind: 'raw', edit: { kind: 'type', target: 'n4', chars: 'b', at: 9 } },
        { kind: 'raw', edit: { kind: 'type', target: 'n4', chars: 'c', at: 9 } },
        { kind: 'wait', ms: 700 },
        { kind: 'raw', edit: { kind: 'type', target: 'n4', chars: 'd', at: 9 } },
      ];
      let now = 2_000_000;
      for (const [index, step] of steps.entries()) {
        now += step.kind === 'wait' ? step.ms : 10;
        vi.setSystemTime(now);
        await deterministic(index + 1, () => runAction(yjs, step));
        await deterministic(index + 1, () => runAction(history, step));
      }
      // "Add", then "bc" (one burst), then "d" after the pause.
      expect(yjs.local.undo.undoStackLength).toBe(3);
      expect(history.local.undo.undoStackLength).toBe(3);
    } finally {
      await destroyWorlds(yjs, history);
    }
  });
});
