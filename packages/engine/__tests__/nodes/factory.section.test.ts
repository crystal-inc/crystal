import { uniformValue } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';

describe('createNode("section")', () => {
  it('returns a section node with the correct shape', () => {
    const node = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.type).toBe('section');
    expect(node.components.transform).toBeDefined();
    expect(node.components.appearance).toBeDefined();
  });
  it('has a fills component with one subtle light-grey solid fill at full opacity', () => {
    const node = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.fills).toBeDefined();
    expect(node.components.fills!.fills).toHaveLength(1);
    const fill = node.components.fills!.fills[0]!;
    expect(fill.paint.type).toBe('solid');
    expect(fill.opacity).toBe(1);
  });
  it('has a white 10% opacity 1px stroke by default', () => {
    const node = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.strokes).toBeDefined();
    expect(node.components.strokes!.strokes).toHaveLength(1);
    const stroke = node.components.strokes!.strokes[0]!;
    expect(stroke.paint.type).toBe('solid');
    expect(
      (stroke.paint as { color: { r: number; g: number; b: number } }).color,
    ).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(stroke.weight).toEqual(uniformValue(1));
    expect(stroke.opacity).toBeCloseTo(0.1);
    expect(stroke.position).toBe('inside');
  });
  it('has children component with clipContent false', () => {
    const node = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.children).toBeDefined();
    expect(node.components.children!.clipContent).toBe(false);
    expect(node.components.children!.flexLayout).toBeUndefined();
  });
  it('does not carry effects, cornerRadius, cornerSmoothing, text, image, path', () => {
    const node = createNode('section', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.effects).toBeUndefined();
    expect(node.components.cornerRadius).toBeUndefined();
    expect(node.components.cornerSmoothing).toBeUndefined();
    expect(node.components.text).toBeUndefined();
    expect(node.components.image).toBeUndefined();
    expect(node.components.path).toBeUndefined();
  });
});
