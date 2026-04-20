import { describe, it, expect } from 'vitest';
import { VariableStore } from '../../src/variables/VariableStore';
import { SceneGraph } from '../../src/scene/SceneGraph';
import { createNode } from '../../src/nodes/factory';

describe('VariableStore.renameVariable', () => {
  it('moves the variable within its set', () => {
    const s = new VariableStore();
    s.addSet({
      id: 's',
      name: 't',
      variables: {
        'old.path': {
          name: 'old.path',
          type: 'color',
          value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } },
        },
      },
    });
    const report = s.renameVariable('s', 'old.path', 'new.path', { updateConsumers: false });
    expect(report.conflict).toBe(false);
    expect(s.getVariable('s', 'old.path')).toBeUndefined();
    expect(s.getVariable('s', 'new.path')?.name).toBe('new.path');
  });

  it('rewrites reference consumers', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 'primitives',
      variables: {
        base: { name: 'base', type: 'number', value: { kind: 'raw', value: 8 } },
      },
    });
    s.addSet({
      id: 'q',
      name: 'semantic',
      variables: {
        semantic: {
          name: 'semantic',
          type: 'number',
          value: { kind: 'reference', path: 'base', expectedType: 'number' },
        },
      },
    });
    const report = s.renameVariable('p', 'base', 'core.base', { updateConsumers: true });
    expect(report.variablesUpdated).toEqual(['semantic']);
    const v = s.getVariable('q', 'semantic');
    expect((v!.value as { path: string }).path).toBe('core.base');
  });

  it('rewrites expression consumers ({path} and $path)', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        base: { name: 'base', type: 'number', value: { kind: 'raw', value: 8 } },
        a: {
          name: 'a',
          type: 'number',
          value: { kind: 'expression', expr: '{base} * 2', expectedType: 'number' },
        },
        b: {
          name: 'b',
          type: 'number',
          value: { kind: 'expression', expr: '$base + 1', expectedType: 'number' },
        },
      },
    });
    s.renameVariable('p', 'base', 'core', { updateConsumers: true });
    expect((s.getVariable('p', 'a')!.value as { expr: string }).expr).toBe('{core} * 2');
    expect((s.getVariable('p', 'b')!.value as { expr: string }).expr).toBe('$core + 1');
  });

  it('rewrites node bindings', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        'radius.sm': {
          name: 'radius.sm',
          type: 'borderRadius',
          value: { kind: 'raw', value: 4 },
        },
      },
    });
    const g = new SceneGraph();
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 100 });
    g.addNode(rect);
    g.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'cornerRadius:all': { variablePath: 'radius.sm', expectedType: 'borderRadius' },
      },
    });
    const report = s.renameVariable('p', 'radius.sm', 'radius.small', {
      updateConsumers: true,
      graph: g,
    });
    expect(report.nodesUpdated).toEqual([rect.id]);
    expect(
      g.getNode(rect.id)!.components.variableBindings!.bindings['cornerRadius:all']!.variablePath,
    ).toBe('radius.small');
  });

  it('returns conflict=true when newPath exists in same set', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        a: { name: 'a', type: 'number', value: { kind: 'raw', value: 1 } },
        b: { name: 'b', type: 'number', value: { kind: 'raw', value: 2 } },
      },
    });
    const report = s.renameVariable('p', 'a', 'b', { updateConsumers: false });
    expect(report.conflict).toBe(true);
    // Nothing should have been moved
    expect(s.getVariable('p', 'a')?.name).toBe('a');
  });

  it('updateConsumers=false leaves references pointing at old path', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        base: { name: 'base', type: 'number', value: { kind: 'raw', value: 8 } },
        ref: {
          name: 'ref',
          type: 'number',
          value: { kind: 'reference', path: 'base', expectedType: 'number' },
        },
      },
    });
    s.renameVariable('p', 'base', 'core', { updateConsumers: false });
    expect((s.getVariable('p', 'ref')!.value as { path: string }).path).toBe('base'); // still old
  });

  it('rewrites composite sub-field references (typography.fontSize)', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        'size.base': { name: 'size.base', type: 'dimension', value: { kind: 'raw', value: 16 } },
        'type.body': {
          name: 'type.body',
          type: 'typography',
          value: {
            kind: 'raw',
            value: {
              fontFamily: { kind: 'raw', value: 'Inter' },
              fontSize: { kind: 'reference', path: 'size.base', expectedType: 'dimension' },
              fontWeight: { kind: 'raw', value: 400 },
              lineHeight: { kind: 'raw', value: 24 },
              letterSpacing: { kind: 'raw', value: 0 },
            },
          },
        },
      },
    });
    const report = s.renameVariable('p', 'size.base', 'size.md', { updateConsumers: true });
    expect(report.variablesUpdated).toEqual(['type.body']);
    const typography = s.getVariable('p', 'type.body')!.value as {
      value: { fontSize: { path: string } };
    };
    expect(typography.value.fontSize.path).toBe('size.md');
  });

  it('rewrites references across sets', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'prim',
      name: 'primitives',
      variables: {
        blue: {
          name: 'blue',
          type: 'color',
          value: { kind: 'raw', value: { r: 0, g: 0, b: 1, a: 1 } },
        },
      },
    });
    s.addSet({
      id: 'sem',
      name: 'semantic',
      variables: {
        primary: {
          name: 'primary',
          type: 'color',
          value: { kind: 'reference', path: 'blue', expectedType: 'color' },
        },
      },
    });
    const report = s.renameVariable('prim', 'blue', 'colors.blue', { updateConsumers: true });
    expect(report.variablesUpdated).toEqual(['primary']);
    expect((s.getVariable('sem', 'primary')!.value as { path: string }).path).toBe('colors.blue');
  });

  it('oldPath === newPath is a no-op for consumers', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        base: { name: 'base', type: 'number', value: { kind: 'raw', value: 1 } },
        ref: {
          name: 'ref',
          type: 'number',
          value: { kind: 'reference', path: 'base', expectedType: 'number' },
        },
      },
    });
    const report = s.renameVariable('p', 'base', 'base', { updateConsumers: true });
    expect(report.conflict).toBe(false);
    expect(report.variablesUpdated).toEqual([]);
    expect(s.getVariable('p', 'base')?.name).toBe('base');
  });

  it('bumps version on rename', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        a: { name: 'a', type: 'number', value: { kind: 'raw', value: 1 } },
      },
    });
    const v0 = s.getVersion();
    s.renameVariable('p', 'a', 'b', { updateConsumers: false });
    expect(s.getVersion()).toBeGreaterThan(v0);
  });

  it('returns no-op report for unknown setId or path', () => {
    const s = new VariableStore();
    const r1 = s.renameVariable('missing', 'a', 'b', { updateConsumers: false });
    expect(r1.variablesUpdated).toEqual([]);
    expect(r1.conflict).toBe(false);

    s.addSet({ id: 'p', name: 't', variables: {} });
    const r2 = s.renameVariable('p', 'ghost', 'new', { updateConsumers: false });
    expect(r2.variablesUpdated).toEqual([]);
    expect(r2.conflict).toBe(false);
  });

  it('multi-page graph rewrite via pages option', () => {
    const s = new VariableStore();
    s.addSet({
      id: 'p',
      name: 't',
      variables: {
        'color.primary': {
          name: 'color.primary',
          type: 'color',
          value: { kind: 'raw', value: { r: 1, g: 0, b: 0, a: 1 } },
        },
      },
    });
    const g1 = new SceneGraph();
    const r1 = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
    g1.addNode(r1);
    g1.updateComponent(r1.id, 'variableBindings', {
      bindings: {
        'fill:0:color': { variablePath: 'color.primary', expectedType: 'color' },
      },
    });

    const g2 = new SceneGraph();
    const r2 = createNode('rect', { x: 0, y: 0, width: 10, height: 10 });
    g2.addNode(r2);
    g2.updateComponent(r2.id, 'variableBindings', {
      bindings: {
        'stroke:0:color': { variablePath: 'color.primary', expectedType: 'color' },
      },
    });

    const report = s.renameVariable('p', 'color.primary', 'color.brand', {
      updateConsumers: true,
      pages: [
        { id: 'page-1', graph: g1 },
        { id: 'page-2', graph: g2 },
      ],
    });
    expect(report.nodesUpdated).toEqual([r1.id, r2.id]);
    expect(
      g1.getNode(r1.id)!.components.variableBindings!.bindings['fill:0:color']!.variablePath,
    ).toBe('color.brand');
    expect(
      g2.getNode(r2.id)!.components.variableBindings!.bindings['stroke:0:color']!.variablePath,
    ).toBe('color.brand');
  });
});
