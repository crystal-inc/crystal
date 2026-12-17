import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isInputOwnedEvent } from '@repo/shared';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createNode } from '@repo/engine/nodes';
import {
  WorldTransformCache,
  mapAffinePoint,
  nodeWorldAffine,
} from '@repo/engine/geometry';
import { PenCreationHandler } from '../../src/interactions/handlers/PenCreationHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import { KeyboardEmitter } from '../../src/core/KeyboardEmitter';
import type { EscapeContext } from '../../src/interactions/InteractionLayer';
import type { CanvasStateProvider } from '../../src/types';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;

function makeHarness() {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);
  const commit = vi.fn(
    async (_label: string, action: (scene: typeof graph) => void) =>
      action(graph),
  );
  const keyboard = new KeyboardEmitter();
  keyboard.start();
  const state = {
    getActiveTool: vi.fn(
      () => ({ activeTool: 'pen', activeSubTool: 'pen' }) satisfies ActiveTool,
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
    keyboard,
    getPlugin: vi.fn(() => undefined),
    interactionTasks: new InteractionTaskScope(),
  };
  return {
    ctx,
    graph,
    localScene,
    state,
    keyboard,
    press: (key: string, init: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', {
        key,
        cancelable: true,
        ...init,
      });
      window.dispatchEvent(event);
      return event;
    },
  };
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

function click(
  handler: PenCreationHandler,
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
): void {
  handler.onPointerDown(
    new PointerEvent('pointerdown', { clientX: x, clientY: y }),
    canvas,
  );
  handler.onPointerUp(
    new PointerEvent('pointerup', { clientX: x, clientY: y }),
    canvas,
  );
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

describe('PenCreationHandler: staged path creation', () => {
  let harness: ReturnType<typeof makeHarness>;
  let handler: PenCreationHandler;
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    harness = makeHarness();
    handler = new PenCreationHandler();
    handler.init(harness.ctx as any);
    canvas = canvasWithRect();
  });

  afterEach(() => harness.keyboard.destroy());

  it('keeps a dragged bezier handle under the world pointer inside a transformed parent', async () => {
    const frame = createNode('frame', {
      transform: {
        x: 100,
        y: 100,
        width: 200,
        height: 100,
        rotation: 90,
        skew: 20,
      },
    });
    harness.graph.addNode(frame);
    const anchor = mapAffinePoint(nodeWorldAffine(harness.graph, frame.id), {
      x: 20,
      y: 20,
    });
    const handle = { x: anchor.x + 40, y: anchor.y + 20 };
    handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: anchor.x, clientY: anchor.y }),
      canvas,
    );
    handler.onPointerMove(
      new PointerEvent('pointermove', { clientX: handle.x, clientY: handle.y }),
      canvas,
    );
    const preview = handler.getPenPreviewState()!;
    const previewVertex = preview.vertices[0]!;
    const previewHandle = mapAffinePoint(preview.parentWorldAffine, {
      x: previewVertex.x + previewVertex.handleOut!.x,
      y: previewVertex.y + previewVertex.handleOut!.y,
    });
    expect(previewHandle.x).toBeCloseTo(handle.x, 8);
    expect(previewHandle.y).toBeCloseTo(handle.y, 8);
    handler.onPointerUp(new PointerEvent('pointerup'), canvas);
    click(handler, canvas, anchor.x + 100, anchor.y + 50);
    await handler.onEscape(escapeContext(canvas, anchor.x + 100, anchor.y + 50))
      .task;
    const path = [...harness.graph.getAllNodes().values()].find(
      (node) => node.type === 'path',
    )!;
    const vertex = path.components.path!.subPaths[0]!.vertices[0]!;
    const worldHandle = mapAffinePoint(
      nodeWorldAffine(harness.graph, path.id),
      { x: vertex.x + vertex.handleOut!.x, y: vertex.y + vertex.handleOut!.y },
    );
    const worldAnchor = mapAffinePoint(
      nodeWorldAffine(harness.graph, path.id),
      vertex,
    );
    expect(worldHandle.x - worldAnchor.x).toBeCloseTo(handle.x - anchor.x, 8);
    expect(worldHandle.y - worldAnchor.y).toBeCloseTo(handle.y - anchor.y, 8);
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
      for (const point of samples) click(handler, canvas, point.x, point.y);
      await handler.onEscape(
        escapeContext(canvas, samples.at(-1)!.x, samples.at(-1)!.y),
      ).task;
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
      for (const point of samples) click(handler, canvas, point.x, point.y);
      await handler.onEscape(
        escapeContext(canvas, samples.at(-1)!.x, samples.at(-1)!.y),
      ).task;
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

  it('keeps the existing Shift-constrained mirrored Pen handles after sharing angle geometry', async () => {
    handler.onPointerDown(
      new PointerEvent('pointerdown', { clientX: 100, clientY: 100 }),
      canvas,
    );
    handler.onPointerMove(
      new PointerEvent('pointermove', {
        clientX: 180,
        clientY: 160,
        shiftKey: true,
      }),
      canvas,
    );
    handler.onPointerUp(
      new PointerEvent('pointerup', { clientX: 180, clientY: 160 }),
      canvas,
    );
    click(handler, canvas, 300, 100);
    const resolution = handler.onEscape(escapeContext(canvas, 300, 100));
    await resolution.task;
    const vertex = [...harness.graph.getAllNodes().values()][0]!.components
      .path!.subPaths[0]!.vertices[0]!;
    expect(vertex.handleOut!.x).toBeCloseTo(70.71067811865476, 10);
    expect(vertex.handleOut!.y).toBeCloseTo(70.71067811865476, 10);
    expect(vertex.handleIn!.x).toBeCloseTo(-70.71067811865476, 10);
    expect(vertex.handleIn!.y).toBeCloseTo(-70.71067811865476, 10);
  });

  it('declines idle Escape, drops a one-point draft and settles two and three points exactly once', async () => {
    expect(handler.onEscape(escapeContext(canvas, 0, 0))).toEqual({
      handled: false,
      releasePointer: false,
    });
    expect(harness.graph.getAllNodes().size).toBe(0);
    expect(harness.state.commit).not.toHaveBeenCalled();
    expect(harness.state.setActiveTool).not.toHaveBeenCalled();

    click(handler, canvas, 10, 10);
    await handler.onEscape(escapeContext(canvas, 10, 10)).task;
    expect(harness.graph.getAllNodes().size).toBe(0);
    expect(harness.state.commit).not.toHaveBeenCalled();
    expect(harness.localScene.isEmpty()).toBe(true);
    expect(harness.state.setActiveTool).not.toHaveBeenCalled();

    for (const samples of [
      [
        [10, 10],
        [80, 30],
      ],
      [
        [140, 120],
        [80, 30],
        [120, 90],
      ],
    ] as const) {
      for (const [x, y] of samples) click(handler, canvas, x, y);
      expect(harness.graph.getAllNodes().size).toBe(0);
      expect([...harness.localScene.ghostIds()]).toHaveLength(1);
      expect(harness.state.commit).not.toHaveBeenCalled();

      const [x, y] = samples.at(-1)!;
      await handler.onEscape(escapeContext(canvas, x, y)).task;
      handler.onPointerMove(
        new PointerEvent('pointermove', { clientX: 120, clientY: 90 }),
        canvas,
      );
      expect(harness.graph.getAllNodes().size).toBe(1);
      const node = [...harness.graph.getAllNodes().values()][0]!;
      expect(node.components.path?.subPaths[0]?.closed).toBe(false);
      expect(node.components.path?.subPaths[0]?.vertices).toHaveLength(
        samples.length,
      );
      expect(harness.state.commit).toHaveBeenCalledTimes(1);
      expect(harness.localScene.isEmpty()).toBe(true);
      expect(harness.state.setActiveTool).not.toHaveBeenCalled();
      harness.graph.removeNode(node.id);
      harness.state.commit.mockClear();
    }
  });

  it('clicking the first point closes and commits the path', async () => {
    click(handler, canvas, 10, 10);
    click(handler, canvas, 80, 10);
    click(handler, canvas, 50, 70);
    click(handler, canvas, 10, 10);

    await vi.waitFor(() => expect(harness.graph.getAllNodes().size).toBe(1));
    const node = [...harness.graph.getAllNodes().values()][0]!;
    expect(node.components.path?.subPaths[0]?.closed).toBe(true);
    expect(node.components.path?.subPaths[0]?.vertices).toHaveLength(3);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(harness.state.setActiveTool).toHaveBeenCalledWith('move'),
    );
  });

  it('Enter commits the open path and returns to Move', async () => {
    click(handler, canvas, 10, 10);
    click(handler, canvas, 80, 30);

    harness.press('Enter');
    await vi.waitFor(() => expect(harness.graph.getAllNodes().size).toBe(1));

    expect(harness.state.commit).toHaveBeenCalledTimes(1);
    await vi.waitFor(() =>
      expect(harness.state.setActiveTool).toHaveBeenCalledWith('move'),
    );
  });

  it('Cmd+Z takes back the last point and nothing else while a path is drawn', async () => {
    // The editor's undo shortcut listens on window, registered before the canvas.
    const documentUndo = vi.fn();
    const shortcut = (event: KeyboardEvent) => {
      if (!isInputOwnedEvent(event) && event.key === 'z') documentUndo();
    };
    harness.keyboard.destroy();
    window.addEventListener('keydown', shortcut);
    harness.keyboard.start();
    try {
      click(handler, canvas, 10, 10);
      click(handler, canvas, 80, 30);
      click(handler, canvas, 50, 70);

      // jsdom is not Apple: the primary modifier is Ctrl.
      harness.press('z', { ctrlKey: true });
      expect(documentUndo).not.toHaveBeenCalled();
      // Cmd+Shift+Z is redo, not the pen's: it leaves the draft alone.
      harness.press('z', { ctrlKey: true, shiftKey: true });
      expect(documentUndo).toHaveBeenCalledTimes(1);

      harness.press('Enter');
      await vi.waitFor(() =>
        expect(harness.graph.getAllNodes().size).toBe(1),
      );
      const node = [...harness.graph.getAllNodes().values()][0]!;
      expect(node.components.path?.subPaths[0]?.vertices).toHaveLength(2);
    } finally {
      window.removeEventListener('keydown', shortcut);
    }
  });

  it('cancels the live draft and later destroys a second live draft without committing', () => {
    for (const reason of ['pointer-cancel', 'destroy'] as const) {
      click(handler, canvas, 10, 10);
      click(handler, canvas, 80, 30);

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
