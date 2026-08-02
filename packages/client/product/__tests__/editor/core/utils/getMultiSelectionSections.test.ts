import { describe, expect, it } from 'vitest';
import { createTestNode,
  createStandaloneSceneGraph } from '@repo/engine/testing';
import { DEFAULT_LAYOUT_CONFIG } from '@repo/engine/layout';
import { getMultiSelectionSections } from '@/features/editor/core/utils/getMultiSelectionSections';

function setup() {
  const graph = createStandaloneSceneGraph();
  graph.addNode({ ...createTestNode('rect'), id: 'r1' });
  graph.addNode({ ...createTestNode('rect'), id: 'r2' });
  graph.addNode({ ...createTestNode('text'), id: 't1' });
  graph.addNode({ ...createTestNode('line'), id: 'l1' });
  // f1: frame with layout
  const f1Base = createTestNode('frame');
  graph.addNode({
    ...f1Base,
    id: 'f1',
    components: {
      ...f1Base.components,
      children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
    },
  });
  // f2: frame without layout
  const f2Base = createTestNode('frame');
  graph.addNode({
    ...f2Base,
    id: 'f2',
    components: {
      ...f2Base.components,
      children: { clipContent: true, layout: null },
    },
  });
  return graph;
}

describe('getMultiSelectionSections', () => {
  it('rect + rect → all rect sections, presence=all', () => {
    const graph = setup();
    const result = getMultiSelectionSections(graph, ['r1', 'r2']);
    expect(result.find((s) => s.type === 'fill')?.presence).toBe('all');
    expect(result.find((s) => s.type === 'cornerRadius')?.presence).toBe('all');
    expect(result.find((s) => s.type === 'stroke')?.presence).toBe('all');
    expect(result.find((s) => s.type === 'effects')?.presence).toBe('all');
    expect(result.find((s) => s.type === 'transform')?.presence).toBe('all');
    expect(result.find((s) => s.type === 'appearance')?.presence).toBe('all');
  });

  it('rect + text → fill/stroke/effects/appearance shared; cornerRadius hidden', () => {
    const graph = setup();
    const types = getMultiSelectionSections(graph, ['r1', 't1']).map((s) => s.type);
    expect(types).toEqual(expect.arrayContaining(['transform', 'fill', 'stroke', 'effects', 'appearance']));
    expect(types).not.toContain('cornerRadius');
    // text section requires every node to have text — rect doesn't
    expect(types).not.toContain('text');
  });

  it('rect + line → fill section hidden (line type does not support fill)', () => {
    const graph = setup();
    const fill = getMultiSelectionSections(graph, ['r1', 'l1']).find((s) => s.type === 'fill');
    expect(fill).toBeUndefined();
  });

  it('two frames, one with autoLayout one without → autoLayout NOT in result', () => {
    const graph = setup();
    const types = getMultiSelectionSections(graph, ['f1', 'f2']).map((s) => s.type);
    expect(types).not.toContain('autoLayout');
  });

  it('two frames both with autoLayout → autoLayout included', () => {
    const graph = createStandaloneSceneGraph();
    const aBase = createTestNode('frame');
    graph.addNode({
      ...aBase,
      id: 'a',
      components: {
        ...aBase.components,
        children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
      },
    });
    const bBase = createTestNode('frame');
    graph.addNode({
      ...bBase,
      id: 'b',
      components: {
        ...bBase.components,
        children: { clipContent: true, layout: { ...DEFAULT_LAYOUT_CONFIG } },
      },
    });
    const types = getMultiSelectionSections(graph, ['a', 'b']).map((s) => s.type);
    expect(types).toContain('autoLayout');
  });

  it('empty ids → empty result', () => {
    const graph = setup();
    expect(getMultiSelectionSections(graph, [])).toEqual([]);
  });

  it('ids that no longer exist → empty result', () => {
    const graph = setup();
    expect(getMultiSelectionSections(graph, ['nope-1', 'nope-2'])).toEqual([]);
  });
});
