import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  WorldTransformCache,
  mapAffinePoint,
  nodeWorldAffine,
} from '@repo/engine/geometry';
import { hasComponent } from '@repo/engine/nodes';
import { createDefaultStroke } from '@repo/paint';
import { PencilCreationHandler } from '../../src/interactions/handlers/PencilCreationHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import type { EscapeContext } from '../../src/interactions/InteractionLayer';
import type { CanvasStateProvider } from '../../src/types';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;

function makeHarness(drawingStroke?: CanvasStateProvider['drawingStroke']) {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);

  const commit = vi.fn(
    async (_label: string, action: (scene: typeof graph) => void) =>
      action(graph),
  );
  const state = {
    drawingStroke,
    getActiveTool: vi.fn(
      () =>
        ({ activeTool: 'pen', activeSubTool: 'pencil' }) satisfies ActiveTool,
    ),
    isEditable: () => true,
    getViewport: vi.fn(() => ({ x: 0, y: 0, scale: 1 })),
    getGraph: vi.fn(() => graph),
    commit,
    select: vi.fn(),
    setActiveTool: vi.fn(),
  };

  const ctx = {
    state,
    localScene,
    worldTransformCache: new WorldTransformCache(),
    presence: { getLocalPresence: () => null },
    keyboard: { onKeydown: vi.fn(() => vi.fn()) },
    getPlugin: vi.fn(() => undefined),
    interactionTasks: new InteractionTaskScope(),
  };

  return { ctx, graph, localScene, state };
}

function canvasWithRect(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 800,
    height: 600,
  } as DOMRect);
  return canvas;
}

function escapeContext(
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
): EscapeContext {
  return {
    canvas,
    pointerEvent: new PointerEvent('pointerup', { clientX: x, clientY: y }),
  };
}

describe('PencilCreationHandler: LocalScene ghost preview', () => {
  let harness: ReturnType<typeof makeHarness>;
  let handler: PencilCreationHandler;
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    harness = makeHarness();
    handler = new PencilCreationHandler();
    handler.init(harness.ctx as any);
    canvas = canvasWithRect();
  });

  it('uses the Pencil stroke for the live preview and the committed path', async () => {
    const stroke = (value: number) => ({
      ...createDefaultStroke(),
      weight: { kind: 'uniform' as const, value },
    });
    const pen = stroke(3);
    let pencil = stroke(7);
    let refreshPencil: (() => void) | undefined;
    harness = makeHarness({
      get: (tool) => (tool === 'pencil' ? pencil : pen),
      subscribe: (tool, listener) => {
        if (tool === 'pencil') refreshPencil = listener;
        return () => {
          refreshPencil = undefined;
        };
      },
    });
    handler.init(harness.ctx as any);
    handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }),
      canvas,
    );
    handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 20, clientY: 30 }),
      canvas,
    );
    const [id] = harness.localScene.ghostIds();
    expect(
      harness.localScene.getEffectiveNode(id!)?.components.strokes?.strokes[0],
    ).toMatchObject(pencil);

    pencil = stroke(11);
    refreshPencil?.();
    expect(
      harness.localScene.getEffectiveNode(id!)?.components.strokes?.strokes[0],
    ).toMatchObject(pencil);

    await handler.onPointerUp(new PointerEvent('pointerup'), canvas);
    expect(
      harness.graph.getNode(id!)?.components.strokes?.strokes[0],
    ).toMatchObject(pencil);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    expect(refreshPencil).toBeUndefined();
  });

  it('preserves each world sample after leaving the parent at both authored rotations', async () => {
    for (const rotation of [90, 135]) {
      const frame = createNode('frame', {
        transform: { x: 100, y: 100, width: 200, height: 100, rotation },
      });
      harness.graph.addNode(frame);
      const affine = nodeWorldAffine(harness.graph, frame.id);
      const samples = [
        { x: 20, y: 20 },
        { x: 60, y: 50 },
        { x: 300, y: 150 },
      ].map((point) => mapAffinePoint(affine, point));
      handler.onPointerDown(
        new PointerEvent('pointerdown', {
          clientX: samples[0]!.x,
          clientY: samples[0]!.y,
        }),
        canvas,
      );
      for (const point of samples.slice(1))
        handler.onPointerMove(
          new PointerEvent('pointermove', {
            clientX: point.x,
            clientY: point.y,
          }),
          canvas,
        );
      await handler.onPointerUp(new PointerEvent('pointerup'), canvas);
      const path = [...harness.graph.getAllNodes().values()].find(
        (node) => node.type === 'path',
      )!;
      expect(path.parentId).toBe(frame.id);
      const vertices = path.components.path!.subPaths[0]!.vertices;
      expect(vertices).toHaveLength(samples.length);
      for (const [index, vertex] of vertices.entries()) {
        const world = mapAffinePoint(
          nodeWorldAffine(harness.graph, path.id),
          vertex,
        );
        expect(world.x).toBeCloseTo(samples[index]!.x, 8);
        expect(world.y).toBeCloseTo(samples[index]!.y, 8);
      }
      expect(handler.isInteractionActive()).toBe(false);
      expect(harness.localScene.isEmpty()).toBe(true);
      harness.graph.removeNode(frame.id);
    }
  });

  it('never places the path in either a locked or clipped container', async () => {
    for (const restriction of ['locked', 'clipped'] as const) {
      const frame = createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        ...(restriction === 'locked'
          ? { appearance: { locked: true } }
          : { children: { clipContent: true } }),
      });
      harness.graph.addNode(frame);
      if (restriction === 'clipped')
        harness.graph.addNode(
          createNode('frame', {
            transform: { x: 120, y: 0, width: 100, height: 100, rotation: 0 },
          }),
          frame.id,
        );
      const samples =
        restriction === 'locked'
          ? [
              { x: 20, y: 20 },
              { x: 40, y: 40 },
            ]
          : [
              { x: 140, y: 20 },
              { x: 160, y: 40 },
            ];
      handler.onPointerDown(
        new PointerEvent('pointerdown', {
          clientX: samples[0]!.x,
          clientY: samples[0]!.y,
        }),
        canvas,
      );
      for (const point of samples.slice(1))
        handler.onPointerMove(
          new PointerEvent('pointermove', {
            clientX: point.x,
            clientY: point.y,
          }),
          canvas,
        );
      await handler.onPointerUp(new PointerEvent('pointerup'), canvas);
      const path = [...harness.graph.getAllNodes().values()].find(
        (node) => node.type === 'path',
      )!;
      expect(path.parentId).toBeNull();
      expect(handler.isInteractionActive()).toBe(false);
      expect(harness.localScene.isEmpty()).toBe(true);
      harness.graph.removeNode(path.id);
      harness.graph.removeNode(frame.id);
    }
  });

  it('previews the sampled path without graph writes and commits it once on release', async () => {
    handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }),
      canvas,
    );
    handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 20, clientY: 30 }),
      canvas,
    );
    expect(harness.graph.getAllNodes().size).toBe(0);
    handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 40, clientY: 50 }),
      canvas,
    );

    const ghostIds = [...harness.localScene.ghostIds()];
    expect(ghostIds).toHaveLength(1);

    const ghost = harness.localScene.getNode(ghostIds[0]!)!;
    expect(ghost.type).toBe('path');
    expect(hasComponent(ghost, 'path')).toBe(true);

    const subPaths = ghost.components.path!.subPaths;
    expect(subPaths).toHaveLength(1);
    expect(subPaths[0]!.vertices).toHaveLength(3);
    expect(harness.graph.getAllNodes().size).toBe(0);

    await handler.onPointerUp(
      new PointerEvent('pointerup', { clientX: 40, clientY: 50 }),
      canvas,
    );

    // Ghost cleared.
    expect([...harness.localScene.ghostIds()]).toHaveLength(0);
    expect(harness.localScene.isEmpty()).toBe(true);

    // Real node landed in the graph with a path component.
    const nodes = [...harness.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    const real = nodes[0]!;
    expect(real.type).toBe('path');
    expect(hasComponent(real, 'path')).toBe(true);
    expect(
      real.components.path!.subPaths[0]!.vertices.length,
    ).toBeGreaterThanOrEqual(2);

    expect(harness.state.select).toHaveBeenCalledWith([
      nodeSceneTarget(real.id),
    ]);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    expect(harness.state.setActiveTool).toHaveBeenCalledWith('move');
  });

  it('Escape commits a sampled Pencil stroke once and leaves Pencil active', async () => {
    handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }),
      canvas,
    );
    handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 20, clientY: 30 }),
      canvas,
    );

    const resolution = handler.onEscape(escapeContext(canvas, 20, 30));
    await resolution.task;
    handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: 60, clientY: 70 }),
      canvas,
    );

    expect(harness.graph.getAllNodes().size).toBe(1);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    expect(harness.state.setActiveTool).not.toHaveBeenCalled();
    expect(harness.localScene.isEmpty()).toBe(true);
  });

  it('drops a one-point Pencil draft on both release and Escape without writing', async () => {
    for (const terminal of ['release', 'escape'] as const) {
      const point = { clientX: 10, clientY: 10 };
      handler.onPointerDown(new PointerEvent('pointerdown', point), canvas);
      expect(handler.isInteractionActive()).toBe(true);
      if (terminal === 'release') {
        await handler.onPointerUp(new PointerEvent('pointerup', point), canvas);
      } else {
        await handler.onEscape(escapeContext(canvas, 10, 10)).task;
      }
      expect(handler.isInteractionActive()).toBe(false);
      expect(harness.graph.getAllNodes().size).toBe(0);
      expect(harness.state.commit).not.toHaveBeenCalled();
      expect(harness.state.setActiveTool).not.toHaveBeenCalled();
      expect(harness.localScene.isEmpty()).toBe(true);
    }
  });

  it('cancels the live draft and later destroys a second live draft without committing', () => {
    for (const reason of ['pointer-cancel', 'destroy'] as const) {
      handler.onPointerDown(
        new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }),
        canvas,
      );
      handler.onPointerMove(
        new PointerEvent('pointermove', { clientX: 20, clientY: 30 }),
        canvas,
      );

      expect(handler.isInteractionActive()).toBe(true);
      if (reason === 'destroy') handler.destroy();
      else handler.onCancel(reason);

      expect(harness.graph.getAllNodes().size).toBe(0);
      expect(harness.state.commit).not.toHaveBeenCalled();
      expect(harness.localScene.isEmpty()).toBe(true);
      expect(handler.isInteractionActive()).toBe(false);
    }
  });
});
