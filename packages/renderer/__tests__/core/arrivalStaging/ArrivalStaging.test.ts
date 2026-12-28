import { describe, expect, it } from 'vitest';
import { createNode, type BaseNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import type { SceneGraph } from '@repo/engine/scene';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import type {
  LandingProgress,
  StagedGeometryPort,
  StagedGeometryStep,
} from '../../../src/core/arrivalStaging/types';
import {
  FLEX_LANDING_MIN_WEIGHT,
  LANDING_BUDGET_MS,
  LANDING_MIN_NODES,
} from '../../../src/core/arrivalStaging/ArrivalStaging';
import { canonicalDump, fullBulkDump } from '../../render-core/delta/_poolDump';
import { applyDeltaV2ToPool } from '../../render-core/delta/_deltaDecodeV2';
import { createStagingHarness, type StagingHarness } from './_stagingHarness';

function frame(x = 0, width = 400, height = 300): BaseNode {
  return createNode('frame', {
    transform: { x, y: 0, width, height },
    children: { clipContent: false },
  });
}

function rect(x = 0): BaseNode {
  return createNode('rect', { transform: { x, y: 0, width: 10, height: 10 } });
}

/** A frame holding `count - 1` rects: `count` new nodes. */
function addSite(
  graph: SceneGraph,
  count: number,
  parentId: string | null = null,
  root: BaseNode = frame(),
): string {
  graph.addNode(root, parentId);
  for (let i = 1; i < count; i += 1) graph.addNode(rect(i), root.id);
  return root.id;
}

function onWire(harness: StagingHarness, id: string): boolean {
  const interned = harness.serializer.internedId(id);
  return interned !== undefined && harness.pool.get(interned) !== undefined;
}

function wireVisible(harness: StagingHarness, id: string): boolean | undefined {
  const interned = harness.serializer.internedId(id);
  return interned === undefined
    ? undefined
    : harness.pool.get(interned)?.visible;
}

describe('ArrivalStaging', () => {
  it('stages a large arrival off the canvas and reveals it at once', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 10 });
    const root = addSite(graph, 300);
    const children = graph.getChildIds(root);

    harness.frame();
    expect(harness.staging.isStaged(root)).toBe(true);
    expect(harness.systemsSaw.at(-1)!.has(root)).toBe(false);
    expect(onWire(harness, root)).toBe(false);

    // The next frame hands the members to the systems (geometry) once.
    harness.frame();
    expect(
      [...children, root].every((id) => harness.systemsSaw.at(-1)!.has(id)),
    ).toBe(true);
    expect(onWire(harness, root)).toBe(false);

    harness.frame();
    expect(onWire(harness, root)).toBe(true);
    expect(wireVisible(harness, root)).toBe(false);

    harness.settle();
    expect(harness.staging.isStaged(root)).toBe(false);
    expect(wireVisible(harness, root)).toBe(true);
    expect(children.every((id) => onWire(harness, id))).toBe(true);
    harness.dispose();
  });

  it('waits only for deferred geometry owed to its own members', () => {
    const graph = createStandaloneSceneGraph();
    const owed = new Set(['unrelated-text']);
    const harness = createStagingHarness(graph, {
      threshold: 10,
      host: {
        isGeometrySettled: (ids?: ReadonlySet<string>) =>
          ids !== undefined && ![...owed].some((id) => ids.has(id)),
      },
    });
    const root = addSite(graph, 50);
    harness.frame();
    expect(harness.staging.isStaged(root)).toBe(true);

    expect(harness.settle(40)).toBeLessThan(40);
    expect(wireVisible(harness, root)).toBe(true);
    harness.dispose();
  });

  it('charges a slice only its share of the records a push encoded', () => {
    const msPerNode = (records: (sent: number) => number): number => {
      const graph = createStandaloneSceneGraph();
      const harness = createStagingHarness(graph, { threshold: 10 });
      addSite(graph, 300);
      // Admitted, handed to the systems, then the first slice goes out.
      for (let i = 0; i < 3; i += 1) harness.frame();
      const sent = graph
        .getChildIds(graph.getRootIds()[0]!)
        .filter((id) => harness.serializer.isEmitted(id)).length;
      expect(sent).toBeGreaterThanOrEqual(8);
      harness.staging.noteSliceCost(sent, records(sent));
      const value = (harness.staging as unknown as { msPerNode: number })
        .msPerNode;
      harness.dispose();
      return value;
    };
    // A gesture's overlay put as many records again on the same push.
    expect(msPerNode((sent) => sent * 2)).toBeLessThan(
      msPerNode((sent) => sent),
    );
  });

  it('leaves an arrival below the threshold on the ordinary path', () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 10 });
    const root = addSite(graph, 5);
    harness.frame();
    expect(harness.staging.isStaged(root)).toBe(false);
    expect(wireVisible(harness, root)).toBe(true);
    harness.dispose();
  });

  it('sends a landing over several frames within the frame budget', () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 10 });
    const root = addSite(graph, 2000);
    const perFrame: number[] = [];
    let previous = 0;
    for (
      let i = 0;
      i < 200 && (i === 0 || harness.staging.hasLandings());
      i += 1
    ) {
      harness.frame();
      const now = [...graph.getAllNodes().keys()].filter((id) =>
        onWire(harness, id),
      ).length;
      perFrame.push(now - previous);
      previous = now;
    }
    expect(wireVisible(harness, root)).toBe(true);
    // The initial estimate is 0.1 ms a node.
    const budget = Math.floor(LANDING_BUDGET_MS / 0.1);
    expect(perFrame.filter((n) => n > 0).length).toBeGreaterThan(10);
    expect(Math.max(...perFrame)).toBeLessThanOrEqual(budget);
    harness.dispose();
  });

  it('stages only what Phase 1 can prepare in isolation', () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 5 });
    const flex = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      children: {
        clipContent: false,
        flexLayout: { ...DEFAULT_FLEX_LAYOUT },
      },
    });
    graph.addNode(flex, null);
    harness.frame();
    const inFlow = addSite(graph, 8, flex.id);
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      children: { clipContent: false },
      componentSet: { defaultVariantId: 'none', variantAxes: [] },
    });
    const withSet = addSite(graph, 4, null);
    graph.addNode(set, withSet);
    for (let i = 0; i < 4; i += 1) graph.addNode(rect(i), set.id);
    harness.frame();
    expect(harness.staging.isStaged(inFlow)).toBe(false);
    expect(harness.staging.isStaged(withSet)).toBe(false);
    expect(wireVisible(harness, inFlow)).toBe(true);
    harness.dispose();
  });

  it('holds an explicit scope until it ends, whatever its size', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const scope = harness.staging.beginLanding({
      pageId: 'page',
      label: 'Paste',
    });
    const phases: LandingProgress['phase'][] = [];
    scope.onProgress((progress) => {
      if (phases.at(-1) !== progress.phase) phases.push(progress.phase);
    });
    const first = addSite(graph, 3);
    scope.claim([first]);
    harness.frame();
    const second = addSite(graph, 2);
    scope.claim([second]);
    for (let i = 0; i < 5; i += 1) harness.frame();
    expect(harness.staging.isStaged(first)).toBe(true);
    expect(harness.staging.isStaged(second)).toBe(true);
    expect(onWire(harness, first)).toBe(false);
    scope.end();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    expect(wireVisible(harness, first)).toBe(true);
    expect(wireVisible(harness, second)).toBe(true);
    expect(phases).toEqual([
      'receiving',
      'processing',
      'revealing',
      'revealed',
    ]);
    harness.dispose();
  });

  it('keeps unclaimed work visible while the writer holds its own landing', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 10 });
    const scope = harness.staging.beginLanding({
      pageId: 'page',
      holdReveal: true,
    });
    const imported = frame(500);
    scope.claim([imported.id]);
    addSite(graph, 3, null, imported);
    const pasted = addSite(graph, 40);
    harness.frame('claimed');
    expect(harness.staging.isStaged(imported.id)).toBe(true);
    expect(onWire(harness, imported.id)).toBe(false);
    expect(harness.staging.isStaged(pasted)).toBe(false);
    expect(wireVisible(harness, pasted)).toBe(true);

    const drawn = rect(900);
    graph.addNode(drawn, null);
    harness.frame();
    expect(harness.staging.isStaged(imported.id)).toBe(true);
    expect(harness.staging.isStaged(drawn.id)).toBe(false);
    expect(wireVisible(harness, drawn.id)).toBe(true);
    const later = rect(950);
    graph.addNode(later, null);
    harness.frame();
    expect(harness.staging.isStaged(later.id)).toBe(false);
    expect(wireVisible(harness, later.id)).toBe(true);
    scope.end();
    scope.release();
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    harness.dispose();
  });

  it('reports a membership change for a scope that held something back, and only then', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const root = addSite(graph, 3);
    harness.frame();
    let changes = 0;
    harness.staging.port.subscribeStaging(() => (changes += 1));

    // An edit of nodes already shown: the scope ends with nothing admitted.
    const edit = harness.staging.beginLanding({ pageId: 'page' });
    graph.updateComponent(root, 'appearance', { opacity: 0.5 });
    edit.end();
    harness.settle();
    expect(await edit.settled).toBe('revealed');
    expect(changes).toBe(0);

    // Admitted, then removed whole before it was shown: readers saw it arrive.
    const removed = harness.staging.beginLanding({ pageId: 'page' });
    const arrival = addSite(graph, 3);
    removed.claim([arrival]);
    harness.frame();
    expect(harness.staging.isStaged(arrival)).toBe(true);
    expect(changes).toBe(1);
    graph.removeNode(arrival);
    removed.end();
    harness.settle();
    await removed.settled;
    expect(changes).toBe(2);
    harness.dispose();
  });

  it('stages what was written just before end(), seen on the next frame', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const scope = harness.staging.beginLanding({ pageId: 'page' });
    const first = addSite(graph, 3);
    scope.claim([first]);
    harness.frame();
    const last = addSite(graph, 1);
    scope.claim([last]);
    scope.end();
    harness.frame();
    expect(harness.staging.isStaged(last)).toBe(true);
    expect(onWire(harness, last)).toBe(false);
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    expect(wireVisible(harness, first)).toBe(true);
    expect(wireVisible(harness, last)).toBe(true);
    harness.dispose();
  });

  it('keeps a prepared landing hidden and asleep until release, then publishes its updated position', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, {
      threshold: 1000,
      positionWitness: true,
    });
    const scope = harness.staging.beginLanding({
      pageId: 'page',
      holdReveal: true,
    });
    expect(scope.inert).toBe(false);
    const root = addSite(graph, 3);
    scope.claim([root]);
    harness.frame();
    scope.end();
    let ready: boolean | null = null;
    scope.ready.then((value) => (ready = value));
    for (let i = 0; i < 20 && ready === null; i += 1) {
      harness.frame();
      await Promise.resolve();
    }
    expect(ready).toBe(true);
    for (let i = 0; i < 5; i += 1) harness.frame();
    expect(harness.staging.isStaged(root)).toBe(true);
    expect(wireVisible(harness, root)).toBe(false);
    expect(harness.staging.needsFrames()).toBe(false);

    graph.updateComponent(root, 'transform', { x: 40 });
    scope.release();
    expect(harness.staging.needsFrames()).toBe(true);
    for (let i = 0; i < 20 && wireVisible(harness, root) !== true; i += 1)
      harness.frame();
    const visible = harness.pool.get(harness.serializer.internedId(root)!);
    expect(visible).toMatchObject({ visible: true, x: 40 });
    expect(await scope.settled).toBe('revealed');
    harness.dispose();
  });

  it('still prepares a landing its writer released before any frame', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const placeholder = frame(500);
    graph.addNode(placeholder, null);
    harness.frame();
    const scope = harness.staging.beginLanding({
      pageId: 'page',
      holdReveal: true,
    });
    const root = addSite(graph, 3);
    scope.claim([root]);
    harness.frame();
    // A hidden page renders nothing: the writer ends, shows its own changes and releases.
    scope.end();
    graph.removeNode(placeholder.id);
    graph.updateNode(root, { name: 'example.com' });
    scope.release();
    harness.frame();
    expect(harness.staging.isStaged(root)).toBe(true);
    expect(wireVisible(harness, root)).not.toBe(true);
    harness.settle();
    expect(await scope.settled).toBe('revealed');
    expect(wireVisible(harness, root)).toBe(true);
    harness.dispose();
  });

  it('shows what arrived at once when a scope is cancelled', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const scope = harness.staging.beginLanding({ pageId: 'page' });
    const root = addSite(graph, 40);
    scope.claim([root]);
    harness.frame();
    harness.frame();
    scope.cancel();
    harness.frame();
    expect(await scope.settled).toBe('cancelled');
    expect(harness.staging.isStaged(root)).toBe(false);
    expect(wireVisible(harness, root)).toBe(true);
    expect(graph.getChildIds(root).every((id) => onWire(harness, id))).toBe(
      true,
    );
    harness.dispose();
  });

  it('cancels a landing whose roots were removed (an undo)', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 10 });
    const outcomes: LandingProgress['phase'][] = [];
    harness.staging.port.subscribe((progress) => outcomes.push(progress.phase));
    const root = addSite(graph, 300);
    harness.frame();
    harness.frame();
    harness.frame();
    graph.removeNode(root);
    harness.frame();
    expect(harness.staging.hasLandings()).toBe(false);
    expect(outcomes.at(-1)).toBe('cancelled');
    expect(onWire(harness, root)).toBe(false);
    harness.dispose();
  });

  it('shows a member moved out of its landing in the frame that removes the landing’s roots', () => {
    // Shrunk from the landing property (seed 1978638171): a staged member was
    // moved under a shown node, then every root went (an undo) before the
    // next frame. The cancel dropped the landing and the moved member's
    // children never reached the mirror.
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, {
      threshold: 3,
      sliceNodes: 2,
    });
    const shown = frame(500);
    graph.addNode(shown, null);
    harness.frame();
    const root = frame();
    const holder = frame(0, 100, 100);
    graph.batchUpdate(() => {
      graph.addNode(root, null);
      graph.addNode(holder, root.id);
      for (let i = 0; i < 4; i += 1) graph.addNode(rect(i), holder.id);
    });
    // Frames until the moved member is on the wire, its children still owed.
    for (let i = 0; i < 10 && !onWire(harness, holder.id); i += 1)
      harness.frame();
    expect(harness.staging.isStaged(holder.id)).toBe(true);
    expect(onWire(harness, holder.id)).toBe(true);
    expect(
      graph.getChildIds(holder.id).some((id) => !onWire(harness, id)),
    ).toBe(true);

    graph.moveNode(holder.id, shown.id);
    graph.removeNode(root.id);
    harness.frame();
    harness.settle();
    expect(harness.staging.hasLandings()).toBe(false);
    expect(onWire(harness, root.id)).toBe(false);
    for (const id of [holder.id, ...graph.getChildIds(holder.id)])
      expect(wireVisible(harness, id)).toBe(true);
    expect(canonicalDump(harness.pool, harness.serializer, graph)).toEqual(
      fullBulkDump(graph),
    );
    harness.dispose();
  });

  it('finishes landings after a move from a visible node without readmitting their members', () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 10 });
    const outsider = rect(500);
    graph.addNode(outsider, null);
    harness.frame();
    const root = addSite(graph, 300);
    harness.frame();
    harness.frame();
    expect(harness.staging.isStaged(root)).toBe(true);
    graph.moveNode(outsider.id, root);
    harness.frame();
    expect(harness.staging.isStaged(root)).toBe(false);
    expect(wireVisible(harness, root)).toBe(true);
    expect(wireVisible(harness, outsider.id)).toBe(true);

    graph.moveNode(outsider.id, null);
    graph.removeNode(root);
    harness.frame();
    expect(harness.staging.hasLandings()).toBe(false);
    expect(wireVisible(harness, outsider.id)).toBe(true);
    expect(onWire(harness, root)).toBe(false);

    const roots: string[] = [];
    graph.batchUpdate(() => {
      for (let i = 0; i < 20; i += 1)
        roots.push(addSite(graph, 2, null, frame(i * 500)));
    });
    harness.frame();
    expect(harness.staging.isStaged(roots[0]!)).toBe(true);
    graph.moveNode(outsider.id, roots[0]!);
    harness.frame();
    expect(harness.staging.hasLandings()).toBe(false);
    expect(roots.every((id) => !harness.staging.isStaged(id))).toBe(true);
    expect(roots.every((id) => wireVisible(harness, id) === true)).toBe(true);
    harness.dispose();
  });

  it('places the new parents of a sent member moved within its landing, hidden', () => {
    // Shrunk from the landing property (seed 393476106): a member already on
    // the wire moved under a member not sent yet referenced a parent the
    // mirror never received, outside the landing's hidden root.
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, {
      threshold: 3,
      sliceNodes: 2,
    });
    const first = rect();
    const middle = rect();
    const target = frame();
    const second = rect();
    const moved = rect();
    graph.addNode(first, null);
    graph.addNode(middle, first.id);
    graph.addNode(target, middle.id);
    graph.addNode(second, null);
    graph.addNode(moved, second.id);
    harness.frame();
    harness.frame();
    harness.frame();
    expect(onWire(harness, moved.id)).toBe(true);
    expect(onWire(harness, target.id)).toBe(false);

    graph.moveNode(moved.id, target.id);
    harness.frame();
    expect(harness.staging.isStaged(moved.id)).toBe(true);
    const pool = (id: string) =>
      harness.pool.get(harness.serializer.internedId(id)!);
    expect(pool(moved.id)?.parent).toBe(
      harness.serializer.internedId(target.id),
    );
    expect(pool(target.id)?.parent).toBe(
      harness.serializer.internedId(middle.id),
    );
    expect(pool(middle.id)?.parent).toBe(
      harness.serializer.internedId(first.id),
    );
    expect(pool(first.id)?.visible).toBe(false);

    harness.settle();
    expect(harness.staging.hasLandings()).toBe(false);
    expect(canonicalDump(harness.pool, harness.serializer, graph)).toEqual(
      fullBulkDump(graph),
    );
    harness.dispose();
  });

  it('sends a variant an earlier slice only referenced from an instance', () => {
    // An instance UPSERT interns its variant's wire id; that is not the
    // variant reaching the mirror.
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, {
      threshold: 4,
      sliceNodes: 2,
      host: { getComponentConsumers: () => [] },
    });
    const root = frame();
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      children: { clipContent: false },
      componentSet: { defaultVariantId: 'v', variantAxes: [] },
    });
    const variant = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      children: { clipContent: false },
      componentVariant: { coordinates: {} },
    });
    const inner = rect();
    const instance = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100 },
      children: { clipContent: false },
      instance: { componentSetId: set.id, variantId: variant.id },
    });
    graph.addNode(root, null);
    graph.addNode(instance, root.id);
    graph.addNode(set, root.id);
    graph.addNode(variant, set.id);
    graph.addNode(inner, variant.id);
    for (let i = 0; i < 4; i += 1) graph.addNode(rect(i), root.id);
    harness.frame();
    expect(harness.staging.isStaged(root.id)).toBe(true);

    harness.settle();
    expect(harness.staging.hasLandings()).toBe(false);
    expect(onWire(harness, variant.id)).toBe(true);
    expect(onWire(harness, inner.id)).toBe(true);
    expect(canonicalDump(harness.pool, harness.serializer, graph)).toEqual(
      fullBulkDump(graph),
    );
    harness.dispose();
  });

  it('supersedes landings when the graph is rebound', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const scope = harness.staging.beginLanding({ pageId: 'page' });
    scope.claim([addSite(graph, 3)]);
    harness.frame();
    harness.staging.reset();
    expect(await scope.settled).toBe('superseded');
    harness.dispose();
  });

  it('answers a scope for another page with an inert handle', async () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph);
    const scope = harness.staging.beginLanding({
      pageId: 'elsewhere',
      holdReveal: true,
    });
    expect(scope.inert).toBe(true);
    expect(await scope.ready).toBe(false);
    expect(await scope.settled).toBe('revealed');
    expect(harness.staging.hasLandings()).toBe(false);
    harness.dispose();
  });

  describe('with a geometry owner preparing the landing', () => {
    /** `more` until the `stepsToDone`th step, which writes every member once. */
    function geometryOwner(graph: SceneGraph, stepsToDone: number) {
      const calls: string[] = [];
      const published = new Map<string, BaseNode>();
      let steps = 0;
      let answer: StagedGeometryStep | null = null;
      const port: StagedGeometryPort = {
        step: (_id, _roots, members) => {
          calls.push('step');
          if (answer) return answer;
          if (++steps < stepsToDone) return 'more';
          graph.batchUpdate(() => {
            for (const member of members)
              graph.updateComponent(member, 'transform', {
                x: graph.getNode(member)!.components.transform.x + 1,
              });
          });
          for (const member of members)
            published.set(member, graph.getNode(member)!);
          return 'done';
        },
        noteChanges: () => [],
        restart: () => {
          calls.push('restart');
          steps = 0;
        },
        release: () => calls.push('release'),
        isOwnEcho: (id) =>
          published.has(id) && published.get(id) === graph.getNode(id),
      };
      return {
        port,
        calls,
        answer: (next: StagedGeometryStep) => (answer = next),
      };
    }

    it('keeps the members from the systems, and its own echo too', () => {
      const graph = createStandaloneSceneGraph();
      const owner = geometryOwner(graph, 3);
      const harness = createStagingHarness(graph, {
        threshold: 10,
        host: { getGeometry: () => owner.port },
      });
      const root = addSite(graph, 50);
      for (let i = 0; i < 4; i += 1) harness.frame();
      expect(owner.calls.filter((call) => call === 'step')).toHaveLength(3);
      harness.settle();
      expect(wireVisible(harness, root)).toBe(true);
      // The publication echoed back as a change: diverted, never projected.
      expect(harness.systemsSaw.every((seen) => !seen.has(root))).toBe(true);
      expect(owner.calls).not.toContain('restart');
      expect(owner.calls.at(-1)).toBe('release');
      harness.dispose();
    });

    it('starts the geometry over when a member changes mid-way', () => {
      const graph = createStandaloneSceneGraph();
      const owner = geometryOwner(graph, 3);
      const harness = createStagingHarness(graph, {
        threshold: 10,
        host: { getGeometry: () => owner.port },
      });
      const root = addSite(graph, 50);
      harness.frame();
      harness.frame();
      graph.updateComponent(root, 'appearance', { opacity: 0.5 });
      harness.frame();
      expect(owner.calls).toContain('restart');
      expect(harness.staging.isStaged(root)).toBe(true);
      harness.settle();
      expect(wireVisible(harness, root)).toBe(true);
      harness.dispose();
    });

    it('reveals members a bulk sent before their geometry with that geometry', () => {
      const graph = createStandaloneSceneGraph();
      const owner = geometryOwner(graph, 3);
      const harness = createStagingHarness(graph, {
        threshold: 10,
        host: { getGeometry: () => owner.port },
      });
      const root = addSite(graph, 50);
      harness.frame();
      // A re-seed (a restored context) mid-landing: members go out as they are.
      applyDeltaV2ToPool(harness.pool, harness.serializer.serializeBulk());
      harness.settle();
      expect(wireVisible(harness, root)).toBe(true);
      for (const id of graph.getChildIds(root)) {
        const shape = harness.pool.get(harness.serializer.internedId(id)!)!;
        expect(shape.x).toBe(graph.getNode(id)!.components.transform.x);
      }
      harness.dispose();
    });

    it('hands the landing to the systems when the owner falls back', () => {
      const graph = createStandaloneSceneGraph();
      const owner = geometryOwner(graph, 3);
      owner.answer('fallback');
      const harness = createStagingHarness(graph, {
        threshold: 10,
        host: { getGeometry: () => owner.port },
      });
      const root = addSite(graph, 50);
      harness.frame();
      harness.frame();
      expect(harness.systemsSaw.at(-1)!.has(root)).toBe(true);
      expect(owner.calls).toContain('release');
      harness.settle();
      expect(wireVisible(harness, root)).toBe(true);
      harness.dispose();
    });
  });

  it('takes a departing subtree off the canvas at once while it is removed', () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const root = addSite(graph, 40);
    const children = [...graph.getChildIds(root)];
    harness.frame();
    expect(wireVisible(harness, root)).toBe(true);

    const departure = harness.staging.port.beginDeparture({
      pageId: 'page',
      rootIds: [root],
    });
    harness.frame();
    expect(wireVisible(harness, root)).toBe(false);
    expect(harness.staging.isStaged(children[0]!)).toBe(true);

    const stagingRevision = harness.staging.revision;
    // Removed children first, over several frames: the root stays off.
    for (const id of children.slice(0, 20)) graph.removeNode(id);
    harness.frame();
    expect(wireVisible(harness, root)).toBe(false);
    for (const id of children.slice(20)) graph.removeNode(id);
    graph.removeNode(root);
    harness.frame();
    departure.end();
    harness.frame();
    expect(onWire(harness, root)).toBe(false);
    expect(harness.staging.isStaged(root)).toBe(false);
    expect(harness.staging.revision).toBe(stagingRevision);
    harness.dispose();
  });

  it('shows again what a departure did not remove', () => {
    const graph = createStandaloneSceneGraph();
    const harness = createStagingHarness(graph, { threshold: 1000 });
    const root = addSite(graph, 10);
    harness.frame();
    const revisions: number[] = [];
    const unsubscribe = harness.staging.port.subscribeStaging(() => {
      revisions.push(harness.staging.revision);
    });
    const before = harness.staging.revision;
    const departure = harness.staging.port.beginDeparture({
      pageId: 'page',
      rootIds: [root],
    });
    harness.frame();
    expect(wireVisible(harness, root)).toBe(false);
    departure.end();
    harness.frame();
    expect(wireVisible(harness, root)).toBe(true);
    expect(harness.staging.isStaged(root)).toBe(false);
    expect(revisions).toEqual([before + 1, before + 2]);
    unsubscribe();
    // Another page's departure leaves this canvas alone.
    harness.staging.port.beginDeparture({ pageId: 'other', rootIds: [root] });
    harness.frame();
    expect(wireVisible(harness, root)).toBe(true);
    harness.dispose();
  });

  describe('a card added into a fixed-width Flex column', () => {
    function column(graph: SceneGraph): string {
      const parent = createNode('frame', {
        transform: { x: 0, y: 0, width: 400, height: 300 },
        children: {
          clipContent: false,
          flexLayout: {
            ...DEFAULT_FLEX_LAYOUT,
            direction: 'vertical',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
          },
        },
      });
      graph.addNode(parent, null);
      return parent.id;
    }
    /** One transaction, as Cmd+D / paste / an agent's edit writes it. */
    function addCard(graph: SceneGraph, parentId: string): string {
      let id = '';
      graph.batchUpdate(() => {
        id = addSite(graph, FLEX_LANDING_MIN_WEIGHT + 6, parentId);
      });
      return id;
    }

    it("shows this client's own copy on the next frame, unstaged", () => {
      const graph = createStandaloneSceneGraph();
      const harness = createStagingHarness(graph, {
        threshold: LANDING_MIN_NODES,
      });
      const parent = column(graph);
      harness.frame();
      const card = addCard(graph, parent);
      harness.frame();
      expect(harness.staging.isStaged(card)).toBe(false);
      expect(harness.staging.hasLandings()).toBe(false);
      expect(wireVisible(harness, card)).toBe(true);
      expect(harness.systemsSaw.at(-1)?.has(card)).toBe(true);
      harness.dispose();
    });

    it.each(['remote', 'agent'] as const)(
      'stages a %s arrival and reveals it laid out',
      (arrivalSource) => {
        const graph = createStandaloneSceneGraph();
        const harness = createStagingHarness(graph, {
          threshold: LANDING_MIN_NODES,
          arrivalSource,
        });
        const parent = column(graph);
        harness.frame();
        const card = addCard(graph, parent);
        harness.frame();
        expect(harness.staging.isStaged(card)).toBe(true);
        harness.settle();
        expect(harness.staging.isStaged(card)).toBe(false);
        expect(wireVisible(harness, card)).toBe(true);
        harness.dispose();
      },
    );
  });
});
