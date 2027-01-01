/**
 * Differential property test: the history manager against `Y.UndoManager`.
 *
 * Random action sequences: atomic and coalesced writes over nodes,
 * collections, text bodies, pages, Token Sets and Tokens, rolled-back
 * actions, editing-session effects, interleaved remote edits with explicit
 * sync windows, undo and redo: run in two lockstep worlds (see
 * `_historyWorlds.ts`). In one `Y.UndoManager` performs undo (the oracle of
 * the behaviour production had before the history manager took over); in
 * the other the manager performs it, as in production. After every action
 * both documents, their history depths and labels must agree.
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
  runInBoth,
  destroyWorlds,
  deterministic,
  documentState,
  historyState,
  runAction,
  type Action,
} from './_historyWorlds';

const outcomes = { compared: 0, intendedDifference: 0 };

const bold = (on: boolean) =>
  ({ kind: 'textBold', target: 'n2', bold: on }) as const;

/**
 * Run one sequence in both worlds, comparing after every action. A sequence
 * reaching a documented, intended rule difference (see
 * `history-semantics.test.ts`) stops being compared
 * from that action on: the two histories have deliberately parted.
 */
async function runScenario(actions: readonly Action[]): Promise<void> {
  const { yjs, history } = await createWorlds();
  try {
    let now = 1_000_000;
    for (const [index, action] of actions.entries()) {
      now += action.kind === 'wait' ? action.ms : 10;
      vi.setSystemTime(now);
      const { ruleDifference } = await runInBoth(
        yjs,
        history,
        action,
        index + 1,
      );
      if (ruleDifference || yjs.yjsDefect.current !== null) {
        outcomes.intendedDifference += 1;
        return;
      }
      const context = `after action ${index}: ${JSON.stringify(action)}`;
      expect(documentState(history.local), context).toEqual(
        documentState(yjs.local),
      );
      expect(historyState(history.local), context).toEqual(
        historyState(yjs.local),
      );
    }
    outcomes.compared += 1;
  } finally {
    await destroyWorlds(yjs, history);
  }
}

describe('HistoryManager ≡ Y.UndoManager (differential)', () => {
  it('produces the same document after random action / undo / redo / remote sequences', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(action, { minLength: 1, maxLength: 30 }),
        (actions) => runScenario(actions),
      ),
      {
        numRuns: 1000,
        examples: [
          // Both bold the same words; what one takes back leaves the other's.
          [
            [
              { kind: 'remote', edit: bold(true) },
              { kind: 'atomic', edits: [bold(true), bold(false)] },
              { kind: 'pull' },
              { kind: 'undo' },
            ],
          ],
        ],
      },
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

  it('keeps older Undo history when compensating text beside a peer move, and consumes a move the peer replaced', async () => {
    const { yjs, history } = await createWorlds();
    try {
      const steps: readonly Action[] = [
        {
          kind: 'local',
          edit: { kind: 'rename', target: 'n3', name: 'Earlier' },
        },
        {
          kind: 'atomic',
          edits: [
            { kind: 'textSet', target: 'n2', text: 'a' },
            { kind: 'move', target: 'n2', x: 1 },
          ],
        },
        { kind: 'remote', edit: { kind: 'move', target: 'n2', x: 2 } },
        { kind: 'pull' },
        { kind: 'undo' },
        { kind: 'redo' },
        { kind: 'local', edit: { kind: 'move', target: 'n2', x: 3 } },
        { kind: 'remote', edit: { kind: 'move', target: 'n2', x: 4 } },
        { kind: 'pull' },
        { kind: 'undo' },
      ];
      for (const [index, step] of steps.entries()) {
        vi.setSystemTime(1_000_000 + (index + 1) * 10);
        const { ruleDifference } = await runInBoth(
          yjs,
          history,
          step,
          index + 1,
        );
        expect(yjs.yjsDefect.current).toBeNull();
        const context = `after action ${index}: ${step.kind}`;
        if (index === steps.length - 1) {
          // The peer replaced the local move, so history consumes that entry
          // as its own step; the oracle reaches past it into the Batch.
          expect(ruleDifference, context).toBe(true);
          const graph = history.local.getPages()[0]!.sceneGraph;
          expect(graph.getNode('n3')?.name, context).toBe('Earlier');
          expect(graph.getNode('n2')?.components.transform.x, context).toBe(4);
          expect(graph.readTextBody('n2'), context).toMatchObject({
            content: [{ content: [{ text: 'a' }] }],
          });
          expect(history.local.undo.undoStackLength, context).toBe(2);
          expect(history.local.undo.peekUndoLabel(), context).toBe('Batch');
          continue;
        }
        expect(ruleDifference).toBe(false);
        expect(documentState(history.local), context).toEqual(
          documentState(yjs.local),
        );
        expect(historyState(history.local), context).toEqual(
          historyState(yjs.local),
        );
        if (step.kind !== 'undo' && step.kind !== 'redo') continue;
        for (const world of [history, yjs]) {
          const graph = world.local.getPages()[0]!.sceneGraph;
          expect(graph.getNode('n3')?.name, context).toBe('Earlier');
          expect(graph.getNode('n2')?.components.transform.x, context).toBe(2);
          expect(graph.readTextBody('n2'), context).toMatchObject({
            content: [
              { content: [{ text: step.kind === 'undo' ? 'hello' : 'a' }] },
            ],
          });
          expect(historyState(world.local), context).toEqual(
            step.kind === 'undo'
              ? {
                  undo: 1,
                  canRedo: true,
                  undoLabel: 'rename',
                  redoLabel: 'Batch',
                }
              : {
                  undo: 2,
                  canRedo: false,
                  undoLabel: 'Batch',
                  redoLabel: undefined,
                },
          );
        }
      }
    } finally {
      await destroyWorlds(yjs, history);
    }
  });

  it('recognises a consumed entry when the oracle skips past it to an empty stack', async () => {
    const { yjs, history } = await createWorlds();
    try {
      const steps: readonly Action[] = [
        { kind: 'remote', edit: { kind: 'editFill', target: 'n3', color: 1 } },
        { kind: 'local', edit: { kind: 'editFill', target: 'n3', color: 2 } },
        { kind: 'pull' },
        { kind: 'undo' },
      ];
      for (const [index, step] of steps.entries()) {
        vi.setSystemTime(1_000_000 + (index + 1) * 10);
        const { ruleDifference } = await runInBoth(
          yjs,
          history,
          step,
          index + 1,
        );
        expect(yjs.yjsDefect.current).toBeNull();
        const context = `after action ${index}: ${step.kind}`;
        expect(documentState(history.local), context).toEqual(
          documentState(yjs.local),
        );
        if (step.kind !== 'undo') {
          expect(ruleDifference, context).toBe(false);
          continue;
        }
        // The peer's newer fill replaced the local one. History consumes that
        // entry as its own step (redo gives it back); the oracle drops it and,
        // with nothing older to reach, empties its stack.
        expect(ruleDifference, context).toBe(true);
        expect(historyState(history.local), context).toEqual({
          undo: 0,
          canRedo: true,
          undoLabel: undefined,
          redoLabel: 'editFill',
        });
        expect(historyState(yjs.local), context).toEqual({
          undo: 0,
          canRedo: false,
          undoLabel: undefined,
          redoLabel: undefined,
        });
      }
    } finally {
      await destroyWorlds(yjs, history);
    }
  });

  it('rolls back only the failed action when nothing it wrote survives', async () => {
    await runScenario([
      { kind: 'local', edit: { kind: 'editFill', target: 'n0', color: 1 } },
      {
        kind: 'failing',
        edits: [
          { kind: 'addPage', id: 'p2' },
          { kind: 'removePage', id: 'p2' },
        ],
      },
      { kind: 'undo' },
    ]);
  });

  it('runs both histories on the same clock (coalescing follows it)', async () => {
    const { yjs, history } = await createWorlds();
    try {
      const steps: Action[] = [
        { kind: 'local', edit: { kind: 'addText', id: 'n4', text: 'a' } },
        {
          kind: 'raw',
          edit: { kind: 'type', target: 'n4', chars: 'b', at: 9 },
        },
        {
          kind: 'raw',
          edit: { kind: 'type', target: 'n4', chars: 'c', at: 9 },
        },
        { kind: 'wait', ms: 700 },
        {
          kind: 'raw',
          edit: { kind: 'type', target: 'n4', chars: 'd', at: 9 },
        },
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
