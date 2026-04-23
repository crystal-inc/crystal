import { describe, it, expect } from 'vitest';
import { collectReferencedPaths, computeUsageIndex } from '../../src/variables/usage';
import type { SceneGraph } from '../../src/scene';
import { createStandaloneSceneGraph, createStandaloneVariableStore } from '../../src/testing';
import { createNode } from '../../src/nodes/factory';
import type { Variable } from '../../src/variables/types';

describe('collectReferencedPaths', () => {
  it('reference TypedValue', () => {
    expect(collectReferencedPaths({ kind: 'reference', path: 'a.b' })).toEqual(['a.b']);
  });
  it('expression TypedValue — curly refs', () => {
    expect(collectReferencedPaths({ kind: 'expression', expr: '{x} + {y.z} * 2' })).toEqual(['x', 'y.z']);
  });
  it('expression TypedValue — dollar refs', () => {
    expect(collectReferencedPaths({ kind: 'expression', expr: '$foo + $bar.baz' })).toEqual(['foo', 'bar.baz']);
  });
  it('raw value with nested TypedValues (composite)', () => {
    const composite = {
      kind: 'raw',
      value: {
        color: { kind: 'reference', path: 'colors.red' },
        width: { kind: 'raw', value: 2 },
      },
    };
    expect(collectReferencedPaths(composite)).toEqual(['colors.red']);
  });
  it('array of TypedValues (multi-shadow)', () => {
    const value = [
      { color: { kind: 'reference', path: 'shadow.1' } },
      { color: { kind: 'reference', path: 'shadow.2' } },
    ];
    expect(collectReferencedPaths(value)).toEqual(['shadow.1', 'shadow.2']);
  });
  it('raw non-object value', () => {
    expect(collectReferencedPaths({ kind: 'raw', value: 42 })).toEqual([]);
  });
  it('ignores unknown kind', () => {
    expect(collectReferencedPaths({ kind: 'mystery', payload: 'x' })).toEqual([]);
  });
  it('modifier TypedValue walks base + mixWith', () => {
    const modifier = {
      kind: 'modifier',
      base: { kind: 'reference', path: 'colors.base' },
      mixWith: { kind: 'reference', path: 'colors.overlay' },
      operation: { type: 'mix', amount: 0.5 },
    };
    expect(collectReferencedPaths(modifier)).toEqual(['colors.base', 'colors.overlay']);
  });
});

describe('computeUsageIndex', () => {
  function makeStore() {
    const s = createStandaloneVariableStore();
    s.addSet({
      id: 's1',
      name: 'primitives',
      variables: {
        'base.gap': { name: 'base.gap', type: 'spacing', value: { kind: 'raw', value: 8 } },
        'semantic.gap': { name: 'semantic.gap', type: 'spacing', value: { kind: 'reference', path: 'base.gap', expectedType: 'spacing' } },
        'semantic.double': { name: 'semantic.double', type: 'spacing', value: { kind: 'expression', expr: '{base.gap} * 2', expectedType: 'spacing' } },
      } as Record<string, Variable>,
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
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    graph.addNode(rect);
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'cornerRadius:all': { variablePath: 'base.gap', expectedType: 'spacing' },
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
      variables: {
        'a': { name: 'a', type: 'number', value: { kind: 'expression', expr: '{a} + 1', expectedType: 'number' } },
      } as Record<string, Variable>,
    });
    const idx = computeUsageIndex(s);
    expect(idx.get('a')?.total ?? 0).toBe(0);
  });

  it('multi-page walk', () => {
    const store = makeStore();
    const g1 = createStandaloneSceneGraph();
    const g2 = createStandaloneSceneGraph();
    const r1 = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
    const r2 = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
    g1.addNode(r1);
    g2.addNode(r2);
    g1.updateComponent(r1.id, 'variableBindings', { bindings: { 'cornerRadius:all': { variablePath: 'base.gap', expectedType: 'spacing' } } });
    g2.updateComponent(r2.id, 'variableBindings', { bindings: { 'cornerRadius:all': { variablePath: 'base.gap', expectedType: 'spacing' } } });
    const idx = computeUsageIndex(store, null, [
      { id: 'p1', graph: g1 },
      { id: 'p2', graph: g2 },
    ]);
    expect(idx.get('base.gap')!.byCategory.nodeCount).toBe(2);
    expect(idx.get('base.gap')!.nodes.map((l) => l.node?.pageId)).toEqual(['p1', 'p2']);
  });
});
