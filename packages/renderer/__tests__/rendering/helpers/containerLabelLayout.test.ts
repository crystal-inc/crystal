import { describe, it, expect } from 'vitest';
import {
  computeContainerLabelLayout,
  eligibleForLabel,
  truncateToWidth,
} from '../../../src/rendering/helpers/containerLabelLayout';
import type { BaseNode } from '@repo/engine/nodes';

const VIEWPORT_ID = { x: 0, y: 0, scale: 1 } as const;

describe('computeContainerLabelLayout', () => {
  it('places anchor at the unrotated top-left lifted by GAP (identity viewport)', () => {
    const layout = computeContainerLabelLayout(100, 200, 50, 30, 0, VIEWPORT_ID, 6);
    expect(layout.x).toBe(100);
    expect(layout.y).toBe(200 - 6);
    expect(layout.maxWidth).toBe(50);
  });

  it('applies viewport scale + translation', () => {
    const layout = computeContainerLabelLayout(
      100, 200, 50, 30, 0,
      { x: 10, y: 20, scale: 2 },
      6,
    );
    expect(layout.x).toBe(100 * 2 + 10);
    expect(layout.y).toBe(200 * 2 + 20 - 6);
    expect(layout.maxWidth).toBe(50 * 2);
  });

  it('uses the rotated top-left corner for rotated frames', () => {
    // 90deg rotation: centre (125, 215). TL local offset (-25, -15) rotates
    // to (15, -25). World rotated TL = (140, 190).
    const layout = computeContainerLabelLayout(100, 200, 50, 30, 90, VIEWPORT_ID, 0);
    expect(layout.x).toBeCloseTo(140);
    expect(layout.y).toBeCloseTo(190);
  });
});

describe('truncateToWidth', () => {
  const measure = (s: string) => s.length;

  it('returns text unchanged when it fits comfortably', () => {
    expect(truncateToWidth('hello', 10, measure)).toBe('hello');
  });

  it('truncates with ellipsis when over maxWidth', () => {
    expect(truncateToWidth('hello', 4, measure)).toBe('hel…');
  });

  it('returns the ellipsis alone when not even one character fits with ellipsis', () => {
    expect(truncateToWidth('hello', 1, measure)).toBe('…');
  });

  it('respects custom ellipsis string length', () => {
    // Strict-`<` early-return: `'hello'` (length 5) at budget 5 goes into the
    // truncate path → first 2 chars + '...' = 'he...'.
    expect(truncateToWidth('hello', 5, measure, '...')).toBe('he...');
  });
});

function makeGraph(nodes: Record<string, BaseNode>) {
  return {
    getParent: (id: string) => {
      const n = nodes[id];
      if (!n || n.parentId === null) return null;
      return nodes[n.parentId] ?? null;
    },
  };
}

function makeNode(partial: Partial<BaseNode> & { id: string; type: BaseNode['type']; }): BaseNode {
  return {
    name: partial.id,
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      ...partial.components,
    },
    ...partial,
  } as BaseNode;
}

describe('eligibleForLabel', () => {
  it('returns true for a visible frame', () => {
    const node = makeNode({ id: 'f', type: 'frame', components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
    } });
    expect(eligibleForLabel(node, makeGraph({ f: node }))).toBe(true);
  });

  it('returns false for a primitive (rect)', () => {
    const node = makeNode({ id: 'r', type: 'rect' });
    expect(eligibleForLabel(node, makeGraph({ r: node }))).toBe(false);
  });

  it('returns false for a hidden frame', () => {
    const node = makeNode({ id: 'f', type: 'frame', components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: false, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
    } });
    expect(eligibleForLabel(node, makeGraph({ f: node }))).toBe(false);
  });

  it('returns true for a component set', () => {
    const set = makeNode({ id: 's', type: 'frame', components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
      componentSet: { defaultVariantId: 'v' },
      component: { isComponent: true },
    } });
    expect(eligibleForLabel(set, makeGraph({ s: set }))).toBe(true);
  });

  it('returns false for a variant (child of a component set)', () => {
    const set = makeNode({ id: 's', type: 'frame', parentId: null, components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
      componentSet: { defaultVariantId: 'v' },
      component: { isComponent: true },
    } });
    const variant = makeNode({ id: 'v', type: 'frame', parentId: 's', components: {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
      component: { isComponent: true },
    } });
    expect(eligibleForLabel(variant, makeGraph({ s: set, v: variant }))).toBe(false);
  });

  it('returns false for a frame nested inside another frame', () => {
    const outer = makeNode({ id: 'outer', type: 'frame', parentId: null, components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
    } });
    const inner = makeNode({ id: 'inner', type: 'frame', parentId: 'outer', components: {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
    } });
    expect(eligibleForLabel(inner, makeGraph({ outer, inner }))).toBe(false);
  });

  it('returns true for a frame inside a section (section is organizational)', () => {
    const section = makeNode({ id: 'sec', type: 'section', parentId: null, components: {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
    } });
    const inner = makeNode({ id: 'inner', type: 'frame', parentId: 'sec', components: {
      transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: true },
    } });
    expect(eligibleForLabel(inner, makeGraph({ sec: section, inner }))).toBe(true);
  });

  it('returns true for a section nested inside another section', () => {
    const outer = makeNode({ id: 'outer', type: 'section', parentId: null, components: {
      transform: { x: 0, y: 0, width: 500, height: 500, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
    } });
    const inner = makeNode({ id: 'inner', type: 'section', parentId: 'outer', components: {
      transform: { x: 0, y: 0, width: 200, height: 200, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
      children: { clipContent: false },
    } });
    expect(eligibleForLabel(inner, makeGraph({ outer, inner }))).toBe(true);
  });
});
