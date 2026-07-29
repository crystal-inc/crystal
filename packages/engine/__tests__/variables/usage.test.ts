import { describe, it, expect } from 'vitest';
import { collectReferencedPaths, computeUsageIndex } from '../../src/variables/usage';
import { createStandaloneSceneGraph, createStandaloneVariableStore } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import { parseVariableId } from '../../src/variables/identity';
import type { AnyVariableValue, Variable } from '../../src/variables/types';

function canonicalVariables(
  setId: string,
  variablesByPath: Record<string, Variable>,
): Record<string, Variable> {
  return Object.fromEntries(Object.entries(variablesByPath).map(([path, variable], index) => {
    const id = parseVariableId(`var-${setId}-${index}`);
    return [id, { ...variable, id, setId, path, name: path }];
  }));
}

describe('collectReferencedPaths', () => {
  it('reference token (pure reference source)', () => {
    expect(collectReferencedPaths({ type: 'color', source: '{a.b}' })).toEqual(['a.b']);
  });
  it('expression token — curly refs', () => {
    expect(collectReferencedPaths({ type: 'number', source: '{x} + {y.z} * 2' })).toEqual(['x', 'y.z']);
  });
  it('expression token — dollar refs', () => {
    expect(collectReferencedPaths({ type: 'number', source: '$foo + $bar.baz' })).toEqual(['foo', 'bar.baz']);
  });
  it('modifier token walks source + modifier.value + modifier.color', () => {
    const token: AnyVariableValue = {
      type: 'color',
      source: '{colors.base}',
      modifier: { type: 'mix', value: '0.5', space: 'srgb', color: '{colors.overlay}' },
    };
    expect(collectReferencedPaths(token)).toEqual(['colors.base', 'colors.overlay']);
  });
  it('composite token with parts walks each part source string', () => {
    const token: AnyVariableValue = {
      type: 'typography',
      parts: {
        fontFamily: '{font.sans}',
        fontSize: '16',
      },
    };
    expect(collectReferencedPaths(token)).toEqual(['font.sans']);
  });
  it('literal source returns empty', () => {
    expect(collectReferencedPaths({ type: 'number', source: '42' })).toEqual([]);
  });
});

describe('computeUsageIndex', () => {
  function makeStore() {
    const s = createStandaloneVariableStore();
    s.addSet({
      id: 's1',
      name: 'primitives',
      variables: canonicalVariables('s1', {
        'base.gap': { name: 'base.gap', type: 'spacing', value: { type: 'spacing', source: '8' } },
        'semantic.gap': { name: 'semantic.gap', type: 'spacing', value: { type: 'spacing', source: '{base.gap}' } },
        'semantic.double': { name: 'semantic.double', type: 'spacing', value: { type: 'spacing', source: '{base.gap} * 2' } },
      }),
    });
    return s;
  }

  it('counts variable-to-variable references', () => {
    const idx = computeUsageIndex(makeStore());
    expect(idx.get('base.gap')!.total).toBe(2);
    expect(idx.get('base.gap')!.byCategory.variableRefCount).toBe(1);
    expect(idx.get('base.gap')!.byCategory.variableExpressionCount).toBe(1);
  });

  it('counts node bindings (single graph)', () => {
    const store = makeStore();
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', { transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 } });
    graph.addNode(rect);
    graph.updateComponent(rect.id, 'valueSources', {
      sources: {
        'cornerRadius:all': { source: '{base.gap}' },
      },
    });
    const idx = computeUsageIndex(store, graph);
    expect(idx.get('base.gap')!.byCategory.nodeCount).toBe(1);
    expect(idx.get('base.gap')!.total).toBe(3);  // 2 vars + 1 node
    expect(idx.get('base.gap')!.nodes[0]?.node?.nodeId).toBe(rect.id);
  });

  it('returns empty info for unreferenced variables', () => {
    const idx = computeUsageIndex(makeStore());
    expect(idx.get('semantic.gap')?.total ?? 0).toBe(0);  // no one refs semantic.gap
  });

  it('self-reference is ignored (would be a cycle)', () => {
    const s = createStandaloneVariableStore();
    s.addSet({
      id: 's',
      name: 't',
      variables: canonicalVariables('s', {
        'a': { name: 'a', type: 'number', value: { type: 'number', source: '{a} + 1' } },
      }),
    });
    const idx = computeUsageIndex(s);
    expect(idx.get('a')?.total ?? 0).toBe(0);
  });

  it('multi-page walk', () => {
    const store = makeStore();
    const g1 = createStandaloneSceneGraph();
    const g2 = createStandaloneSceneGraph();
    const r1 = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    const r2 = createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 } });
    g1.addNode(r1);
    g2.addNode(r2);
    g1.updateComponent(r1.id, 'valueSources', { sources: { 'cornerRadius:all': { source: '{base.gap}' } } });
    g2.updateComponent(r2.id, 'valueSources', { sources: { 'cornerRadius:all': { source: '{base.gap}' } } });
    const idx = computeUsageIndex(store, null, [
      { id: 'p1', graph: g1 },
      { id: 'p2', graph: g2 },
    ]);
    expect(idx.get('base.gap')!.byCategory.nodeCount).toBe(2);
    expect(idx.get('base.gap')!.nodes.map((l) => l.node?.pageId)).toEqual(['p1', 'p2']);
  });
});
