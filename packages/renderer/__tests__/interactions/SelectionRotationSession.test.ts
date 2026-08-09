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

function boxesFor(graph: Graph, ids: readonly string[]): readonly SelectionScopeBox[] {
  return selectionScopeBoxes({
    selectedIds: new Set([...ids].sort()),
    graph,
    presence: NO_PRESENCE,
    worldTransformCache: new WorldTransformCache(),
  });
}

function expectPointClose(
  actual: Point,
  expected: Point,
  precision = 9,
): void {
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
  previousKey: string | null;
  current: RotationStart | null;
  lastPublished: RotationStart | null;
}

function membershipKey(ids: readonly string[]): string {
  return [...ids].sort().join('\u0000');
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
  const key = membershipKey(ids);
  const changed = driver.previousKey !== null && key !== driver.previousKey;
  const oldStart = driver.lastPublished;

  driver.session.observeSelection(driver.graph, new Set(ids));
  const boxes = boxesFor(driver.graph, ids);

  if (boxes.length === 0) {
    expect(driver.session.beginRotation(boxes, 0)).toBeNull();
    if (changed) driver.current = null;
    driver.previousKey = key;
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
    driver.session.commitRotation(oldStart.epoch, oldStart.placements.map(({ scope }) => scope));
    expect(driver.session.beginRotation(boxes, 0)).toEqual(start);
  }

  // Two begins with no intervening invalidation must expose the same pivot set.
  expect(driver.session.beginRotation(boxes, 0)).toEqual(start);
  driver.previousKey = key;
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

  it('reuses one pivot set across consecutive rotation commits', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    graph.updateComponent('a', 'transform', { x: 90, rotation: 15 });
    graph.updateComponent('b', 'transform', { x: 210, rotation: 15 });
    const committedBoxes = boxesFor(graph, ['a', 'b']);
    session.commitRotation(
      first.epoch,
      committedBoxes.map(({ scope }) => scope),
    );

    const second = session.beginRotation(committedBoxes, 0)!;
    expect(second.epoch).toBe(first.epoch);
    expect(second.placements.map(({ pivot }) => pivot)).toEqual(
      first.placements.map(({ pivot }) => pivot),
    );
    expect(second.anchorWorldPivot).toEqual(first.anchorWorldPivot);
  });

  it('starts a new epoch for A,B -> empty -> A,B', () => {
    const driver: MembershipDriver = {
      session: new SelectionRotationSession(),
      graph: seedGraph(),
      previousKey: null,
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
      previousKey: null,
      current: null,
      lastPublished: null,
    };
    const before = observeMembership(driver, ['a', 'b'])!;
    observeMembership(driver, ['a']);
    const after = observeMembership(driver, ['a', 'b'])!;

    expect(after.epoch).toBeGreaterThan(before.epoch);
  });

  it('ignores Set iteration order inside one continuous membership', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    const boxes = boxesFor(graph, ['a', 'b']);
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxes, 0)!;

    session.observeSelection(graph, new Set(['b', 'a']));
    const second = session.beginRotation(boxes, 0)!;

    expect(second).toEqual(first);
  });

  it('invalidates on member transform, parentWorld or topology change', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    graph.updateComponent('b', 'transform', { x: 370 });
    const afterMemberTransform = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;
    expect(afterMemberTransform.epoch).toBe(first.epoch);
    expect(afterMemberTransform.placements[0]!.pivot).not.toEqual(
      first.placements[0]!.pivot,
    );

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
    const beforeTopology = nestedSession.beginRotation(boxesFor(nested, ['a', 'b']), 0)!;
    expect(beforeTopology.placements).toHaveLength(1);
    nested.moveNode('b', 'g');
    const afterTopology = nestedSession.beginRotation(boxesFor(nested, ['a', 'b']), 0)!;
    expect(afterTopology.epoch).toBe(beforeTopology.epoch);
    expect(afterTopology.placements).toHaveLength(2);
  });

  it('preserves continuation across fill/name-only changes', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const first = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    graph.updateNode('a', { name: 'Renamed without geometry' });
    graph.updateCollectionItem('b', 'fills', 0, { opacity: 0.37 });
    const second = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    expect(second).toEqual(first);
  });

  it('does not publish a stale commit into a newer epoch', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const old = session.beginRotation(boxesFor(graph, ['a', 'b']), 0)!;

    session.observeSelection(graph, new Set());
    graph.updateComponent('b', 'transform', { x: 350 });
    session.observeSelection(graph, new Set(['a', 'b']));
    const currentBoxes = boxesFor(graph, ['a', 'b']);
    const current = session.beginRotation(currentBoxes, 0)!;
    session.commitRotation(
      old.epoch,
      old.placements.map(({ scope }) => scope),
    );

    const repeated = session.beginRotation(shiftedBoxes(currentBoxes, 200), 0)!;
    expect(repeated).toEqual(current);
  });

  it('returns null for missing/non-finite scope boxes', () => {
    const graph = seedGraph();
    const session = new SelectionRotationSession();
    session.observeSelection(graph, new Set(['a', 'b']));
    const boxes = boxesFor(graph, ['a', 'b']);

    expect(session.beginRotation([], 0)).toBeNull();
    expect(session.beginRotation(boxes, 1)).toBeNull();
    expect(session.beginRotation(boxesFor(graph, ['a']), 0)).toBeNull();
    expect(
      session.beginRotation(
        [{ ...boxes[0]!, box: { ...boxes[0]!.box, width: Number.NaN } }],
        0,
      ),
    ).toBeNull();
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

    session.destroy();
    session.commitRotation(before.epoch, before.placements.map(({ scope }) => scope));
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
    const arbMembership = fc.uniqueArray(
      fc.constantFrom('a', 'b', 'c', 'd'),
      { maxLength: 4 },
    );

    fc.assert(
      fc.property(
        fc.array(arbMembership, { minLength: 1, maxLength: 40 }),
        (states) => {
          const driver: MembershipDriver = {
            session: new SelectionRotationSession(),
            graph: seedGraph(),
            previousKey: null,
            current: null,
            lastPublished: null,
          };

          for (const ids of states) observeMembership(driver, ids);
        },
      ),
      { numRuns: 150 },
    );
  });
});
