import { describe, it, expect, beforeEach } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';
import { hasComponent } from '../../src/nodes/guards';

describe('cornerSmoothing component', () => {
  let counter = 0;
  beforeEach(() => {
    counter = 0;
    setIdGenerator(() => `test_${++counter}`);
  });

  it('rect has cornerSmoothing defaulting to 0', () => {
    const node = createNode('rect');
    expect(hasComponent(node, 'cornerSmoothing')).toBe(true);
    if (hasComponent(node, 'cornerSmoothing')) {
      expect(node.components.cornerSmoothing.cornerSmoothing).toBe(0);
    }
  });

  it('frame has cornerSmoothing defaulting to 0', () => {
    const node = createNode('frame');
    expect(hasComponent(node, 'cornerSmoothing')).toBe(true);
    if (hasComponent(node, 'cornerSmoothing')) {
      expect(node.components.cornerSmoothing.cornerSmoothing).toBe(0);
    }
  });

  it('image has cornerSmoothing defaulting to 0', () => {
    const node = createNode('image');
    expect(hasComponent(node, 'cornerSmoothing')).toBe(true);
    if (hasComponent(node, 'cornerSmoothing')) {
      expect(node.components.cornerSmoothing.cornerSmoothing).toBe(0);
    }
  });

  it('ellipse does not have cornerSmoothing', () => {
    const node = createNode('ellipse');
    expect(hasComponent(node, 'cornerSmoothing')).toBe(false);
  });

  it('text does not have cornerSmoothing', () => {
    const node = createNode('text');
    expect(hasComponent(node, 'cornerSmoothing')).toBe(false);
  });

  it('accepts cornerSmoothing override', () => {
    const node = createNode('rect', undefined, {
      cornerSmoothing: { cornerSmoothing: 0.6 },
    });
    if (hasComponent(node, 'cornerSmoothing')) {
      expect(node.components.cornerSmoothing.cornerSmoothing).toBe(0.6);
    }
  });
});
