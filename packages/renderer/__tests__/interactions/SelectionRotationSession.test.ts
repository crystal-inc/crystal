import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  WorldTransformCache,
  affineBoxCenter,
  mapAffinePoint,
  type Point,
} from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { PresenceProvider } from '../../src/core/PresenceProvider';
import {
  SelectionRotationSession,
  type RotationStart,
} from '../../src/interactions/SelectionRotationSession';
import {
  selectionScopeBoxes,
  type SelectionScopeBox,
} from '../../src/rendering/helpers/selectionScopeBoxes';

type Graph = ReturnType<typeof createStandaloneSceneGraph>;

const NO_PRESENCE: PresenceProvider = {
  getLocalPresence: () => null,
  getRemotePresences: () => new Map(),
  setLocalPresence: () => {},
  subscribe: () => () => {},
} as unknown as PresenceProvider;

function addRect(
  graph: Graph,
  id: string,
  x: number,
  parentId: string | null = null,
): void {
  graph.addNode(
    {
      ...createNode('rect', {
        transform: { x, y: 20, width: 80, height: 40, rotation: 0 },
      }),
      id,
    },
    parentId,
  );
}

function addFrame(graph: Graph, id: string, x: number): void {
  graph.addNode({
    ...createNode('frame', {
      transform: { x, y: 50, width: 600, height: 400, rotation: 0 },
    }),
    id,
  });
}

function seedGraph(): Graph {
  const graph = createStandaloneSceneGraph();
  addRect(graph, 'a', 10);
  addRect(graph, 'b', 150);
  addRect(graph, 'c', 290);
  addRect(graph, 'd', 430);
  return graph;
}

function boxesFor(
  graph: Graph,
  ids: readonly string[],
): readonly SelectionScopeBox[] {
  return selectionScopeBoxes({
    selectedIds: new Set([...ids].sort()),
    graph,
    presence: NO_PRESENCE,
    worldTransformCache: new WorldTransformCache(),
  });
}

function expectPointClose(actual: Point, expected: Point, precision = 9): void {
  expect(actual.x).toBeCloseTo(expected.x, precision);
  expect(actual.y).toBeCloseTo(expected.y, precision);
}

function shiftedBoxes(
  boxes: readonly SelectionScopeBox[],
  dx: number,
): readonly SelectionScopeBox[] {
  return boxes.map((entry) => ({
    ...entry,
    box: { ...entry.box, x: entry.box.x + dx },
  }));
}

function withParentWorldTx(
  entry: SelectionScopeBox,
  tx: number,
): SelectionScopeBox {
  return {
    ...entry,
    scope: {
      ...entry.scope,
      parentWorld: { ...entry.scope.parentWorld, tx },
    },
  };
}

interface MembershipDriver {
  readonly session: SelectionRotationSession;
  readonly graph: Graph;
  previousIds: readonly string[] | null;
  current: RotationStart | null;
  lastPublished: RotationStart | null;
}

function canonicalIds(ids: readonly string[]): readonly string[] {
  return [...ids].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

function sameIds(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => id === right[index])
  );
}

/**
 * The deterministic examples and the generated sequence use this one transition
 * driver. It deliberately derives the model key independently of the production
 * class while keeping all model transitions in one place.
 */
function observeMembership(
  driver: MembershipDriver,
  ids: readonly string[],
): RotationStart | null {
  const canonical = canonicalIds(ids);
  const changed =
    driver.previousIds !== null && !sameIds(canonical, driver.previousIds);
  const oldStart = driver.lastPublished;

  driver.session.observeSelection(driver.graph, new Set(ids));
  const boxes = boxesFor(driver.graph, ids);

  if (boxes.length === 0) {
    expect(driver.session.beginRotation(boxes, 0)).toBeNull();
    if (changed) driver.current = null;
    driver.previousIds = canonical;
    return null;
  }

  const start = driver.session.beginRotation(boxes, 0);
  expect(start).not.toBeNull();
  if (!start) return null;

  if (!changed && driver.current) {
    expect(start.epoch).toBe(driver.current.epoch);
    expect(start.placements).toEqual(driver.current.placements);
  } else if (oldStart && changed) {
    expect(start.epoch).toBeGreaterThan(oldStart.epoch);

    // A commit from before the membership edge cannot poison the new epoch.
    const oldReceipt = driver.session.prepareRotationCommit(
      oldStart.commitToken,
      oldStart.placements.map(({ scope }) => scope),
      new Map(),
    );
    if (oldReceipt) {
      driver.session.commitRotation(
        oldReceipt,
        oldStart.placements.map(({ scope }) => scope),
      );
    }
    expect(driver.session.beginRotation(boxes, 0)).toEqual(start);
  }

  // Two begins with no intervening invalidation must expose the same pivot set.
  expect(driver.session.beginRotation(boxes, 0)).toEqual(start);
  driver.previousIds = canonical;
  driver.current = start;
  driver.lastPublished = start;
  return start;
}

describe('SelectionRotationSession', () => {
  it('captures no pivot until the first rotate', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));

    // Geometry changes after observation but before the first rotate. A pivot
    // captured eagerly by observeSelection would still describe the old box.
    graph.updateComponent('b', 'transform', { x: 310 });
    const scopeBoxes = boxesFor(graph, ['a', 'b']);
    const start = session.beginRotation(scopeBoxes, 0)!;
    const expectedWorld = affineBoxCenter(scopeBoxes[0]!.box);

    expectPointClose(
      mapAffinePoint(
        scopeBoxes[0]!.scope.parentWorld,
        start.placements[0]!.pivot,
      ),
      expectedWorld,
      9,
    );
    expectPointClose(start.anchorWorldPivot, expectedWorld, 9);
  });

  it('three rotations reuse one pivot set', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    const commit = (
      start: RotationStart,
      patches: ReadonlyMap<
        string,
        { readonly x: number; readonly rotation: number }
      >,
    ): RotationStart => {
      const receipt = session.prepareRotationCommit(
        start.commitToken,
        start.placements.map(({ scope }) => scope),
        patches,
      )!;
      for (const [id, patch] of patches) {
        graph.updateComponent(id, 'transform', patch);
      }
      const committedBoxes = boxesFor(graph, ['a', 'b']);
      session.commitRotation(
        receipt,
        committedBoxes.map(({ scope }) => scope),
      );
      return session.beginRotation(committedBoxes, 0)!;
    };

    const second = commit(
      first,
      new Map([
        ['a', { x: 90, rotation: 15 }],
        ['b', { x: 210, rotation: 15 }],
      ]),
    );
    const third = commit(
      second,
      new Map([
        ['a', { x: 110, rotation: 25 }],
        ['b', { x: 230, rotation: 25 }],
      ]),
    );

    expect(second.epoch).toBe(first.epoch);
    expect(third.epoch).toBe(first.epoch);
    expect(
      [second, third].map((start) =>
        start.placements.map(({ pivot }) => pivot),
      ),
    ).toEqual([
      first.placements.map(({ pivot }) => pivot),
      first.placements.map(({ pivot }) => pivot),
    ]);
    expect(second.anchorWorldPivot).toEqual(first.anchorWorldPivot);
    expect(third.anchorWorldPivot).toEqual(first.anchorWorldPivot);
  });

  it('deselect/reselect does reset', () => {
    const driver: MembershipDriver = {
      session: new SelectionRotationSession(),
      graph: seedGraph(),
      previousIds: null,
      current: null,
      lastPublished: null,
    };
    const before = observeMembership(driver, ['a', 'b'])!;
    observeMembership(driver, []);
    const after = observeMembership(driver, ['b', 'a'])!;

    expect(after.epoch).toBeGreaterThan(before.epoch);
  });

  it('starts a new epoch for A,B -> A -> A,B', () => {
    const driver: MembershipDriver = {
      session: new SelectionRotationSession(),
      graph: seedGraph(),
      previousIds: null,
      current: null,
      lastPublished: null,
    };
    const before = observeMembership(driver, ['a', 'b'])!;
    observeMembership(driver, ['a']);
    const after = observeMembership(driver, ['a', 'b'])!;

    expect(after.epoch).toBeGreaterThan(before.epoch);
  });

  it('selection Set order does not reset', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    const boxes = boxesFor(graph, ['a', 'b']);
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxes, 0)!;

    session.observeSelection(graph, new Set(['b', 'a']));
    const second = session.beginRotation(boxes, 0)!;

    expect(second).toEqual(first);
  });

  it('detects changed members in the same Set without resetting for order alone', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    const selected = new Set(['a', 'b']);
    const initialBoxes = boxesFor(graph, ['a', 'b']);
    session.observeSelection(graph, selected);
    const initial = session.beginRotation(initialBoxes, 0)!;

    selected.delete('a');
    selected.add('a');
    session.observeSelection(graph, selected);
    expect(session.beginRotation(initialBoxes, 0)).toEqual(initial);

    selected.delete('a');
    selected.add('c');
    session.observeSelection(graph, selected);
    const changed = session.beginRotation(boxesFor(graph, ['b', 'c']), 0)!;
    expect(changed.epoch).toBeGreaterThan(initial.epoch);
    expect(
      changed.placements.flatMap(({ scope }) =>
        scope.members.map(({ id }) => id),
      ),
    ).toEqual(['b', 'c']);

    selected.delete('c');
    selected.add('a');
    session.observeSelection(graph, selected);
    expect(session.beginRotation(initialBoxes, 0)!.epoch).toBeGreaterThan(
      changed.epoch,
    );
    session.destroy();
  });

  it('distinguishes selection IDs that collide under delimiter joining', () => {
    const graph = seedGraph();
    addRect(graph, 'a\u0000b', 570);
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a\u0000b']));
    const before = session.beginRotation(boxesFor(graph, ['a\u0000b']), 0)!;

    session.observeSelection(graph, new Set(['a', 'b']));
    const after = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    expect(after.epoch).toBeGreaterThan(before.epoch);
  });

  it('distinguishes delimiter-containing scope identities', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'p', 100);
    addFrame(graph, 'p\u0000m', 900);
    addRect(graph, 'm\u0000x', 20, 'p');
    addRect(graph, 'x', 40, 'p\u0000m');
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['m\u0000x', 'x']));

    const start = session.beginRotation(boxesFor(graph, ['m\u0000x', 'x']), 0);

    expect(start).not.toBeNull();
    expect(start!.placements).toHaveLength(2);
  });

  it('membership and parent topology changes reset', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    session.observeSelection(graph, new Set(['a']));
    session.beginRotation(boxesFor(graph, ['a']), 0);
    session.observeSelection(graph, new Set(['a', 'b']));
    const afterMembership = session.beginRotation(
      boxesFor(graph, ['a', 'b']),
      0,
    )!;
    expect(afterMembership.epoch).toBeGreaterThan(first.epoch);

    const nested = createStandaloneSceneGraph();
    addFrame(nested, 'f', 200);
    addRect(nested, 'a', 20, 'f');
    const nestedSession = new SelectionRotationSession();
    nestedSession.observeSelection(nested, new Set(['a']));
    const [nestedBox] = boxesFor(nested, ['a']);
    const beforeParent = nestedSession.beginRotation([nestedBox!], 0)!;
    const changedParentWorld = withParentWorldTx(
      nestedBox!,
      nestedBox!.scope.parentWorld.tx + 125,
    );
    const afterParent = nestedSession.beginRotation([changedParentWorld], 0)!;
    expect(afterParent.placements[0]!.pivot.x).toBeCloseTo(
      beforeParent.placements[0]!.pivot.x - 125,
      9,
    );

    addFrame(nested, 'g', 800);
    addRect(nested, 'b', 180, 'f');
    nestedSession.observeSelection(nested, new Set(['a', 'b']));
    const beforeTopology = nestedSession.beginRotation(
      boxesFor(nested, ['a', 'b']),
      0,
    )!;
    expect(beforeTopology.placements).toHaveLength(1);
    nested.moveNode('b', 'g');
    const afterTopology = nestedSession.beginRotation(
      boxesFor(nested, ['a', 'b']),
      0,
    )!;
    expect(afterTopology.epoch).toBeGreaterThan(beforeTopology.epoch);
    expect(afterTopology.placements).toHaveLength(2);
  });

  it('fill and name edits preserve', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    graph.updateNode('a', { name: 'Renamed without geometry' });
    graph.updateCollectionItem(
      'b',
      'fills',
      graph.getNode('b')!.components.fills!.fills[0]!.referenceId!,
      { opacity: 0.37 },
    );
    const second = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    expect(second).toEqual(first);
  });

  it.each([
    ['x', 77],
    ['y', 88],
    ['width', 120],
    ['height', 90],
    ['rotation', 30],
    ['skew', 12],
    ['flipHorizontal', true],
  ] as const)(
    'invalidates when member transform.%s changes',
    (field, value) => {
      const graph = seedGraph();
      const session = new SelectionRotationSession();
      session.observeSelection(graph, new Set(['a', 'b']));
      session.beginRotation(boxesFor(graph, ['a', 'b']), 0);

      graph.updateComponent('a', 'transform', { [field]: value });
      const shifted = shiftedBoxes(boxesFor(graph, ['a', 'b']), 123);
      const next = session.beginRotation(shifted, 0)!;

      expectPointClose(
        mapAffinePoint(
          shifted[0]!.scope.parentWorld,
          next.placements[0]!.pivot,
        ),
        affineBoxCenter(shifted[0]!.box),
      );
    },
  );

  it('move resize scale flip panel transform ancestor transform undo and redo reset', () => {
    // The session sees committed geometry, independent of whether it came from
    // canvas interaction, panel editing, undo/redo, or a remote update.
    const operations = [
      ['move', { x: 77 }],
      ['resize', { width: 120 }],
      ['scale', { width: 140, height: 70 }],
      ['flip', { flipHorizontal: true }],
      ['panel transform', { rotation: 31 }],
      ['undo', { x: -43 }],
      ['redo', { y: 91 }],
      ['remote transform', { skew: 18 }],
    ] as const;

    for (const [_operation, patch] of operations) {
      const graph = seedGraph();
      const session = new SelectionRotationSession();
      session.observeSelection(graph, new Set(['a', 'b']));
      const first = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

      graph.updateComponent('a', 'transform', patch);
      const current = shiftedBoxes(boxesFor(graph, ['a', 'b']), 137);
      const next = session.beginRotation(current, 0)!;

      expect(next.placements[0]!.pivot, _operation).not.toEqual(
        first.placements[0]!.pivot,
      );
      expectPointClose(
        mapAffinePoint(
          current[0]!.scope.parentWorld,
          next.placements[0]!.pivot,
        ),
        affineBoxCenter(current[0]!.box),
      );
    }

    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'parent', 200);
    addRect(graph, 'a', 20, 'parent');
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a']));
    const first = session.beginRotation(boxesFor(graph, ['a']), 0)!;
    graph.updateComponent('parent', 'transform', { x: 388, rotation: 23 });
    const current = shiftedBoxes(boxesFor(graph, ['a']), 137);
    const next = session.beginRotation(current, 0)!;

    expect(next.placements[0]!.pivot, 'ancestor transform').not.toEqual(
      first.placements[0]!.pivot,
    );
    expectPointClose(next.anchorWorldPivot, affineBoxCenter(current[0]!.box));
  });

  it('cancel and no-op preserve', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const boxes = boxesFor(graph, ['a', 'b']);
    const first = session.beginRotation(boxes, 0)!;

    // A cancelled gesture never prepares or publishes a receipt.
    const afterCancel = session.beginRotation(shiftedBoxes(boxes, 80), 0)!;
    expect(afterCancel.placements).toEqual(first.placements);

    const receipt = session.prepareRotationCommit(
      afterCancel.commitToken,
      afterCancel.placements.map(({ scope }) => scope),
      new Map(),
    )!;
    session.commitRotation(
      receipt,
      boxes.map(({ scope }) => scope),
    );
    const afterNoOp = session.beginRotation(shiftedBoxes(boxes, 160), 0)!;

    expect(afterNoOp.placements).toEqual(first.placements);
  });

  it.each([
    ['a', 2],
    ['b', 0.25],
    ['c', 0.5],
    ['d', 1.5],
    ['tx', 100],
    ['ty', 90],
  ] as const)('invalidates when parentWorld.%s changes', (field, value) => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a']));
    const boxes = boxesFor(graph, ['a']);
    session.beginRotation(boxes, 0);
    const shifted = shiftedBoxes(boxes, 123).map((entry) => ({
      ...entry,
      scope: {
        ...entry.scope,
        parentWorld: { ...entry.scope.parentWorld, [field]: value },
      },
    }));

    const next = session.beginRotation(shifted, 0)!;

    expectPointClose(next.anchorWorldPivot, affineBoxCenter(shifted[0]!.box));
  });

  it('ignores member tuple order while preserving the scope pivot', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const boxes = boxesFor(graph, ['a', 'b']);
    const first = session.beginRotation(boxes, 0)!;
    const reordered = shiftedBoxes(boxes, 170).map((entry) => ({
      ...entry,
      scope: { ...entry.scope, members: [...entry.scope.members].reverse() },
    }));

    const second = session.beginRotation(reordered, 0)!;

    expect(second.placements[0]!.pivot).toEqual(first.placements[0]!.pivot);
  });

  it('multiple scopes share the published world pivot', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 100);
    addFrame(graph, 'g', 800);
    addRect(graph, 'a', 20, 'f');
    addRect(graph, 'b', 50, 'g');
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const boxes = boxesFor(graph, ['a', 'b']);
    const first = session.beginRotation(boxes, 0)!;
    const worldPivots = first.placements.map(({ scope, pivot }) =>
      mapAffinePoint(scope.parentWorld, pivot),
    );
    expect(new Set(worldPivots.map(({ x, y }) => `${x},${y}`)).size).toBe(1);
    for (const [index, worldPivot] of worldPivots.entries()) {
      expectPointClose(worldPivot, affineBoxCenter(boxes[index]!.box));
    }
    const originalPivots = new Map(
      first.placements.map(({ scope, pivot }) => [scope.parentId, pivot]),
    );
    const reversed = [...shiftedBoxes(boxes, 190)].reverse();

    const second = session.beginRotation(reversed, 0)!;

    for (const placement of second.placements) {
      expect(placement.pivot).toEqual(
        originalPivots.get(placement.scope.parentId),
      );
    }
  });

  it('accepts reverse scope order in a rotation commit', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 100);
    addFrame(graph, 'g', 800);
    addRect(graph, 'a', 20, 'f');
    addRect(graph, 'b', 50, 'g');
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const boxes = boxesFor(graph, ['a', 'b']);
    const first = session.beginRotation(boxes, 0)!;
    const reversedScopes = [...boxes].reverse().map(({ scope }) => scope);
    const receipt = session.prepareRotationCommit(
      first.commitToken,
      reversedScopes,
      new Map(),
    )!;

    session.commitRotation(receipt, reversedScopes);
    const second = session.beginRotation(shiftedBoxes(boxes, 190), 0)!;

    expect(second.placements.map(({ pivot }) => pivot)).toEqual(
      first.placements.map(({ pivot }) => pivot),
    );
  });

  it('clears continuation when a rotation commit changes scope topology', () => {
    const graph = createStandaloneSceneGraph();
    addFrame(graph, 'f', 100);
    addFrame(graph, 'g', 800);
    addRect(graph, 'a', 20, 'f');
    addRect(graph, 'b', 180, 'f');
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const before = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;
    const receipt = session.prepareRotationCommit(
      before.commitToken,
      before.placements.map(({ scope }) => scope),
      new Map(),
    )!;
    graph.moveNode('b', 'g');
    const changedTopology = boxesFor(graph, ['a', 'b']);

    session.commitRotation(
      receipt,
      changedTopology.map(({ scope }) => scope),
    );
    const rebuilt = session.beginRotation(changedTopology, 0);

    expect(rebuilt).not.toBeNull();
    expect(rebuilt!.placements).toHaveLength(2);
  });

  it('does not publish a stale commit into a newer epoch', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const old = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;
    const oldReceipt = session.prepareRotationCommit(
      old.commitToken,
      old.placements.map(({ scope }) => scope),
      new Map(),
    )!;

    session.observeSelection(graph, new Set());
    graph.updateComponent('b', 'transform', { x: 350 });
    session.observeSelection(graph, new Set(['a', 'b']));
    const currentBoxes = boxesFor(graph, ['a', 'b']);
    const current = session.beginRotation(currentBoxes, 0)!;
    session.commitRotation(
      oldReceipt,
      old.placements.map(({ scope }) => scope),
    );

    const repeated = session.beginRotation(shiftedBoxes(currentBoxes, 200), 0)!;
    expect(repeated).toEqual(current);
  });

  it.each([
    ['empty boxes', (_graph: Graph) => ({ boxes: [], anchor: 0 })],
    [
      'invalid anchor',
      (graph: Graph) => ({
        boxes: boxesFor(graph, ['a', 'b']),
        anchor: 1,
      }),
    ],
    [
      'missing member',
      (graph: Graph) => ({
        boxes: boxesFor(graph, ['a']),
        anchor: 0,
      }),
    ],
    [
      'non-finite box',
      (graph: Graph) => {
        const boxes = boxesFor(graph, ['a', 'b']);
        return {
          boxes: [
            {
              ...boxes[0]!,
              box: { ...boxes[0]!.box, width: Number.NaN },
            },
          ],
          anchor: 0,
        };
      },
    ],
  ] as const)(
    '%s fails closed without poisoning recovery',
    (_name, invalid) => {
      const graph = seedGraph();
      const session = new SelectionRotationSession();
      session.observeSelection(graph, new Set(['a', 'b']));
      const boxes = boxesFor(graph, ['a', 'b']);
      session.beginRotation(boxes, 0);
      const attempt = invalid(graph);

      expect(session.beginRotation(attempt.boxes, attempt.anchor)).toBeNull();

      const recoveredBoxes = shiftedBoxes(boxes, 123);
      const recovered = session.beginRotation(recoveredBoxes, 0)!;
      expectPointClose(
        recovered.anchorWorldPivot,
        affineBoxCenter(recoveredBoxes[0]!.box),
      );
    },
  );

  it.each(['missing scopes', 'non-finite patch'] as const)(
    '%s during prepare clears continuation instead of resurrecting it',
    (invalid) => {
      const graph = seedGraph();
      const session = new SelectionRotationSession();
      session.observeSelection(graph, new Set(['a', 'b']));
      const boxes = boxesFor(graph, ['a', 'b']);
      const first = session.beginRotation(boxes, 0)!;

      expect(
        session.prepareRotationCommit(
          first.commitToken,
          invalid === 'missing scopes'
            ? []
            : first.placements.map(({ scope }) => scope),
          invalid === 'non-finite patch'
            ? new Map([['a', { x: Number.NaN }]])
            : new Map(),
        ),
      ).toBeNull();

      const recoveredBoxes = shiftedBoxes(boxes, 137);
      const recovered = session.beginRotation(recoveredBoxes, 0)!;
      expectPointClose(
        recovered.anchorWorldPivot,
        affineBoxCenter(recoveredBoxes[0]!.box),
      );
    },
  );

  it.each([
    ['member NaN', 'member', Number.NaN],
    ['member Infinity', 'member', Number.POSITIVE_INFINITY],
    ['parentWorld NaN', 'parent', Number.NaN],
    ['parentWorld Infinity', 'parent', Number.POSITIVE_INFINITY],
  ] as const)(
    'returns null for non-finite committed geometry: %s',
    (_name, target, value) => {
      const graph = seedGraph();
      const session = new SelectionRotationSession();
      session.observeSelection(graph, new Set(['a']));
      const [entry] = boxesFor(graph, ['a']);
      const invalid: SelectionScopeBox =
        target === 'member'
          ? {
              ...entry!,
              scope: {
                ...entry!.scope,
                members: entry!.scope.members.map((member) => ({
                  ...member,
                  transform: { ...member.transform, x: value },
                })),
              },
            }
          : {
              ...entry!,
              scope: {
                ...entry!.scope,
                parentWorld: { ...entry!.scope.parentWorld, tx: value },
              },
            };

      expect(session.beginRotation([invalid], 0)).toBeNull();
    },
  );

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
  ] as const)(
    'fails closed on parentWorld %s from a rotation commit',
    (_name, value) => {
      const graph = seedGraph();
      const session = new SelectionRotationSession();
      session.observeSelection(graph, new Set(['a']));
      const boxes = boxesFor(graph, ['a']);
      const first = session.beginRotation(boxes, 0)!;
      const receipt = session.prepareRotationCommit(
        first.commitToken,
        first.placements.map(({ scope }) => scope),
        new Map(),
      )!;
      const invalidScopes = boxes.map(({ scope }) => ({
        ...scope,
        parentWorld: { ...scope.parentWorld, tx: value },
      }));

      session.commitRotation(receipt, invalidScopes);
      const shifted = shiftedBoxes(boxes, 140);
      const repeated = session.beginRotation(shifted, 0)!;

      expectPointClose(
        repeated.anchorWorldPivot,
        affineBoxCenter(shifted[0]!.box),
      );
    },
  );

  it('rejects anchor overflow without retaining the failed continuation', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a']));
    const [entry] = boxesFor(graph, ['a']);
    const overflowScope = {
      ...entry!.scope,
      parentWorld: {
        a: Number.MAX_VALUE,
        b: 0,
        c: Number.MAX_VALUE,
        d: 1,
        tx: 0,
        ty: 0,
      },
    };
    const overflow: SelectionScopeBox = {
      scope: overflowScope,
      box: {
        x: -1,
        y: Number.MAX_VALUE,
        width: 2,
        height: 2,
        rotation: 0,
        skew: 0,
      },
    };
    const valid: SelectionScopeBox = {
      scope: overflowScope,
      box: { x: -1, y: -1, width: 2, height: 2, rotation: 0, skew: 0 },
    };

    expect(session.beginRotation([overflow], 0)).toBeNull();
    const recovered = session.beginRotation([valid], 0);
    expect(recovered).not.toBeNull();
    expect(recovered!.anchorWorldPivot).toEqual({ x: 0, y: 0 });
  });

  it('treats a graph replacement as a context boundary', () => {
    const firstGraph = seedGraph();
    const secondGraph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(firstGraph, new Set(['a', 'b']));
    const before = session.beginRotation(boxesFor(firstGraph, ['a', 'b']), 0)!;

    session.observeSelection(secondGraph, new Set(['b', 'a']));
    const after = session.beginRotation(boxesFor(secondGraph, ['a', 'b']), 0)!;

    expect(after.epoch).toBeGreaterThan(before.epoch);
  });

  it('destroy invalidates pivots and rejects commits from the destroyed epoch', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const before = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;
    const receipt = session.prepareRotationCommit(
      before.commitToken,
      before.placements.map(({ scope }) => scope),
      new Map(),
    )!;

    session.destroy();
    session.commitRotation(
      receipt,
      before.placements.map(({ scope }) => scope),
    );
    graph.updateComponent('b', 'transform', { x: 390 });
    session.observeSelection(graph, new Set(['a', 'b']));
    const boxes = boxesFor(graph, ['a', 'b']);
    const after = session.beginRotation(boxes, 0)!;

    expect(after.epoch).toBeGreaterThan(before.epoch);
    expectPointClose(
      mapAffinePoint(boxes[0]!.scope.parentWorld, after.placements[0]!.pivot),
      affineBoxCenter(boxes[0]!.box),
      9,
    );
  });

  it('property: membership transitions preserve pivots only inside one continuous selection', () => {
    const arbMembership = fc.uniqueArray(fc.constantFrom('a', 'b', 'c', 'd'), {
      maxLength: 4,
    });

    fc.assert(
      fc.property(
        fc.array(arbMembership, { minLength: 1, maxLength: 40 }),
        (states) => {
          const driver: MembershipDriver = {
            session: new SelectionRotationSession(),
            graph: seedGraph(),
            previousIds: null,
            current: null,
            lastPublished: null,
          };

          for (const ids of states) observeMembership(driver, ids);
        },
      ),
      { numRuns: 150 },
    );
  });

  it('property: geometry notification history cannot be erased by returning to an old stamp', () => {
    const action = fc.oneof(
      fc.record({
        kind: fc.constant('geometry-pulse' as const),
        dx: fc.integer({ min: 1, max: 500 }),
      }),
      fc.record({
        kind: fc.constant('non-geometric' as const),
        value: fc.integer(),
      }),
    );

    fc.assert(
      fc.property(
        fc.array(action, { minLength: 1, maxLength: 40 }),
        (actions) => {
          const graph = seedGraph();
          const session = new SelectionRotationSession();
          const selected = new Set(['a', 'b']);
          session.observeSelection(graph, selected);
          const baseBoxes = boxesFor(graph, ['a', 'b']);
          const original = session.beginRotation(baseBoxes, 0)!;
          const originalX = graph.getNode('a')!.components.transform.x;
          let modelSawGeometryMismatch = false;

          for (const event of actions) {
            if (event.kind === 'geometry-pulse') {
              graph.updateComponent('a', 'transform', {
                x: originalX + event.dx,
              });
              session.observeSelection(graph, selected);
              modelSawGeometryMismatch = true;
              graph.updateComponent('a', 'transform', { x: originalX });
              session.observeSelection(graph, selected);
            } else {
              graph.updateNode('a', { name: `non-geometry-${event.value}` });
              session.observeSelection(graph, selected);
            }
          }

          const probeBoxes = shiftedBoxes(boxesFor(graph, ['a', 'b']), 173);
          const actual = session.beginRotation(probeBoxes, 0)!;
          const actualPivot = actual.anchorWorldPivot;
          const expectedPivot = modelSawGeometryMismatch
            ? affineBoxCenter(probeBoxes[0]!.box)
            : original.anchorWorldPivot;
          expectPointClose(actualPivot, expectedPivot);
        },
      ),
      { numRuns: 150 },
    );
  });
});
