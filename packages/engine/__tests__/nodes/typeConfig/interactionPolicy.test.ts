import { describe, expect, it } from 'vitest';
import {
  createNode,
  getHoverBehavior,
  getInlineEditMode,
} from '@repo/engine/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '@repo/engine/testing';
import {
  getDisplayConfig,
  getSelectionCapabilityVisibility,
  getSelectionConfig,
} from '../../../src/nodes/typeConfig/accessors';

describe('container labels', () => {
  it('uses a plain 10px label for frames and a 12px pill for sections', () => {
    expect(getDisplayConfig(createTestNode('frame'))).toMatchObject({
      containerLabelFontSizePx: 10,
      containerLabelStyle: 'text',
      hidesChildContainerLabels: true,
      showsContainerLabel: true,
    });
    expect(getDisplayConfig(createTestNode('section'))).toMatchObject({
      containerLabelFontSizePx: 12,
      containerLabelStyle: 'pill',
      hidesChildContainerLabels: false,
      showsContainerLabel: true,
    });
  });

  it('uses default leaf labels and hides labels for boxless groups and their child containers', () => {
    expect(getDisplayConfig(createTestNode('rect'))).toMatchObject({
      containerLabelFontSizePx: 11,
      hidesChildContainerLabels: false,
    });
    expect(getDisplayConfig(createTestNode('group'))).toMatchObject({
      showsContainerLabel: false,
      hidesChildContainerLabels: true,
    });
  });
});

describe('hover behavior', () => {
  it('uses the body for leaves', () => {
    const graph = createStandaloneSceneGraph();
    for (const type of [
      'rect',
      'ellipse',
      'text',
      'line',
      'arrow',
      'image',
      'path',
      'slice',
    ] as const) {
      const node = createTestNode(type);
      graph.addNode(node);
      expect(getHoverBehavior(graph, node), type).toBe('body');
    }
  });

  it('uses the label only for a populated top-level frame', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createTestNode('frame');
    graph.addNode(outer);
    expect(getHoverBehavior(graph, outer)).toBe('body');

    graph.addNode(createTestNode('rect'), outer.id);
    expect(getHoverBehavior(graph, outer)).toBe('label-only');

    const inner = createTestNode('frame');
    graph.addNode(inner, outer.id);
    graph.addNode(createTestNode('rect'), inner.id);
    // The committed shadow has the real parent link.
    expect(getHoverBehavior(graph, graph.getNode(inner.id)!)).toBe('body');
  });

  it('uses a section body before and after adding children', () => {
    const graph = createStandaloneSceneGraph();
    const section = createTestNode('section');
    graph.addNode(section);
    expect(getHoverBehavior(graph, section)).toBe('body');

    graph.addNode(createTestNode('rect'), section.id);
    expect(getHoverBehavior(graph, section)).toBe('body');
  });

  it('uses the body for variants and instances and the label for their component set', () => {
    const graph = createStandaloneSceneGraph();
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'v1', variantAxes: [] },
      componentVariant: { coordinates: {} },
    });
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(createTestNode('rect'), variant.id);

    // Probe the authored variant without its committed parent link so nesting
    // cannot satisfy the body expectation on its own.
    expect(getHoverBehavior(graph, variant)).toBe('body');
    expect(getHoverBehavior(graph, set)).toBe('label-only');

    const instance = createTestNode('frame', {
      instance: { componentSetId: 'cs1', variantId: 'v1' },
    });
    graph.addNode(instance);
    expect(getHoverBehavior(graph, instance)).toBe('body');
  });
});

describe('inline editing', () => {
  it('uses the text or contour editor for the supported node types', () => {
    expect(getInlineEditMode(createNode('text'))).toBe('text');
    expect(getInlineEditMode(createNode('path'))).toBe('contour');

    for (const type of [
      'rect',
      'ellipse',
      'polygon',
      'star',
      'line',
      'arrow',
    ] as const) {
      expect(getInlineEditMode(createNode(type)), type).toBeNull();
    }
  });

  it('requires authored path data and accepts a missing node', () => {
    expect(
      getInlineEditMode(createNode('path', { path: undefined })),
    ).toBeNull();
    expect(getInlineEditMode(undefined)).toBeNull();
  });
});

describe('selection capability visibility', () => {
  it('suppresses text resize only while editing', () => {
    const node = createTestNode('text');
    const idle = { node, isEditing: false, isSelected: true, isHovered: false };

    expect(typeof getSelectionConfig(node).capabilityVisibility).toBe(
      'function',
    );
    expect(
      getSelectionCapabilityVisibility({ ...idle, isEditing: true }),
    ).toEqual({ resize: false });
    expect(getSelectionCapabilityVisibility(idle)).toEqual({});
    expect(
      getSelectionCapabilityVisibility({ ...idle, isHovered: true }),
    ).toEqual({});
    expect(
      getSelectionCapabilityVisibility({
        ...idle,
        isSelected: false,
        isHovered: true,
      }),
    ).toEqual({});
  });

  it('uses the default capabilities for ordinary nodes regardless of editing', () => {
    for (const type of ['rect', 'frame', 'ellipse', 'section'] as const) {
      const node = createTestNode(type);
      const state = { node, isSelected: true, isHovered: false };

      expect(
        getSelectionConfig(node).capabilityVisibility,
        type,
      ).toBeUndefined();
      expect(
        getSelectionCapabilityVisibility({ ...state, isEditing: false }),
        type,
      ).toEqual({});
      expect(
        getSelectionCapabilityVisibility({ ...state, isEditing: true }),
        type,
      ).toEqual({});
    }
  });
});
