/**
 * SceneGeometrySystem — remembered container sizes cost what changed.
 *
 * Every frame compares each container's size now with the size it had at the
 * end of the last frame. Both maps are kept up to date through the frame's
 * dirty ids; only a whole-scene frame (or a rebind) reads every container.
 */
import { describe, it, expect, vi } from 'vitest';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode, type NodeComponents } from '@repo/engine/nodes';
import { SceneGeometrySystem } from '../../src/systems/SceneGeometryProjection';
import type { DirtyFlags } from '../../src/types';
import { geometryTestScene } from './_geometryTestScene';

function dirtyFor(
  nodeId: string,
  touched: readonly (keyof NodeComponents)[],
): DirtyFlags {
  return {
    isEmpty: false,
    nodes: new Set([nodeId]),
    nodeTouches: new Map([[nodeId, new Set(touched)]]),
    viewport: false,
    selection: false,
    background: false,
    cursor: false,
    editing: false,
    tokens: false,
    presence: false,
  };
}

function scene(frames: number) {
  const graph = createStandaloneSceneGraph();
  const ids: string[] = [];
  for (let i = 0; i < frames; i++) {
    const frame = createNode('frame', {
      transform: { x: i * 200, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(frame);
    graph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 10, width: 20, height: 20, rotation: 0 },
      }),
      frame.id,
    );
    ids.push(frame.id);
  }
  return { graph, ids };
}

function context(
  graph: ReturnType<typeof createStandaloneSceneGraph>,
  canProject: () => boolean,
) {
  return {
    localScene: geometryTestScene(graph),
    state: {
      getGraph: () => graph,
      getEditingState: () => ({ nodeId: null }),
      canProjectDerivedGeometry: canProject,
      updateComponent: (id: string, key: never, partial: never) =>
        graph.updateComponent(id, key, partial),
      commitEphemeral: (fn: () => void) => fn(),
    },
  } as never;
}

const captures = () =>
  vi.spyOn(
    SceneGeometrySystem.prototype as unknown as {
      captureContainerSizes(graph: unknown): Map<string, unknown>;
    },
    'captureContainerSizes',
  );

describe('SceneGeometrySystem container sizes', () => {
  it('reads no unrelated container on an incremental frame', () => {
    const { graph, ids } = scene(50);
    const system = new SceneGeometrySystem();
    system.init(context(graph, () => true));
    system.update();
    const sizes = system as unknown as {
      containerSizes: Map<string, { width: number }>;
      previousContainerSizes: Map<string, { width: number }>;
    };
    const current = sizes.containerSizes;
    const previous = sizes.previousContainerSizes;
    const capture = captures();
    try {
      for (let step = 1; step <= 5; step++) {
        graph.updateComponent(ids[step]!, 'transform', { width: 100 + step });
        system.update(dirtyFor(ids[step]!, ['transform']));
        expect(system.takeFrameStats().passes).toBeGreaterThan(0);
        expect(previous.get(ids[step]!)?.width).toBe(100 + step);
      }
      expect(capture).not.toHaveBeenCalled();
      // Updated in place: no frame copied either map.
      expect(sizes.containerSizes).toBe(current);
      expect(sizes.previousContainerSizes).toBe(previous);
    } finally {
      capture.mockRestore();
      system.destroy();
    }
  });

  it('captures once while derived geometry is suspended, then follows edits', () => {
    const { graph, ids } = scene(50);
    let suspended = false;
    const system = new SceneGeometrySystem();
    system.init(context(graph, () => !suspended));
    system.update();
    suspended = true;
    const capture = captures();
    try {
      for (let step = 1; step <= 5; step++) {
        graph.updateComponent(ids[step]!, 'transform', { width: 100 + step });
        system.update(dirtyFor(ids[step]!, ['transform']));
      }
      expect(capture).toHaveBeenCalledTimes(1);
      // Resuming reads every container once more, through the geometry view.
      suspended = false;
      graph.updateComponent(ids[0]!, 'transform', { width: 150 });
      system.update(dirtyFor(ids[0]!, ['transform']));
      expect(capture).toHaveBeenCalledTimes(2);
    } finally {
      capture.mockRestore();
      system.destroy();
    }
  });
});
