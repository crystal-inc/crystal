import { describe, expect, it } from 'vitest';
import {
  canNodeTypeCarryComponent,
  NODE_TYPES,
} from '../../../src/nodes/typeConfig';
import { createTestNode } from '../../../src/testing';

describe('canNodeTypeCarryComponent', () => {
  it('allows every component the type factory attaches by default', () => {
    for (const type of NODE_TYPES) {
      for (const key of Object.keys(createTestNode(type).components)) {
        expect(
          canNodeTypeCarryComponent(type, key as never),
          `${type} should support its own default component "${key}"`,
        ).toBe(true);
      }
    }
  });

  it('restricts content components to the shapes that model them', () => {
    expect(canNodeTypeCarryComponent('text', 'text')).toBe(true);
    expect(canNodeTypeCarryComponent('frame', 'text')).toBe(false);
    expect(canNodeTypeCarryComponent('line', 'points')).toBe(true);
    expect(canNodeTypeCarryComponent('frame', 'points')).toBe(false);
    expect(canNodeTypeCarryComponent('image', 'image')).toBe(true);
    expect(canNodeTypeCarryComponent('line', 'image')).toBe(false);
    expect(canNodeTypeCarryComponent('star', 'radialShape')).toBe(true);
    expect(canNodeTypeCarryComponent('rect', 'radialShape')).toBe(false);
  });

  it('limits the children component to the container types', () => {
    for (const type of NODE_TYPES) {
      expect(canNodeTypeCarryComponent(type, 'children')).toBe(
        type === 'frame' || type === 'group' || type === 'section',
      );
    }
  });

  it('limits the component-system markers to frame-typed hosts', () => {
    for (const key of [
      'componentVariant',
      'componentSet',
      'instance',
    ] as const) {
      expect(canNodeTypeCarryComponent('frame', key)).toBe(true);
      expect(canNodeTypeCarryComponent('rect', key)).toBe(false);
      expect(canNodeTypeCarryComponent('section', key)).toBe(false);
    }
  });

  it('keeps the type-agnostic components open to every type', () => {
    for (const type of NODE_TYPES) {
      expect(canNodeTypeCarryComponent(type, 'transform')).toBe(true);
      expect(canNodeTypeCarryComponent(type, 'appearance')).toBe(true);
      expect(canNodeTypeCarryComponent(type, 'exportSettings')).toBe(true);
      expect(canNodeTypeCarryComponent(type, 'valueSources')).toBe(true);
    }
  });
});

describe('canNodeTypeCarryComponent — behavior', () => {
  it('lets every node type but slice carry behavior', () => {
    for (const type of NODE_TYPES)
      expect(canNodeTypeCarryComponent(type, 'behavior')).toBe(
        type !== 'slice',
      );
  });
});
