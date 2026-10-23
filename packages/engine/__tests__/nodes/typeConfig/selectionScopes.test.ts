import { describe, expect, it } from 'vitest';
import {
  createsSelectionScope,
  getSelectionScopeParentId,
  getHoverBehavior,
} from '../../../src/nodes/typeConfig';
import { createNode } from '../../../src/nodes';
import {
  createStandaloneSceneGraph,
  createTestNode,
} from '../../../src/testing';
import { BASE_NODE_TYPE_DEFINITION } from '../../../src/nodes/typeConfig/baseDefinition';
import { DEFAULT_FLEX_LAYOUT } from '../../../src/layout';

describe('selection scope policy', () => {
  it('opts containers in instead of assigning a scope to every node', () => {
    expect(BASE_NODE_TYPE_DEFINITION.parenting.createsSelectionScope).toBe(
      false,
    );
    for (const type of [
      'section',
      'slice',
      'rect',
      'ellipse',
      'polygon',
      'star',
      'text',
      'line',
      'arrow',
      'image',
      'path',
    ] as const)
      expect(createsSelectionScope(createNode(type))).toBe(false);
    expect(createsSelectionScope(createNode('frame'))).toBe(true);
    expect(createsSelectionScope(createNode('group'))).toBe(true);
  });

  it('keeps instance and variant boundaries, and treats component sets as organizational', () => {
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
    });
    const instance = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    const autoLayout = createTestNode('frame', {
      children: { clipContent: false, flexLayout: { ...DEFAULT_FLEX_LAYOUT } },
    });
    expect(createsSelectionScope(set)).toBe(false);
    expect(createsSelectionScope(variant)).toBe(true);
    expect(createsSelectionScope(instance)).toBe(true);
    expect(createsSelectionScope(autoLayout)).toBe(true);
  });

  it('walks organizational ancestors and stops at the next selection container', () => {
    const graph = createStandaloneSceneGraph();
    const outer = createNode('section');
    const inner = createNode('section');
    const a = createNode('frame');
    const b = createNode('frame');
    graph.addNode(outer);
    graph.addNode(inner, outer.id);
    graph.addNode(a, inner.id);
    graph.addNode(b, a.id);
    const storedA = graph.getNode(a.id);
    const storedB = graph.getNode(b.id);
    if (!storedA || !storedB) throw new Error('Missing fixture nodes');
    expect(getSelectionScopeParentId(graph, storedA)).toBeNull();
    expect(getHoverBehavior(graph, storedA)).toBe('label-only');
    expect(getSelectionScopeParentId(graph, storedB)).toBe(a.id);
  });
});
