/**
 * Differential property test: `CompactSceneGraph` over a `CompactDocument`
 * against the production Yjs `SceneGraph`.
 *
 * Random sequences of local edits (structure, components, collections, value
 * sources, text bodies, batches), remote edits from a second peer, partial and
 * full syncs, and undo / redo through the `HistoryManager` run in two lockstep
 * worlds (`_compactWorlds.ts`). After every action both worlds must agree on
 * every read (nodes, child entries with their fractional indices, text
 * bodies) of BOTH peers, on the change journal, on every subscription and
 * lifecycle hook that fired, on the change facts each batch published (kinds
 * and targets) and their source, and on the history depths. The compact
 * server must never refuse a batch the sequences produce.
 *
 * Vanilla `fc.assert(fc.property(...))`, as elsewhere in this package.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { scenario } from './_compactArbitraries';
import {
  clearObservation,
  clock,
  createCompactWorld,
  createYjsWorld,
  deterministic,
  graphState,
  historyState,
  journalState,
  midBatchReads,
  observationState,
  runAction,
  type Action,
  type Edit,
  type World,
} from './_compactWorlds';

function compare(yjs: World, compact: World, context: string): void {
  expect(compact.rejections, `server rejections ${context}`).toEqual([]);
  expect(graphState(compact.local.graph), `local reads ${context}`).toEqual(
    graphState(yjs.local.graph),
  );
  expect(graphState(compact.remote.graph), `remote reads ${context}`).toEqual(
    graphState(yjs.remote.graph),
  );
  expect(journalState(compact.local.graph), `journal ${context}`).toEqual(
    journalState(yjs.local.graph),
  );
  expect(
    observationState(compact.local.observation),
    `local publications ${context}`,
  ).toEqual(observationState(yjs.local.observation));
  expect(
    observationState(compact.remote.observation),
    `remote publications ${context}`,
  ).toEqual(observationState(yjs.remote.observation));
  expect(historyState(compact), `history ${context}`).toEqual(
    historyState(yjs),
  );
  for (const peer of ['local', 'remote'] as const) {
    expect(
      midBatchReads.get(compact[peer].graph),
      `${peer} reads inside batches ${context}`,
    ).toEqual(midBatchReads.get(yjs[peer].graph));
    const versions = (world: World) => {
      const graph = world[peer].graph as unknown as {
        getVersion(): number;
        getStructuralVersion(): number;
        getNonPositionVersion(): number;
      };
      return [
        graph.getVersion(),
        graph.getStructuralVersion(),
        graph.getNonPositionVersion(),
      ];
    };
    expect(versions(compact), `${peer} versions ${context}`).toEqual(
      versions(yjs),
    );
    midBatchReads.get(compact[peer].graph)!.length = 0;
    midBatchReads.get(yjs[peer].graph)!.length = 0;
  }
  expect(compact.rejections, `server rejections ${context}`).toEqual([]);
  for (const world of [yjs, compact]) {
    clearObservation(world.local.observation);
    clearObservation(world.remote.observation);
    journalState(world.remote.graph);
  }
}

/**
 * Documented rule differences: a sequence reaching one stops being compared
 * from that action on (see the engine README's "Compact store" section). One
 * precision difference is compared coarsely instead (`_compactWorlds.ts`
 * `factKey`): a receiving Yjs peer loses track of what a body edit did once a
 * restore re-created the body's carrier.
 *
 * - `edited-then-removed-body`: one entry edited a text body and then removed
 *   the text component. Yjs restores the removed carrier with the edit in it
 *   (its incarnation is the carrier as it was removed); the compact history
 *   also reverts the edit, so undo returns the body the action started from.
 */
function ruleDifference(compact: World, kind: 'undo' | 'redo'): string | null {
  const entry =
    kind === 'undo' ? compact.history.peekUndo() : compact.history.peekRedo();
  if (!entry) return null;
  const edited = new Set<string>();
  const removed = new Set<string>();
  for (const step of entry.steps) {
    if (step.kind === 'text') edited.add(step.entity[1]!);
    if (step.kind === 'property' && step.key === 'text:body')
      removed.add(step.entity[1]!);
  }
  for (const id of edited)
    if (removed.has(id)) return 'edited-then-removed-body';
  return null;
}

const outcomes = { compared: 0, intendedDifference: 0 };

function runScenario(actions: readonly Action[]): void {
  const yjs = createYjsWorld();
  const compact = createCompactWorld();
  for (const world of [yjs, compact])
    for (const peer of [world.local, world.remote])
      midBatchReads.set(peer.graph, []);
  try {
    let now = 1_000_000;
    for (const [index, step] of actions.entries()) {
      if (step.kind !== 'burst') now += 1000;
      if (
        (step.kind === 'undo' || step.kind === 'redo') &&
        ruleDifference(compact, step.kind)
      ) {
        outcomes.intendedDifference += 1;
        return;
      }
      const errors = [yjs, compact].map((world) => {
        clock.now = now;
        return deterministic(index + 1, () => runAction(world, step));
      });
      const context = `after action ${index}: ${JSON.stringify(step)}`;
      expect(errors[1], `error ${context}`).toEqual(errors[0]);
      compare(yjs, compact, context);
    }
    // Everything delivered: both peers converge in both worlds.
    for (const world of [yjs, compact])
      deterministic(actions.length + 1, () => world.sync());
    compare(yjs, compact, 'after the final sync');
    outcomes.compared += 1;
  } finally {
    yjs.destroy();
    compact.destroy();
  }
}

describe('CompactSceneGraph ≡ SceneGraph (differential)', () => {
  it('agrees on reads, facts, journals, subscriptions, hooks and history for random sequences', () => {
    fc.assert(
      fc.property(scenario, (actions) => runScenario(actions)),
      { numRuns: 300 },
    );
    // The documented differences are rare; nearly every run compares fully.
    expect(outcomes.compared).toBeGreaterThan(outcomes.intendedDifference * 10);
  }, 600_000);
});

describe('pinned counterexamples', () => {
  // One undo entry whose writes leave nothing: undo passes over it and takes
  // back the layer, on both stores. Found by the property above.
  it.each<{ name: string; set: Edit; clear: Edit }>([
    {
      name: 'theme override',
      set: { kind: 'themeOverride', target: 0, mode: 'm1' },
      clear: { kind: 'themeOverride', target: 0, mode: null },
    },
    {
      name: 'value source',
      set: { kind: 'valueSource', target: 0, path: 'a' },
      clear: { kind: 'valueSource', target: 0, path: null },
    },
  ])('undoes past a $name set and cleared in one entry', ({ set, clear }) => {
    const add: Action = {
      kind: 'local',
      edit: {
        kind: 'add',
        id: '0',
        type: 'rect',
        parent: null,
        index: null,
        fill: false,
      },
    };
    runScenario([
      add,
      { kind: 'sync' },
      { kind: 'local', edit: set },
      { kind: 'burst', edit: clear },
      { kind: 'undo' },
      { kind: 'redo' },
      { kind: 'sync' },
      { kind: 'undo' },
    ]);
  });
});

describe('differential harness sanity', () => {
  it('builds, edits, undoes and syncs a scene in both worlds', () => {
    const steps: Action[] = [
      {
        kind: 'local',
        edit: {
          kind: 'add',
          id: '1',
          type: 'frame',
          parent: null,
          index: null,
          fill: true,
        },
      },
      {
        kind: 'local',
        edit: {
          kind: 'add',
          id: '2',
          type: 'text',
          parent: 0,
          index: null,
          fill: false,
        },
      },
      { kind: 'local', edit: { kind: 'text', target: 1, text: 'hello' } },
      { kind: 'local', edit: { kind: 'position', target: 0, x: 40, y: null } },
      {
        kind: 'remote',
        edit: {
          kind: 'add',
          id: '3',
          type: 'rect',
          parent: null,
          index: null,
          fill: true,
        },
      },
      { kind: 'deliverRemote' },
      { kind: 'undo' },
      { kind: 'sync' },
      { kind: 'redo' },
      { kind: 'local', edit: { kind: 'remove', target: 0 } },
      { kind: 'undo' },
    ];
    runScenario(steps);
  });
});
