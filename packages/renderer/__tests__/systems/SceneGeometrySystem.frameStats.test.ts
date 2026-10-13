import { geometryTestScene } from './_geometryTestScene';
/**
 * SceneGeometrySystem — the per-frame counters the profiler drains.
 *
 * These are the numbers that tell a settled scene from one rewriting itself:
 * a fixpoint that keeps writing patches bumps the graph version, which the next
 * dirty poll reads as a change, which runs the fixpoint again. The counters make
 * that loop countable; the milliseconds spent producing the patches do not.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  SceneGeometryProjection,
  SceneGeometrySystem,
} from '../../src/systems/SceneGeometryProjection';
import { GeometryResourcePendingError } from '../../src/geometry-projection';
import type { DirtyFlags } from '../../src/types';

/** A dirty set naming one node — enough to make the systems pass run. */
function dirtyFor(nodeId: string): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set([nodeId]),
    nodeTouches: new Map(),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

function makeContext(g: ReturnType<typeof createStandaloneSceneGraph>) {
  const commitEphemeral = vi.fn((fn: () => void) => fn());
  return {
    localScene: geometryTestScene(g),
    state: {
      getGraph: () => g,
      getEditingState: () => ({ nodeId: null }),
      updateComponent: (id: string, key: never, partial: never) =>
        g.updateComponent(id, key, partial),
      commitEphemeral,
    },
  } as never;
}

/** A group that does not yet hug its child — one refit's worth of work. */
function graphNeedingOneRefit() {
  const g = createStandaloneSceneGraph();
  const group = createNode('group', {
    transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
  });
  g.addNode(group);
  const child = createNode('rect', {
    transform: { x: 30, y: 40, width: 100, height: 80, rotation: 0 },
  });
  g.addNode(child, group.id);
  return { graph: g, groupId: group.id, childId: child.id };
}

describe('SceneGeometrySystem per-frame counters', () => {
  it('counts the patches and passes of a frame that had work to do', () => {
    const { graph } = graphNeedingOneRefit();
    const system = new SceneGeometrySystem();
    system.init(makeContext(graph));

    system.update();

    const stats = system.takeFrameStats();
    expect(stats.patches).toBeGreaterThan(0);
    expect(stats.passes).toBeGreaterThan(0);
    expect(stats.nonConvergence).toBe(0);
  });

  it('does not count a resource-pending diagnostic as non-convergence', () => {
    const { graph } = graphNeedingOneRefit();
    const projection = new SceneGeometryProjection({
      stages: [
        {
          name: 'pending-font',
          project() {
            throw new GeometryResourcePendingError('font:Inter:400:normal');
          },
        },
      ],
    });
    const system = new SceneGeometrySystem(projection);
    system.init(makeContext(graph));

    system.update();

    expect(system.takeFrameStats().nonConvergence).toBe(0);
  });

  it('reports nothing written once the scene has settled', () => {
    const { graph, childId } = graphNeedingOneRefit();
    const system = new SceneGeometrySystem();
    system.init(makeContext(graph));

    system.update();
    system.takeFrameStats();
    // Run the projection again against a settled scene. The dirty set is what
    // makes it run — nothing changed, so it must find nothing to write.
    system.update(dirtyFor(childId));

    const settled = system.takeFrameStats();
    expect(settled.patches).toBe(0);
    expect(settled.passes).toBeGreaterThan(0);
  });

  it('drains, so a frame the systems pass sat out reports zeros', () => {
    const { graph } = graphNeedingOneRefit();
    const system = new SceneGeometrySystem();
    system.init(makeContext(graph));

    system.update();
    const worked = system.takeFrameStats();
    const undrained = system.takeFrameStats();

    expect(worked.patches).toBeGreaterThan(0);
    expect(undrained).toEqual({
      patches: 0,
      passes: 0,
      nonConvergence: 0,
      stages: [],
    });
  });

  it('distinguishes a projection that did not run from one that converged at once', () => {
    const { graph } = graphNeedingOneRefit();
    const system = new SceneGeometrySystem();
    system.init(makeContext(graph));

    system.update();
    system.takeFrameStats();
    // Nothing dirty and no version change since the last run — the projection
    // is skipped, which is a different report from converging immediately.
    system.update();

    expect(system.takeFrameStats().passes).toBe(0);
  });
});

describe('geometry fixpoint stage timing', () => {
  it('reports nothing until it is asked to measure', () => {
    const { graph } = graphNeedingOneRefit();
    const system = new SceneGeometrySystem();
    system.init(makeContext(graph));

    system.update();

    expect(system.takeFrameStats().stages).toEqual([]);
  });

  it('names every stage that ran once measurement is on', () => {
    const { graph } = graphNeedingOneRefit();
    const system = new SceneGeometrySystem();
    system.init(makeContext(graph));
    system.setMeasureStages(true);

    system.update();

    const { stages } = system.takeFrameStats();
    expect(stages.length).toBeGreaterThan(0);
    // A name per stage, no duplicates: the durations are summed ACROSS passes,
    // so one entry per stage is the contract a reader relies on.
    const names = stages.map((stage) => stage.name);
    expect(new Set(names).size).toBe(names.length);
    for (const stage of stages) expect(stage.ms).toBeGreaterThanOrEqual(0);
  });

  it('stops measuring when asked to stop', () => {
    const { graph, childId } = graphNeedingOneRefit();
    const system = new SceneGeometrySystem();
    system.init(makeContext(graph));

    system.setMeasureStages(true);
    system.update();
    expect(system.takeFrameStats().stages.length).toBeGreaterThan(0);

    system.setMeasureStages(false);
    system.update(dirtyFor(childId));

    expect(system.takeFrameStats().stages).toEqual([]);
  });
});
