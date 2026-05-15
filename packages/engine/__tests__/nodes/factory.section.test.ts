import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';

describe('createNode("section")', () => {
  it('returns a section node with the correct shape', () => {
    const node = createNode('section');
    expect(node.type).toBe('section');
    expect(node.components.transform).toBeDefined();
    expect(node.components.appearance).toBeDefined();
  });
  it('has a fills component with one dark-grey low-opacity fill', () => {
    const node = createNode('section');
    expect(node.components.fills).toBeDefined();
    expect(node.components.fills!.fills).toHaveLength(1);
    const fill = node.components.fills!.fills[0]!;
    expect(fill.paint.type).toBe('solid');
    expect(fill.opacity).toBeLessThan(0.2);
  });
  it('has empty strokes by default', () => {
    const node = createNode('section');
    expect(node.components.strokes?.strokes).toEqual([]);
  });
  it('has children component with clipContent false', () => {
    const node = createNode('section');
    expect(node.components.children).toBeDefined();
    expect(node.components.children!.clipContent).toBe(false);
    expect(node.components.children!.layout).toBeNull();
  });
  it('does not carry effects, cornerRadius, cornerSmoothing, text, image, path', () => {
    const node = createNode('section');
    expect(node.components.effects).toBeUndefined();
    expect(node.components.cornerRadius).toBeUndefined();
    expect(node.components.cornerSmoothing).toBeUndefined();
    expect(node.components.text).toBeUndefined();
    expect(node.components.image).toBeUndefined();
    expect(node.components.path).toBeUndefined();
  });
});
