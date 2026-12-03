/**
 * Where the history manager deliberately differs from `Y.UndoManager`.
 *
 * The differential property test proves the two produce the same document
 * everywhere else; these are the exceptions, each pinned in both worlds.
 *
 * Rule differences (the manager judges the store's STATE — "the store still
 * holds what this step left" — where Yjs judges item HISTORY), recognised by
 * `runInBoth` predicting the manager's decision before the oracle acts:
 *  1. a peer wrote the same value we wrote;
 *  2. an undo had restored a peer's value, and a deeper undo meets it;
 *  3. an entity id was re-created and that re-creation undone.
 *
 * Yjs defects the manager does not reproduce:
 *  4. undoing a delete after a peer wrote into the deleted node restores the
 *     node WITHOUT the keys the peer touched;
 *  5. undoing (or rolling back) an entry that edited a node and then deleted
 *     it anchors the restored value to the deleted incarnation, so after the
 *     next sync every replica loses it;
 *  6. undoing a text edit whose node was since removed and restored (a
 *     rolled-back or undone removal) leaves the edit in the body: the restored carrier
 *     is a new incarnation the edit's log entry is not part of.
 */
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

import {
  destroyWorlds,
  documentState,
  runInBoth,
  createWorlds,
  type Action,
  type World,
} from './invariants/_historyWorlds';

async function play(steps: readonly Action[]) {
  const worlds = await createWorlds();
  let now = 3_000_000;
  let ruleDifferences = 0;
  for (const [index, step] of steps.entries()) {
    now += 10;
    vi.setSystemTime(now);
    const { ruleDifference } = await runInBoth(
      worlds.yjs,
      worlds.history,
      step,
      index + 1,
    );
    if (ruleDifference) ruleDifferences += 1;
  }
  return { ...worlds, ruleDifferences };
}

function transform(world: World, id: string) {
  return world.local.getPages()[0]!.sceneGraph.getNode(id)?.components
    .transform;
}

const move = (target: 'n0' | 'n2', x: number): Action => ({
  kind: 'local',
  edit: { kind: 'move', target, x },
});
const peerMove = (target: 'n0' | 'n2', x: number): Action => ({
  kind: 'remote',
  edit: { kind: 'move', target, x },
});

describe('HistoryManager: intended differences from Y.UndoManager', () => {
  it('1. a peer storing the value we wrote does not make our undo dead', async () => {
    const { yjs, history, ruleDifferences } = await play([
      move('n0', 5),
      { kind: 'push' },
      peerMove('n0', 5),
      { kind: 'pull' },
      { kind: 'undo' },
    ]);
    try {
      // Yjs: the peer's item blocks the undo, the entry is dropped as dead
      // and nothing else is left to undo.
      expect(transform(yjs, 'n0')?.x).toBe(5);
      // History: the value is still the one we wrote, so it reverts.
      expect(transform(history, 'n0')?.x).toBe(10);
      expect(ruleDifferences).toBe(1);
    } finally {
      await destroyWorlds(yjs, history);
    }
  });

  it('2. a peer value restored by our own undo is not overwritten by a deeper undo', async () => {
    const { yjs, history, ruleDifferences } = await play([
      move('n0', 1),
      { kind: 'push' },
      peerMove('n0', 7),
      { kind: 'pull' },
      move('n0', 2),
      { kind: 'undo' },
      { kind: 'undo' },
    ]);
    try {
      // First undo: both restore the peer's 7. Second undo: Yjs treats the
      // restored 7 as its own and writes our original 10 over it.
      expect(transform(yjs, 'n0')?.x).toBe(10);
      // History: 7 is not what our first move left, so it stays (theirs
      // wins); the entry is dead and nothing older is left to undo.
      expect(transform(history, 'n0')?.x).toBe(7);
      expect(ruleDifferences).toBe(1);
    } finally {
      await destroyWorlds(yjs, history);
    }
  });

  it('3. an id re-created and undone does not block restoring the original', async () => {
    const { yjs, history, ruleDifferences } = await play([
      { kind: 'local', edit: { kind: 'remove', target: 'n2' } },
      // A tracked write outside an action: its own entry.
      { kind: 'raw', edit: { kind: 'addText', id: 'n2', text: 'again' } },
      { kind: 'undo' },
      // An action that writes nothing still settles (and clears) redo.
      { kind: 'local', edit: { kind: 'renamePage', id: 'p2', name: 'x' } },
      { kind: 'undo' },
    ]);
    try {
      expect(transform(yjs, 'n2')).toBeUndefined();
      expect(transform(history, 'n2')?.x).toBe(5);
      expect(
        history.local.getPages()[0]!.sceneGraph.readTextBody('n2'),
      ).toMatchObject({ content: [{ content: [{ text: 'hello' }] }] });
      expect(ruleDifferences).toBe(1);
    } finally {
      await destroyWorlds(yjs, history);
    }
  });

  it('4. undoing a delete restores the node exactly, despite a peer writing into it meanwhile', async () => {
    const { yjs, history } = await play([
      peerMove('n2', 99),
      { kind: 'local', edit: { kind: 'remove', target: 'n2' } },
      { kind: 'pull' },
      { kind: 'undo' },
    ]);
    try {
      // Yjs restores the node but refuses every key the peer touched: the
      // node is left without `transform:x`.
      expect(transform(yjs, 'n2')).toBeDefined();
      expect(transform(yjs, 'n2')?.x).toBeUndefined();
      // History restores the node as it was deleted. (The peer's write into a
      // deleted node is lost either way — the compact store rejects it.)
      expect(transform(history, 'n2')?.x).toBe(5);
      expect(yjs.yjsDefect.current).toBe(
        'undo restored an entity a peer wrote into',
      );
    } finally {
      await destroyWorlds(yjs, history);
    }
  });

  it('5. undoing edit-then-delete converges on every replica', async () => {
    for (const undo of ['undo', 'rollback'] as const) {
      const edits = [
        { kind: 'move' as const, target: 'n0' as const, x: 1 },
        { kind: 'remove' as const, target: 'n0' as const },
      ];
      const steps: Action[] =
        undo === 'undo'
          ? [{ kind: 'atomic', edits }, { kind: 'undo' }, { kind: 'push' }, { kind: 'pull' }]
          : [{ kind: 'failing', edits }, { kind: 'push' }, { kind: 'pull' }];
      const { yjs, history } = await play(steps);
      try {
        // Yjs: the restored x=10 was anchored to the deleted incarnation;
        // after one round trip it is gone on both peers.
        expect(transform(yjs, 'n0')?.x, undo).toBeUndefined();
        expect(transform(yjs, 'n0')?.y, undo).toBe(10);
        // History: restored into the live incarnation, and converged.
        expect(transform(history, 'n0')?.x, undo).toBe(10);
        expect(documentState(history.remote)).toEqual(
          documentState(history.local),
        );
        expect(yjs.yjsDefect.current, undo).toBe(
          'undo anchored a value to a removed incarnation',
        );
      } finally {
        await destroyWorlds(yjs, history);
      }
    }
  });

  it('6. undoing a text edit reaches the body a restored removal brought back', async () => {
    const bold: Action = {
      kind: 'local',
      edit: { kind: 'textBold', target: 'n2', bold: true },
    };
    const remove = { kind: 'remove' as const, target: 'n2' as const };
    const cases: Record<string, Action[]> = {
      rollback: [bold, { kind: 'failing', edits: [remove] }, { kind: 'undo' }],
      undo: [
        bold,
        { kind: 'local', edit: remove },
        { kind: 'undo' },
        { kind: 'undo' },
      ],
    };
    const marks = (world: World) =>
      JSON.stringify(
        world.local.getPages()[0]!.sceneGraph.readTextBody('n2'),
      ).includes('"value":700');
    for (const [restore, steps] of Object.entries(cases)) {
      const { yjs, history } = await play(steps);
      try {
        // Yjs: the bold stays, its log entry belongs to the removed carrier.
        expect(marks(yjs), restore).toBe(true);
        // History: the bold is undone on the live body.
        expect(marks(history), restore).toBe(false);
        expect(yjs.yjsDefect.current, restore).toBe(
          'undo could not reach a restored text body',
        );
      } finally {
        await destroyWorlds(yjs, history);
      }
    }
  });
});
