/**
 * `Undo.nextMove` against the undo it describes: over random sequences of
 * local moves, other edits, remote edits, undo and redo, whatever it says the
 * next undo or redo will do is exactly what that one then does to the
 * document, and nothing else changes.
 */
import { expect, it, vi } from 'vitest';

// Installed before any import, as in `history-differential.invariants.test.ts`.
vi.hoisted(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
});

import fc from 'fast-check';
import type { WorkspaceDoc } from '../../../src';
import { action } from './_historyArbitraries';
import {
  ALL_IDS,
  createWorlds,
  destroyWorlds,
  deterministic,
  documentState,
  runAction,
  type Action,
  type Edit,
} from './_historyWorlds';

const move: fc.Arbitrary<Edit> = fc.record({
  kind: fc.constant('move' as const),
  target: fc.constantFrom(...ALL_IDS),
  // Few values, so writes often restore or repeat an earlier position.
  x: fc.integer({ min: 1, max: 6 }),
});

/** The shared mix of actions, with moves on both sides made common. */
const moveHeavyAction: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: action, weight: 4 },
  {
    arbitrary: fc.record({
      kind: fc.constant('atomic' as const),
      edits: fc.array(move, { minLength: 1, maxLength: 4 }),
    }),
    weight: 5,
  },
  {
    arbitrary: fc.record({ kind: fc.constant('remote' as const), edit: move }),
    weight: 2,
  },
  { arbitrary: fc.constant({ kind: 'pull' as const }), weight: 2 },
  { arbitrary: fc.constant({ kind: 'undo' as const }), weight: 5 },
  { arbitrary: fc.constant({ kind: 'redo' as const }), weight: 3 },
);

/** `documentState` with the given nodes at the given positions. */
function movedState(
  doc: WorkspaceDoc,
  moved: ReadonlyMap<string, { readonly x?: number; readonly y?: number }>,
): unknown {
  const state = documentState(doc) as {
    pages: {
      nodes: { id: string; components: { transform: object } }[];
    }[];
  };
  for (const page of state.pages)
    for (const node of page.nodes)
      Object.assign(node.components.transform, moved.get(node.id));
  return state;
}

it('describes exactly what the next undo or redo then does', async () => {
  let described = 0;
  await fc.assert(
    fc.asyncProperty(
      fc.array(moveHeavyAction, { minLength: 3, maxLength: 30 }),
      async (actions) => {
        const { yjs, history: world } = await createWorlds();
        try {
          let now = 1_000_000;
          for (const [index, next] of actions.entries()) {
            now += next.kind === 'wait' ? next.ms : 10;
            vi.setSystemTime(now);
            const moved =
              next.kind === 'undo' || next.kind === 'redo'
                ? world.local.undo.nextMove(next.kind)
                : null;
            const expected = moved && movedState(world.local, moved);
            await deterministic(index + 1, () => runAction(world, next));
            if (!expected) continue;
            described += 1;
            expect(
              documentState(world.local),
              `after action ${index}: ${JSON.stringify(next)}`,
            ).toEqual(expected);
          }
        } finally {
          await destroyWorlds(yjs, world);
        }
      },
    ),
    { numRuns: 500 },
  );
  expect(described).toBeGreaterThan(500);
}, 300_000);
