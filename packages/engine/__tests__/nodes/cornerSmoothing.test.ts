import { describe, it, expect, beforeEach } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';
import { hasComponent } from '../../src/nodes/guards';

describe('cornerSmoothing component', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `test_${++counter}`);
  });

  const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

  it('creates supported shapes with zero corner smoothing by default', () => {
    for (const type of ['rect', 'frame', 'image'] as const) {
      const node = createNode(type, { transform });
      expect(node.components.cornerSmoothing?.cornerSmoothing, type).toBe(0);
    }
  });

  it('does not attach corner smoothing to an ellipse or text', () => {
    for (const type of ['ellipse', 'text'] as const) {
      expect(hasComponent(createNode(type, { transform }), 'cornerSmoothing'), type).toBe(false);
    }
  });

  it('applies the requested rectangle smoothing', () => {
    const node = createNode('rect', {
      transform,
      cornerSmoothing: { cornerSmoothing: 0.6 },
    });
    expect(node.components.cornerSmoothing?.cornerSmoothing).toBe(0.6);
  });
});
