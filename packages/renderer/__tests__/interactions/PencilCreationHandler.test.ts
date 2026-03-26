import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PencilCreationHandler } from '../../src/interactions/handlers/PencilCreationHandler';

function createMockContext() {
  return {
    state: {
      getActiveTool: vi.fn(() => ({ activeTool: 'pen', activeSubTool: 'pencil', pendingImage: null })),
      getToolOptions: vi.fn(() => ({ pencilSmoothing: 50 })),
      getViewport: vi.fn(() => ({ x: 0, y: 0, scale: 1 })),
      getGraph: vi.fn(() => ({ getAllNodes: () => new Map(), getRootIds: () => [] })),
      addNode: vi.fn(),
      updateComponent: vi.fn(),
      removeNode: vi.fn(),
      select: vi.fn(),
      setActiveTool: vi.fn(),
    },
    keyboard: { onKeydown: vi.fn(() => vi.fn()) },
    getPlugin: vi.fn(() => ({ setPreview: vi.fn() })),
  };
}

describe('PencilCreationHandler', () => {
  let handler: PencilCreationHandler;
  let ctx: ReturnType<typeof createMockContext>;

  beforeEach(() => {
    ctx = createMockContext();
    handler = new PencilCreationHandler();
    handler.init(ctx as any);
  });

  it('has priority 80', () => {
    expect(handler.priority).toBe(80);
  });

  it('canHandle returns true when pencil sub-tool is active', () => {
    expect(handler.canHandle(new PointerEvent('pointerdown'), document.createElement('canvas'))).toBe(true);
  });

  it('canHandle returns false when pen sub-tool is active', () => {
    ctx.state.getActiveTool.mockReturnValue({ activeTool: 'pen', activeSubTool: 'pen', pendingImage: null });
    expect(handler.canHandle(new PointerEvent('pointerdown'), document.createElement('canvas'))).toBe(false);
  });

  it('is active in draw and select modes', () => {
    expect(handler.isActiveInMode('draw')).toBe(true);
    expect(handler.isActiveInMode('select')).toBe(true);
    expect(handler.isActiveInMode('pan')).toBe(false);
  });
});
