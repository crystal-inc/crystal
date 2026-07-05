import { describe, it, expect, vi, beforeEach } from 'vitest';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { hasComponent } from '@repo/engine/nodes';
import { PenCreationHandler } from '../../src/interactions/handlers/PenCreationHandler';
import type { CanvasStateProvider } from '../../src/types';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;

function makeHarness() {
  const graph = createStandaloneSceneGraph();
  const localScene = new LocalScene(graph);

  const state = {
    getActiveTool: vi.fn(() => ({ activeTool: 'pen', activeSubTool: 'pen' } satisfies ActiveTool)),
    getViewport: vi.fn(() => ({ x: 0, y: 0, scale: 1 })),
    getGraph: vi.fn(() => graph),
    getSelection: vi.fn(() => ({ selectedIds: new Set(), hoveredId: null, dropTargetFrameId: null })),
    addNode: vi.fn((node: any, parentId?: string | null) => graph.addNode(node, parentId ?? null)),
    updateComponent: vi.fn((id: string, key: any, partial: any) =>
      graph.updateComponent(id, key, partial),
    ),
    removeNode: vi.fn((id: string) => graph.removeNode(id)),
    select: vi.fn(),
    setActiveTool: vi.fn(),
    clearSelection: vi.fn(),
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

describe('PenCreationHandler — path silhouette is a real graph node', () => {
  let harness: ReturnType<typeof makeHarness>;
  let handler: PenCreationHandler;
  let canvas: HTMLCanvasElement;

  beforeEach(() => {
    harness = makeHarness();
    handler = new PenCreationHandler();
    handler.init(harness.ctx as any);
    canvas = canvasWithRect();
  });

  it('creates the real path node on first click (silhouette painted by render-core, not a ghost)', () => {
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }), canvas);
    handler.onPointerUp(new PointerEvent('pointerup', { clientX: 10, clientY: 10 }), canvas);

    const nodes = [...harness.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.type).toBe('path');
    // The pen does NOT stage a LocalScene ghost for its silhouette — the real
    // node carries the path geometry, so render-core paints it directly.
    expect([...harness.localScene.ghostIds()]).toHaveLength(0);
  });

  it('updates the real path node geometry as vertices are placed', () => {
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 10, clientY: 10 }), canvas);
    handler.onPointerUp(new PointerEvent('pointerup', { clientX: 10, clientY: 10 }), canvas);
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 100, clientY: 100 }), canvas);
    handler.onPointerUp(new PointerEvent('pointerup', { clientX: 100, clientY: 100 }), canvas);

    const nodes = [...harness.graph.getAllNodes().values()];
    expect(nodes).toHaveLength(1);
    const node = nodes[0]!;
    expect(hasComponent(node, 'path')).toBe(true);
    // Two clicks → a two-vertex sub-path on the live (real) node.
    expect(node.components.path!.subPaths[0]!.vertices).toHaveLength(2);
    // No silhouette ghost — the overlay stays empty for the pen.
    expect(harness.localScene.isEmpty()).toBe(true);
  });
});
