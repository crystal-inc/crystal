import { describe, expect, it } from 'vitest';
import { createNode } from '../../src/nodes/factory';
import { cloneNode } from '../../src/nodes/clone';
import {
  getParentingConfig,
  getParentingConfigByType,
  isAutoFittingContainer,
} from '../../src/nodes/typeConfig/accessors';

describe('createNode("group")', () => {
  it('returns a group node with transform + appearance', () => {
    const node = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.type).toBe('group');
    expect(node.name).toBe('Group');
    expect(node.components.transform).toBeDefined();
    expect(node.components.appearance).toBeDefined();
  });

  it('carries a children bag (container discriminator) that never clips', () => {
    const node = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.children).toBeDefined();
    expect(node.components.children!.clipContent).toBe(false);
    expect(node.components.children!.flexLayout).toBeUndefined();
  });

  it('owns an effects bag for subtree compositing', () => {
    const node = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.effects).toEqual({ effects: [] });
  });

  it('does NOT carry paint-box geometry', () => {
    const node = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    expect(node.components.fills).toBeUndefined();
    expect(node.components.strokes).toBeUndefined();
    expect(node.components.cornerRadius).toBeUndefined();
    expect(node.components.cornerSmoothing).toBeUndefined();
  });
});

describe('group parenting config', () => {
  it('is a box-less, constraint-less, auto-fitting container', () => {
    const node = createNode('group', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    const p = getParentingConfig(node);
    expect(p.acceptsChildren).toBe(true);
    expect(p.unwrappable).toBe(true);
    expect(p.constrainsChildren).toBe(false);
    expect(p.resizeScalesContents).toBe(true);
    expect(p.boxless).toBe(true);
    expect(p.autoFitsToChildren).toBe(true);
  });

  it('cannot exist empty (removeWhenEmpty), unlike frame / section', () => {
    expect(getParentingConfigByType('group').removeWhenEmpty).toBe(true);
    expect(getParentingConfigByType('frame').removeWhenEmpty).toBe(false);
    expect(getParentingConfigByType('section').removeWhenEmpty).toBe(false);
  });

  it('leaves the generic defaults unchanged for frame', () => {
    const frame = getParentingConfigByType('frame');
    expect(frame.constrainsChildren).toBe(true);
    expect(frame.boxless).toBe(false);
    expect(frame.autoFitsToChildren).toBe(false);
  });

  it('keeps section children put: no constraints, no scaling on resize', () => {
    const section = getParentingConfigByType('section');
    expect(section.constrainsChildren).toBe(false);
    expect(section.resizeScalesContents).toBe(false);
    expect(section.boxless).toBe(false);
    expect(section.autoFitsToChildren).toBe(false);
  });

  it('boxless and autoFitsToChildren are independent axes (decoupled flags)', () => {
    // frame: box (boxless:false) + fixed bounds (autoFits:false)
    const frame = getParentingConfigByType('frame');
    expect(frame.boxless).toBe(false);
    expect(frame.autoFitsToChildren).toBe(false);
    // group: no box (boxless:true) + auto-fitting bounds (autoFits:true)
    const group = getParentingConfigByType('group');
    expect(group.boxless).toBe(true);
    expect(group.autoFitsToChildren).toBe(true);
  });
});

describe('isAutoFittingContainer', () => {
  it('is true for a group (node-type flag)', () => {
    expect(
      isAutoFittingContainer(
        createNode('group', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
      ),
    ).toBe(true);
  });

  it('is true for a componentSet-flagged frame (component flag)', () => {
    const set = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    set.components.componentSet = { defaultVariantId: 'v1', variantAxes: [] };
    expect(isAutoFittingContainer(set)).toBe(true);
  });

  it('is false for a plain frame / section', () => {
    expect(
      isAutoFittingContainer(
        createNode('frame', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
      ),
    ).toBe(false);
    expect(
      isAutoFittingContainer(
        createNode('section', {
          transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
        }),
      ),
    ).toBe(false);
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
