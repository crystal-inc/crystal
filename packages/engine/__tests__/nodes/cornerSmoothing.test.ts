import { describe, it, expect, beforeEach } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared';

describe('cornerSmoothing component', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `test_${++counter}`);
  });

  const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

  it('applies the requested rectangle smoothing', () => {
    const node = createNode('rect', {
      transform,
      cornerSmoothing: { cornerSmoothing: 0.6 },
    });
    expect(node.components.cornerSmoothing?.cornerSmoothing).toBe(0.6);
  });
});
