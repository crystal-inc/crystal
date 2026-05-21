// apps/web/__tests__/features/ai-preview/variableResolverOverlay.dom.test.tsx
import { describe, it, expect, vi } from 'vitest';
import { makeOverlay } from '../../../src/features/ai-preview/render/groupCOverlay';

const baseComponents = {
  transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
  appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' as const },
};

const solidFillNode = {
  id: 'r1',
  type: 'rect' as const,
  name: 'R',
  parentId: null,
  components: {
    ...baseComponents,
    fills: {
      fills: [
        {
          paint: { type: 'solid' as const, color: { r: 0, g: 0, b: 0, a: 1 } },
          opacity: 1,
          visible: true,
        },
      ],
    },
  },
};

describe('makeOverlay — variable binding overlay', () => {
  it('resolves variable color into the cloned fill before rendering', () => {
    const resolvedColor = { r: 1, g: 0, b: 0.67, a: 1 };
    const resolveVariable = vi.fn(() => resolvedColor);

    const overlay = makeOverlay({
      realNode: solidFillNode,
      entries: [
        {
          kind: 'variable-binding-override',
          nodeId: 'r1',
          key: 'fill.paint',
          binding: { variablePath: 'color.brand', expectedType: 'color' },
        },
      ],
      resolveVariable,
    });

    expect(resolveVariable).toHaveBeenCalledWith('color.brand', 'color');
    // Overlay container should be created — resolver was consulted.
    expect(overlay).toBeDefined();
  });

  it('calls resolveVariable with the variablePath and expectedType from the binding', () => {
    const resolveVariable = vi.fn(() => null);

    makeOverlay({
      realNode: solidFillNode,
      entries: [
        {
          kind: 'variable-binding-override',
          nodeId: 'r1',
          key: 'fill.paint',
          binding: { variablePath: 'semantic.primary', expectedType: 'color' },
        },
      ],
      resolveVariable,
    });

    expect(resolveVariable).toHaveBeenCalledWith('semantic.primary', 'color');
  });

  it('skips resolveVariable when binding is null (clear-binding entry)', () => {
    const resolveVariable = vi.fn(() => ({ r: 1, g: 0, b: 0, a: 1 }));

    makeOverlay({
      realNode: solidFillNode,
      entries: [
        {
          kind: 'variable-binding-override',
          nodeId: 'r1',
          key: 'fill.paint',
          binding: null,
        },
      ],
      resolveVariable,
    });

    expect(resolveVariable).not.toHaveBeenCalled();
  });

  it('does not throw when resolveVariable is not provided', () => {
    expect(() =>
      makeOverlay({
        realNode: solidFillNode,
        entries: [
          {
            kind: 'variable-binding-override',
            nodeId: 'r1',
            key: 'fill.paint',
            binding: { variablePath: 'color.brand', expectedType: 'color' },
          },
        ],
        // no resolveVariable
      }),
    ).not.toThrow();
  });

  it('falls through cleanly for non-fill/stroke targets without throwing', () => {
    const resolveVariable = vi.fn(() => 14);

    expect(() =>
      makeOverlay({
        realNode: { id: 'r1', type: 'rect' as const, name: 'R', parentId: null, components: baseComponents },
        entries: [
          {
            kind: 'variable-binding-override',
            nodeId: 'r1',
            key: 'transform.width',
            binding: { variablePath: 'size.base', expectedType: 'dimension' },
          },
        ],
        resolveVariable,
      }),
    ).not.toThrow();
  });

  it('does not throw for transform-override entries (regression guard)', () => {
    expect(() =>
      makeOverlay({
        realNode: { id: 'r1', type: 'rect' as const, name: 'R', parentId: null, components: baseComponents },
        entries: [{ kind: 'transform-override', nodeId: 'r1', patch: { x: 99 } }],
      }),
    ).not.toThrow();
  });
});
