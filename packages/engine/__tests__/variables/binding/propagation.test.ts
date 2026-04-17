import { describe, it, expect, beforeEach } from 'vitest';
import { Workspace } from '../../../src/workspace/Workspace';
import { createNode } from '../../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';
import {
  propagateVariableChange,
  propagateVariableThemeChange,
} from '../../../src/variables/binding/propagation';
import type {
  Variable,
  VariableSet,
  VariableTheme,
  VariableThemeGroup,
} from '../../../src/variables/types';

let counter = 0;
beforeEach(() => {
  counter = 0;
  setIdGenerator(() => `id${++counter}`);
});

function dimVar(name: string, value: number): Variable {
  return { name, type: 'dimension', value: { kind: 'raw', value }, scopes: [] };
}

function colorVar(name: string, r: number, g: number, b: number): Variable {
  return {
    name,
    type: 'color',
    value: { kind: 'raw', value: { r, g, b, a: 1 } },
    scopes: [],
  };
}

function setupWorkspace() {
  const ws = new Workspace({ id: 'ws1', name: 'Test' });

  // Add a set with variables
  const set: VariableSet = {
    id: 's1',
    name: 'global',
    variables: {
      'spacing.base': dimVar('spacing.base', 8),
      'color.primary': colorVar('color.primary', 0, 0.4, 1),
    },
  };
  ws.variableStore.addSet(set);

  // Add theme + group
  const theme: VariableTheme = {
    id: 't1',
    name: 'Default',
    group: 'g1',
    selectedSets: [{ setId: 's1', status: 'enabled' }],
  };
  const group: VariableThemeGroup = {
    id: 'g1',
    name: 'Mode',
    themeIds: ['t1'],
  };
  ws.variableStore.addVariableTheme(theme);
  ws.variableStore.addVariableThemeGroup(group);
  ws.variableStore.setActiveVariableTheme('g1', 't1');

  return ws;
}

describe('propagateVariableChange', () => {
  it('updates bound node when variable changes', () => {
    const ws = setupWorkspace();
    const graph = ws.getActiveGraph();

    // Add a rect with width bound to spacing.base
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(rect);
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'transform:width': {
          variablePath: 'spacing.base',
          expectedType: 'dimension',
        },
      },
    });

    // Propagate
    propagateVariableChange(ws, new Set(['spacing.base']));

    // Width should be updated to 8 (the resolved value)
    expect(graph.getNode(rect.id)!.components.transform.width).toBe(8);
  });

  it('updates color binding', () => {
    const ws = setupWorkspace();
    const graph = ws.getActiveGraph();

    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(rect);
    // Add fill with referenceId
    graph.updateComponent(rect.id, 'fills', {
      fills: [
        {
          referenceId: 'fill1',
          paint: { type: 'solid', color: { r: 1, g: 1, b: 1, a: 1 } },
          opacity: 1,
          visible: true,
        },
      ],
    });
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'fill:fill1:paint': {
          variablePath: 'color.primary',
          expectedType: 'color',
        },
      },
    });

    propagateVariableChange(ws, new Set(['color.primary']));

    const fill = graph.getNode(rect.id)!.components.fills!.fills[0]!;
    expect(fill.paint).toEqual({
      type: 'solid',
      color: { r: 0, g: 0.4, b: 1, a: 1 },
    });
  });

  it('handles unresolvable path gracefully', () => {
    const ws = setupWorkspace();
    const graph = ws.getActiveGraph();

    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(rect);
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'transform:width': {
          variablePath: 'nonexistent.var',
          expectedType: 'dimension',
        },
      },
    });

    // Should not throw, width unchanged
    propagateVariableChange(ws, new Set(['nonexistent.var']));
    expect(graph.getNode(rect.id)!.components.transform.width).toBe(100);
  });
});

describe('propagateVariableThemeChange', () => {
  it('re-resolves all bound nodes', () => {
    const ws = setupWorkspace();
    const graph = ws.getActiveGraph();

    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(rect);
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'transform:width': {
          variablePath: 'spacing.base',
          expectedType: 'dimension',
        },
      },
    });

    propagateVariableThemeChange(ws);
    expect(graph.getNode(rect.id)!.components.transform.width).toBe(8);
  });

  it('respects per-node theme overrides via VariableThemeOverridesComponent', () => {
    const ws = new Workspace({ id: 'ws2', name: 'Override Test' });

    // Create two sets: one with spacing.base=8, another with spacing.base=16
    const setA: VariableSet = {
      id: 'sA',
      name: 'small',
      variables: { 'spacing.base': dimVar('spacing.base', 8) },
    };
    const setB: VariableSet = {
      id: 'sB',
      name: 'large',
      variables: { 'spacing.base': dimVar('spacing.base', 16) },
    };
    ws.variableStore.addSet(setA);
    ws.variableStore.addSet(setB);

    // Theme "Small" enables setA, theme "Large" enables setB
    const group: VariableThemeGroup = { id: 'g1', name: 'Size', themeIds: ['tSmall', 'tLarge'] };
    const themeSmall: VariableTheme = {
      id: 'tSmall', name: 'Small', group: 'g1',
      selectedSets: [{ setId: 'sA', status: 'enabled' }, { setId: 'sB', status: 'disabled' }],
    };
    const themeLarge: VariableTheme = {
      id: 'tLarge', name: 'Large', group: 'g1',
      selectedSets: [{ setId: 'sA', status: 'disabled' }, { setId: 'sB', status: 'enabled' }],
    };
    ws.variableStore.addVariableThemeGroup(group);
    ws.variableStore.addVariableTheme(themeSmall);
    ws.variableStore.addVariableTheme(themeLarge);
    ws.variableStore.setActiveVariableTheme('g1', 'tSmall'); // global = Small (8)

    const graph = ws.getActiveGraph();

    // Parent frame with theme override → Large
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'variableThemeOverrides', {
      overrides: { 'g1': 'tLarge' },
    });

    // Child rect bound to spacing.base
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(rect, frame.id);
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'transform:width': { variablePath: 'spacing.base', expectedType: 'dimension' },
      },
    });

    // Global theme is Small (8), but the parent frame overrides to Large (16)
    propagateVariableThemeChange(ws);
    expect(graph.getNode(rect.id)?.components.transform.width).toBe(16);

    // A node WITHOUT the override ancestor should get the global theme (8)
    const standalone = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(standalone);
    graph.updateComponent(standalone.id, 'variableBindings', {
      bindings: {
        'transform:width': { variablePath: 'spacing.base', expectedType: 'dimension' },
      },
    });

    propagateVariableThemeChange(ws);
    expect(graph.getNode(standalone.id)?.components.transform.width).toBe(8);
  });
});
