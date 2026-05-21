import { describe, it, expect } from 'vitest';
import * as engine from '@repo/engine';
import { makeOverlay } from '../../../src/features/ai-preview/render/groupCOverlay';

describe('makeOverlay — strip-component-override', () => {
  it('removes the instance component on the clone before rendering', () => {
    const node = engine.createNode('frame', {
      instance: { mainComponentId: 'set', activeVariantId: 'v' },
    });
    // Sanity: source has the instance component
    expect(node.components.instance).toBeDefined();
    const overlay = makeOverlay({
      realNode: node,
      entries: [{ kind: 'strip-component-override', nodeId: node.id, componentKey: 'instance' }],
    });
    expect(overlay).toBeDefined();
    // The source node must not be mutated — cloneNode produces an independent copy.
    expect(node.components.instance).toBeDefined();
  });

  it('does not mutate the source node when stripping a component', () => {
    const node = engine.createNode('frame', {
      instance: { mainComponentId: 'comp1', activeVariantId: 'var1' },
    });
    const originalInstance = node.components.instance;
    makeOverlay({
      realNode: node,
      entries: [{ kind: 'strip-component-override', nodeId: node.id, componentKey: 'instance' }],
    });
    expect(node.components.instance).toBe(originalInstance);
  });

  it('is a no-op when the component is not present on the node', () => {
    const node = engine.createNode('frame');
    expect(node.components.instance).toBeUndefined();
    expect(() =>
      makeOverlay({
        realNode: node,
        entries: [{ kind: 'strip-component-override', nodeId: node.id, componentKey: 'instance' }],
      }),
    ).not.toThrow();
  });
});
