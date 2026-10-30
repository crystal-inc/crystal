import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PenCreationHandler } from '../../src/interactions/handlers/PenCreationHandler';
import type { CanvasStateProvider } from '../../src/types';
import { WorldTransformCache } from '@repo/engine/geometry';
import { LocalScene } from '@repo/engine/scene';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { nodeSelection } from '../_sceneSelection';

type ActiveTool = ReturnType<CanvasStateProvider['getActiveTool']>;

function createMockContext() {
  const graph = createStandaloneSceneGraph();
  const addedNodes: any[] = [];
  const updatedComponents: any[] = [];
  return {
    state: {
      getActiveTool: vi.fn(() => ({ activeTool: 'pen', activeSubTool: 'pen' } satisfies ActiveTool)),
      isEditable: () => true,
      getViewport: vi.fn(() => ({ x: 0, y: 0, scale: 1 })),
      getScene: vi.fn(() => ({ nodes: new Map(), rootIds: [] })),
      getGraph: vi.fn(() => graph),
      getSelection: vi.fn(() => nodeSelection()),
      addNode: vi.fn((node: any) => addedNodes.push(node)),
      updateComponent: vi.fn((...args: any[]) => updatedComponents.push(args)),
      removeNode: vi.fn(),
      select: vi.fn(),
      setActiveTool: vi.fn(),
      clearSelection: vi.fn(),
    },
    keyboard: {
      onKeydown: vi.fn(() => vi.fn()),
    },
    localScene: new LocalScene(graph),
    worldTransformCache: new WorldTransformCache(),
    presence: { getLocalPresence: () => null },
    getPlugin: vi.fn(() => ({ setPreview: vi.fn() })),
    addedNodes,
    updatedComponents,
  };
}

describe('PenCreationHandler', () => {
  let handler: PenCreationHandler;
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
    handler = new PenCreationHandler();
    handler.init(ctx as any);
  });

  it('has priority 80', () => {
    expect(handler.priority).toBe(80);
  });

  it('canHandle returns true when pen tool is active', () => {
    const event = new PointerEvent('pointerdown');
    expect(handler.canHandle(event, document.createElement('canvas'))).toBe(true);
  });

  it('canHandle returns false when different tool is active', () => {
    ctx.state.getActiveTool.mockReturnValue({ activeTool: 'move', activeSubTool: '' } satisfies ActiveTool);
    const event = new PointerEvent('pointerdown');
    expect(handler.canHandle(event, document.createElement('canvas'))).toBe(false);
  });

  it('canHandle returns true during active drawing even if tool changes', () => {
    const canvas = document.createElement('canvas');
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 800, height: 600 } as DOMRect);
    handler.onPointerDown(new PointerEvent('pointerdown', { clientX: 100, clientY: 100 }), canvas);
    handler.onPointerUp(new PointerEvent('pointerup'), canvas);

    ctx.state.getActiveTool.mockReturnValue({ activeTool: 'move', activeSubTool: '' } satisfies ActiveTool);
    expect(handler.canHandle(new PointerEvent('pointerdown'), canvas)).toBe(true);
  });

  it('is active in draw and select modes', () => {
    expect(handler.isActiveInMode('draw')).toBe(true);
    expect(handler.isActiveInMode('select')).toBe(true);
    expect(handler.isActiveInMode('pan')).toBe(false);
  });
});
