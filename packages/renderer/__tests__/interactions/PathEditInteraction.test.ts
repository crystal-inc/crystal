import { describe, it, expect, vi } from 'vitest';
import { PathEditInteraction } from '../../src/interactions/gestures/PathEditInteraction';

function createMockContext(editingPathId: string | null = 'path_1') {
  return {
    state: {
      getEditingPathId: vi.fn(() => editingPathId),
      setEditingPathId: vi.fn(),
      getScene: vi.fn(() => ({
        nodes: new Map([['path_1', {
          id: 'path_1',
          type: 'path',
          components: {
            transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
            appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
            path: {
              subPaths: [{
                vertices: [
                  { x: 0, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
                  { x: 50, y: 50, handleIn: null, handleOut: null, vertexType: 'straight' },
                  { x: 100, y: 0, handleIn: null, handleOut: null, vertexType: 'straight' },
                ],
                closed: false,
              }],
              fillRule: 'nonzero',
            },
          },
        }]]),
      })),
      updateComponent: vi.fn(),
      getViewport: vi.fn(() => ({ x: 0, y: 0, scale: 1 })),
    },
    keyboard: { onKeydown: vi.fn(() => vi.fn()) },
  };
}

describe('PathEditInteraction', () => {
  it('can be instantiated', () => {
    const ctx = createMockContext();
    const interaction = new PathEditInteraction(ctx as any);
    expect(interaction).toBeDefined();
  });

  it('onPointerDown returns true when clicking near a vertex', () => {
    const ctx = createMockContext();
    const interaction = new PathEditInteraction(ctx as any);
    const event = new PointerEvent('pointerdown');
    const result = interaction.onPointerDown(event, { x: 2, y: 2 }, {} as DOMRect);
    expect(result).toBe(true);
  });

  it('onPointerDown returns false when clicking far from any vertex', () => {
    const ctx = createMockContext();
    const interaction = new PathEditInteraction(ctx as any);
    const event = new PointerEvent('pointerdown');
    const result = interaction.onPointerDown(event, { x: 500, y: 500 }, {} as DOMRect);
    expect(result).toBe(false);
  });

  it('returns false and exits edit mode when not near any element', () => {
    const ctx = createMockContext();
    const interaction = new PathEditInteraction(ctx as any);
    interaction.onPointerDown(new PointerEvent('pointerdown'), { x: 500, y: 500 }, {} as DOMRect);
    expect(ctx.state.setEditingPathId).toHaveBeenCalledWith(null);
  });

  it('returns false when no path is being edited', () => {
    const ctx = createMockContext(null);
    const interaction = new PathEditInteraction(ctx as any);
    const result = interaction.onPointerDown(new PointerEvent('pointerdown'), { x: 0, y: 0 }, {} as DOMRect);
    expect(result).toBe(false);
  });
});
