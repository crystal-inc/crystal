import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { cloneNode } from '../../src/nodes/clone';
import {
  getParentingConfig,
  getParentingConfigByType,
  isAutoFittingContainer,
} from '../../src/nodes/typeConfig/accessors';

const transform = { x: 0, y: 0, width: 100, height: 100, rotation: 0 };

describe('container factory defaults and resize policy', () => {
  it('creates a boxless group with no paint box, a subtree-effects bag and auto-fit', () => {
    const node = createNode('group', { transform });
    expect(node.type).toBe('group');
    expect(node.name).toBe('Group');
    expect(node.components.transform).toBeDefined();
    expect(node.components.appearance).toBeDefined();
    expect(node.components.children?.clipContent).toBe(false);
    expect(node.components.children?.flexLayout).toBeUndefined();
    expect(node.components.effects).toEqual({ effects: [] });
    expect(node.components.fills).toBeUndefined();
    expect(node.components.strokes).toBeUndefined();
    expect(node.components.cornerRadius).toBeUndefined();
    expect(node.components.cornerSmoothing).toBeUndefined();

    expect(getParentingConfig(node)).toMatchObject({
      acceptsChildren: true,
      unwrappable: true,
      constrainsChildren: false,
      resizeScalesContents: true,
      boxless: true,
      autoFitsToChildren: true,
    });
    expect(getParentingConfigByType('group').removeWhenEmpty).toBe(true);
    expect(isAutoFittingContainer(node)).toBe(true);
  });

  it('creates a white section box and leaves its children unscaled during resize', () => {
    const node = createNode('section', { transform });
    expect(node.type).toBe('section');
    expect(node.components.transform).toBeDefined();
    expect(node.components.appearance).toBeDefined();
    const fills = node.components.fills?.fills;
    expect(fills).toHaveLength(1);
    expect(fills?.[0]?.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 1, b: 1, a: 1 },
    });
    expect(fills?.[0]?.opacity).toBe(1);
    expect(node.components.strokes?.strokes ?? []).toEqual([]);
    expect(node.components.children?.clipContent).toBe(false);
    expect(node.components.children?.flexLayout).toBeUndefined();
    expect(node.components.effects).toBeUndefined();
    expect(node.components.cornerRadius).toBeUndefined();
    expect(node.components.cornerSmoothing).toBeUndefined();
    expect(node.components.text).toBeUndefined();
    expect(node.components.image).toBeUndefined();
    expect(node.components.path).toBeUndefined();

    expect(getParentingConfigByType('section')).toMatchObject({
      constrainsChildren: false,
      resizeScalesContents: false,
      boxless: false,
      autoFitsToChildren: false,
      removeWhenEmpty: false,
    });
    expect(isAutoFittingContainer(node)).toBe(false);
  });

  it('keeps ordinary frames fixed and uses the component marker to enable auto-fit', () => {
    const node = createNode('frame', { transform });
    expect(getParentingConfigByType('frame')).toMatchObject({
      constrainsChildren: true,
      boxless: false,
      autoFitsToChildren: false,
      removeWhenEmpty: false,
    });
    expect(isAutoFittingContainer(node)).toBe(false);

    node.components.componentSet = { defaultVariantId: 'v1', variantAxes: [] };
    expect(isAutoFittingContainer(node)).toBe(true);
  });
});

describe('cloneNode("group")', () => {
  it('produces an independent clone (component-driven, no shared refs)', () => {
    const node = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const clone = cloneNode(node, 'variant');

    expect(clone.type).toBe('group');
    // The container discriminator + core components are deep-cloned: equal by
    // value, never shared by reference.
    expect(clone.components.children).toEqual(node.components.children);
    expect(clone.components.children).not.toBe(node.components.children);
    expect(clone.components.appearance).not.toBe(node.components.appearance);
    expect(clone.components.transform).not.toBe(node.components.transform);
    expect(clone.components.effects).toEqual(node.components.effects);
    expect(clone.components.effects).not.toBe(node.components.effects);
  });
});
