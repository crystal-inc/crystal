import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { hasComponent } from '@repo/engine/nodes';
import { PencilCreationHandler } from '../../src/interactions/handlers/PencilCreationHandler';
import type { CanvasStateProvider } from '../../src/types';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;

function makeHarness() {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);

  const commit = vi.fn(async (_label: string, action: (scene: typeof graph) => void) => action(graph));
  const state = {
    getActiveTool: vi.fn(() => ({ activeTool: 'pen', activeSubTool: 'pencil' } satisfies ActiveTool)),
    getViewport: vi.fn(() => ({ x: 0, y: 0, scale: 1 })),
    getGraph: vi.fn(() => graph),
    commit,
    select: vi.fn(),
    setActiveTool: vi.fn(),
  };

  const ctx = {
    state,
    localScene,
    keyboard: { onKeydown: vi.fn(() => vi.fn()) },
    getPlugin: vi.fn(() => undefined),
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

describe('PencilCreationHandler — LocalScene ghost preview', () => {
  let harness: ReturnType<typeof makeHarness>;
  let handler: PencilCreationHandler;
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    harness = makeHarness();
    handler = new PencilCreationHandler();
    handler.init(harness.ctx as any);
    canvas = canvasWithRect();
  });

  it('writes a path ghost into LocalScene as the stroke accumulates', () => {
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }), canvas);
    handler.onPointerMove(new PointerEvent('pointermove', { clientX: 20, clientY: 30 }), canvas);
    handler.onPointerMove(new PointerEvent('pointermove', { clientX: 40, clientY: 50 }), canvas);

    const ghostIds = [...harness.localScene.ghostIds()];
    expect(ghostIds).toHaveLength(1);

    const ghost = harness.localScene.getNode(ghostIds[0]!)!;
    expect(ghost.type).toBe('path');
    expect(hasComponent(ghost, 'path')).toBe(true);

    const subPaths = ghost.components.path!.subPaths;
    expect(subPaths).toHaveLength(1);
    // Three accumulated points → three vertices on the ghost path.
    expect(subPaths[0]!.vertices).toHaveLength(3);
  });

  it('does not mutate the committed graph during drawing', () => {
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }), canvas);
    handler.onPointerMove(new PointerEvent('pointermove', { clientX: 20, clientY: 30 }), canvas);

    expect(harness.graph.getAllNodes().size).toBe(0);
  });

  it('on pointerup clears the ghost and creates the real path in one commit', async () => {
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }), canvas);
    handler.onPointerMove(new PointerEvent('pointermove', { clientX: 20, clientY: 30 }), canvas);
    handler.onPointerMove(new PointerEvent('pointermove', { clientX: 40, clientY: 50 }), canvas);
    await handler.onPointerUp(new PointerEvent('pointerup', { clientX: 40, clientY: 50 }), canvas);

    // Ghost cleared.
    expect([...harness.localScene.ghostIds()]).toHaveLength(0);
    expect(harness.localScene.isEmpty()).toBe(true);

    // Real node landed in the graph with a path component.
    const nodes = [...harness.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    const real = nodes[0]!;
    expect(real.type).toBe('path');
    expect(hasComponent(real, 'path')).toBe(true);
    expect(real.components.path!.subPaths[0]!.vertices.length).toBeGreaterThanOrEqual(2);

    expect(harness.state.select).toHaveBeenCalledWith([real.id]);
    expect(harness.state.commit).toHaveBeenCalledTimes(1);
  });

  it('clears the ghost without creating a node when the stroke is a single point', () => {
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }), canvas);
    handler.onPointerUp(new PointerEvent('pointerup', { clientX: 10, clientY: 10 }), canvas);

    expect([...harness.localScene.ghostIds()]).toHaveLength(0);
    expect(harness.graph.getAllNodes().size).toBe(0);
  });

  it.each(['pointer-cancel', 'lost-capture', 'context-changed', 'destroy'] as const)(
    '%s drops the stroke without a document mutation',
    (reason) => {
      handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }), canvas);
      handler.onPointerMove(new PointerEvent('pointermove', { clientX: 20, clientY: 30 }), canvas);

      if (reason === 'destroy') handler.destroy();
      else handler.onCancel(reason);

      expect(harness.graph.getAllNodes().size).toBe(0);
      expect(harness.state.commit).not.toHaveBeenCalled();
      expect(harness.localScene.isEmpty()).toBe(true);
    },
  );
});
