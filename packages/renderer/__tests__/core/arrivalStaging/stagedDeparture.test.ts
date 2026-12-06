/**
 * A departing subtree is off the canvas from the moment its departure begins:
 * nothing in it can be pointed at, dropped into or snapped to until the
 * departure ends, and whatever it did not remove comes back then.
 */
import { describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
} from '@repo/engine/testing';
import { LocalScene, type ComponentIndexReader } from '@repo/engine/scene';
import { SpatialIndex, WorldTransformCache } from '@repo/engine/geometry';
import { getSnapTargets } from '@repo/engine/snapping';
import { SpatialIndexSystem } from '../../../src/systems/SpatialIndexSystem';
import type { SharedEngineContext } from '../../../src/core/EnginePlugin';
import { hitTestGrab } from '../../../src/interactions/helpers/hitTestGrab';
import { findCanvasInsertionTarget } from '../../../src/render-core/chrome/AutoLayoutInsertionPreview';
import { withStagedRoots } from '../../../src/core/arrivalStaging/snapExclusions';
import { allDirty } from '../../systems/invariants/_fixedFreeGeometryFixture';
import { createStagingHarness } from './_stagingHarness';

const VIEWPORT = { x: 0, y: 0, scale: 1 };

function setup() {
  const graph = createStandaloneSceneGraph();
  const spatialIndex = new SpatialIndex();
  const insertionIndex = new SpatialIndex();
  const components = createTestComponentIndex(graph, 'page');
  const context = {
    state: {
      getGraph: () => graph,
      getActivePageId: () => 'page',
      getComponentIndex: () => components as unknown as ComponentIndexReader,
    },
    localScene: new LocalScene(graph),
    presence: { getLocalPresence: () => null },
    worldTransformCache: new WorldTransformCache(),
    spatialIndex,
    insertionIndex,
    insertionIndexGraph: null,
    insertionIndexVersion: -1,
    dirtyTracker: { markNode: () => {} },
    requestRender: () => {},
  } as unknown as SharedEngineContext;
  const system = new SpatialIndexSystem();
  const harness = createStagingHarness(graph, {
    threshold: 1000,
    onSystems: (flags) => system.update(flags),
  });
  context.staging = harness.staging;

  const site = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 400 },
    children: { clipContent: false },
  });
  graph.addNode(site, null);
  const departing = createNode('frame', {
    transform: { x: 100, y: 100, width: 200, height: 200 },
    children: { clipContent: false },
  });
  graph.addNode(departing, site.id);
  const sibling = createNode('rect', {
    transform: { x: 10, y: 10, width: 20, height: 20 },
  });
  graph.addNode(sibling, site.id);
  const children = Array.from({ length: 4 }, (_, i) => {
    const child = createNode('frame', {
      transform: { x: 10 + i * 40, y: 10, width: 30, height: 30 },
    });
    graph.addNode(child, departing.id);
    return child.id;
  });
  system.init(context);
  harness.frame();
  return {
    graph,
    harness,
    context,
    system,
    spatialIndex,
    insertionIndex,
    site: site.id,
    departing: departing.id,
    sibling: sibling.id,
    children,
  };
}

describe('a departing subtree', () => {
  it('hides both kinds of spatial candidates immediately and removes entries with their dirty chunks', () => {
    const s = setup();
    const centre = { x: 200, y: 200 };
    expect(s.spatialIndex.has(s.departing)).toBe(true);
    expect(s.insertionIndex.has(s.departing)).toBe(true);
    const hit = () =>
      hitTestGrab(s.graph, centre, VIEWPORT, s.spatialIndex, new Set());
    const around = { x: 150, y: 150, width: 100, height: 100 };
    expect(hit()).toBe(s.departing);
    expect(findCanvasInsertionTarget(s.context, s.graph, centre)).toBe(
      s.departing,
    );

    const spatialRemove = vi.spyOn(s.spatialIndex, 'remove');
    const insertionRemove = vi.spyOn(s.insertionIndex, 'remove');
    const departure = s.harness.staging.port.beginDeparture({
      pageId: 'page',
      rootIds: [s.departing],
    });
    expect(spatialRemove).not.toHaveBeenCalled();
    expect(insertionRemove).not.toHaveBeenCalled();
    // The indexes keep the boxes but no longer answer them: every reader agrees.
    expect(s.spatialIndex.has(s.departing)).toBe(true);
    expect(s.spatialIndex.search(around)).not.toContain(s.departing);
    expect(s.insertionIndex.search(around)).not.toContain(s.departing);
    expect(hit()).not.toBe(s.departing);
    // The site frame behind it is the drop target now.
    expect(findCanvasInsertionTarget(s.context, s.graph, centre)).toBe(s.site);
    // Frames while it is removed child by child keep it out.
    const removed = s.children[0]!;
    const retained = s.children[1]!;
    s.graph.removeNode(removed);
    s.graph.updateComponent(s.site, 'transform', { x: 5 });
    s.harness.frame();
    expect(s.spatialIndex.has(removed)).toBe(false);
    expect(s.insertionIndex.has(removed)).toBe(false);
    expect(s.spatialIndex.has(retained)).toBe(true);
    expect(s.insertionIndex.has(retained)).toBe(true);
    expect(findCanvasInsertionTarget(s.context, s.graph, centre)).toBe(s.site);

    departure.end();
    // Pointable and droppable again at once, not a frame later.
    expect(s.spatialIndex.has(s.departing)).toBe(true);
    expect(hit()).toBe(s.departing);
    expect(findCanvasInsertionTarget(s.context, s.graph, centre)).toBe(
      s.departing,
    );
    s.harness.frame();
    for (const id of [s.departing, ...s.children.slice(1)])
      expect(s.spatialIndex.has(id)).toBe(true);
    expect(s.insertionIndex.has(s.departing)).toBe(true);
    expect(findCanvasInsertionTarget(s.context, s.graph, centre)).toBe(
      s.departing,
    );
    s.system.destroy();
    s.harness.dispose();
  });

  it('takes in what another writer adds under it while it departs', () => {
    const s = setup();
    const departure = s.harness.staging.port.beginDeparture({
      pageId: 'page',
      rootIds: [s.departing],
    });
    const late = createNode('frame', {
      transform: { x: 150, y: 150, width: 40, height: 40 },
      children: { clipContent: false },
    });
    s.graph.addNode(late, s.children[1]!);
    const grandchild = createNode('rect', {
      transform: { x: 5, y: 5, width: 10, height: 10 },
    });
    s.graph.addNode(grandchild, late.id);
    s.harness.frame();
    for (const id of [late.id, grandchild.id]) {
      expect(s.harness.staging.isStaged(id)).toBe(true);
      expect(s.spatialIndex.has(id)).toBe(false);
    }
    expect(s.insertionIndex.has(late.id)).toBe(false);
    departure.end();
    s.harness.frame();
    expect(s.spatialIndex.has(late.id)).toBe(true);
    expect(s.spatialIndex.has(grandchild.id)).toBe(true);
    // Withheld from the wire while it departed, sent once it stays.
    expect(s.harness.serializer.isEmitted(late.id)).toBe(true);
    expect(s.harness.serializer.isEmitted(grandchild.id)).toBe(true);
    s.harness.dispose();
  });

  it('takes an indexed subtree moved under it off the canvas with it', () => {
    const s = setup();
    const moved = createNode('frame', {
      transform: { x: 500, y: 500, width: 80, height: 80 },
      children: { clipContent: false },
    });
    s.graph.addNode(moved, null);
    const inner = createNode('rect', {
      transform: { x: 10, y: 10, width: 40, height: 40 },
    });
    s.graph.addNode(inner, moved.id);
    s.harness.frame();
    const innerCentre = { x: 530, y: 530 };
    const hit = (point: typeof innerCentre) =>
      hitTestGrab(s.graph, point, VIEWPORT, s.spatialIndex, new Set());
    expect(hit(innerCentre)).toBe(inner.id);

    const departure = s.harness.staging.port.beginDeparture({
      pageId: 'page',
      rootIds: [s.departing],
    });
    // A peer reparents the frame into the subtree being removed.
    s.graph.moveNode(moved.id, s.departing);
    s.harness.frame();
    expect(s.harness.staging.isStaged(moved.id)).toBe(true);
    expect(s.harness.staging.isStaged(inner.id)).toBe(true);
    // Nothing is left to point at where the frame used to be.
    expect(hit(innerCentre)).toBeNull();
    expect(hit({ x: 630, y: 630 })).toBeNull();
    departure.end();
    expect(s.spatialIndex.has(inner.id)).toBe(true);
    expect(hit(innerCentre)).toBeNull();
    expect(hit({ x: 630, y: 630 })).toBe(inner.id);
    s.system.destroy();
    s.harness.dispose();
  });

  it('omits departing entries on a full rebuild and restores survivors when it ends', () => {
    const s = setup();
    const departure = s.harness.staging.beginDeparture({
      pageId: 'page',
      rootIds: [s.departing],
    });
    s.system.update(allDirty());
    for (const id of [s.departing, ...s.children]) {
      expect(s.spatialIndex.has(id)).toBe(false);
      expect(s.insertionIndex.has(id)).toBe(false);
    }
    expect(s.spatialIndex.has(s.sibling)).toBe(true);

    departure.end();
    for (const id of [s.departing, ...s.children]) {
      expect(s.spatialIndex.has(id)).toBe(true);
      expect(s.insertionIndex.has(id)).toBe(true);
    }
    s.system.destroy();
    s.harness.dispose();
  });

  it('keeps new members hidden until both overlapping departures release them', () => {
    const s = setup();
    const outer = s.harness.staging.beginDeparture({
      pageId: 'page',
      rootIds: [s.site],
    });
    const inner = s.harness.staging.beginDeparture({
      pageId: 'page',
      rootIds: [s.departing],
    });
    const added = createNode('frame');
    s.graph.addNode(added, s.departing);
    s.harness.frame();

    outer.end();
    expect(s.harness.staging.isStaged(added.id)).toBe(true);
    expect(s.spatialIndex.has(added.id)).toBe(false);
    expect(s.insertionIndex.has(added.id)).toBe(false);
    inner.end();
    expect(s.harness.staging.isStaged(added.id)).toBe(false);
    expect(s.spatialIndex.has(added.id)).toBe(true);
    expect(s.insertionIndex.has(added.id)).toBe(true);
    s.system.destroy();
    s.harness.dispose();
  });

  it('is not a snap target of its siblings while it departs', () => {
    const s = setup();
    const targetIds = () =>
      getSnapTargets(
        s.graph,
        [s.sibling],
        withStagedRoots(s.context, [s.sibling]),
      ).map((target) => target.id);
    expect(targetIds()).toContain(s.departing);
    const departure = s.harness.staging.port.beginDeparture({
      pageId: 'page',
      rootIds: [s.departing],
    });
    expect(targetIds()).not.toContain(s.departing);
    expect(targetIds()).toContain(s.site);
    departure.end();
    expect(targetIds()).toContain(s.departing);
    s.harness.dispose();
  });
});
