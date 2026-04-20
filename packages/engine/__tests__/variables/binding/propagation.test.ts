import { describe, it, expect, beforeEach } from 'vitest';
import { Workspace } from '../../../src/workspace/Workspace';
import { createNode } from '../../../src/nodes/factory';
import { setIdGenerator } from '@repo/shared/utils/id';
import {
  propagateVariableChange,
  propagateVariableModeChange,
} from '../../../src/variables/binding/propagation';
import type {
  Variable,
  VariableSet,
  VariableMode,
  VariableCollection,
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

  // Add mode + collection
  const mode: VariableMode = {
    id: 't1',
    name: 'Default',
    group: 'g1',
    selectedSets: [{ setId: 's1', status: 'enabled' }],
  };
  const collection: VariableCollection = {
    id: 'g1',
    name: 'Mode',
    modeIds: ['t1'],
  };
  ws.variableStore.addVariableMode(mode);
  ws.variableStore.addVariableCollection(collection);
  ws.variableStore.setActiveVariableMode('g1', 't1');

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

describe('propagateVariableModeChange', () => {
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

    propagateVariableModeChange(ws);
    expect(graph.getNode(rect.id)!.components.transform.width).toBe(8);
  });

  it('respects per-node mode overrides via VariableModeOverridesComponent', () => {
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

    // Mode "Small" enables setA, mode "Large" enables setB
    const collection: VariableCollection = { id: 'g1', name: 'Size', modeIds: ['tSmall', 'tLarge'] };
    const modeSmall: VariableMode = {
      id: 'tSmall', name: 'Small', group: 'g1',
      selectedSets: [{ setId: 'sA', status: 'enabled' }, { setId: 'sB', status: 'disabled' }],
    };
    const modeLarge: VariableMode = {
      id: 'tLarge', name: 'Large', group: 'g1',
      selectedSets: [{ setId: 'sA', status: 'disabled' }, { setId: 'sB', status: 'enabled' }],
    };
    ws.variableStore.addVariableCollection(collection);
    ws.variableStore.addVariableMode(modeSmall);
    ws.variableStore.addVariableMode(modeLarge);
    ws.variableStore.setActiveVariableMode('g1', 'tSmall'); // global = Small (8)

    const graph = ws.getActiveGraph();

    // Parent frame with mode override → Large
    const frame = createNode('frame', { x: 0, y: 0, width: 200, height: 200 });
    graph.addNode(frame);
    graph.updateComponent(frame.id, 'variableModeOverrides', {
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

    // Global mode is Small (8), but the parent frame overrides to Large (16)
    propagateVariableModeChange(ws);
    expect(graph.getNode(rect.id)?.components.transform.width).toBe(16);

    // A node WITHOUT the override ancestor should get the global mode (8)
    const standalone = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(standalone);
    graph.updateComponent(standalone.id, 'variableBindings', {
      bindings: {
        'transform:width': { variablePath: 'spacing.base', expectedType: 'dimension' },
      },
    });

    propagateVariableModeChange(ws);
    expect(graph.getNode(standalone.id)?.components.transform.width).toBe(8);
  });
});

describe('orphan-binding resilience', () => {
  it('does not crash when a bound variable is removed; node keeps its last concrete value', () => {
    const ws = setupWorkspace();
    const graph = ws.getActiveGraph();

    // Bind width to spacing.base → resolved once = 8.
    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(rect);
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'transform:width': { variablePath: 'spacing.base', expectedType: 'dimension' },
      },
    });
    propagateVariableChange(ws, new Set(['spacing.base']));
    expect(graph.getNode(rect.id)!.components.transform.width).toBe(8);

    // Remove the variable from the store (simulating an out-of-history mutation
    // or an import that dropped the variable). Binding is now dangling.
    ws.variableStore.removeVariable('s1', 'spacing.base');

    // A subsequent propagation pass — whether triggered by another variable
    // change or a mode switch — must NOT throw and must NOT corrupt the node.
    expect(() => propagateVariableChange(ws, new Set(['spacing.base']))).not.toThrow();
    expect(() => propagateVariableModeChange(ws)).not.toThrow();

    // The node's concrete width stays at its last-written value.
    expect(graph.getNode(rect.id)!.components.transform.width).toBe(8);
  });

  it('does not crash when mode switch hits a node with a dangling binding', () => {
    const ws = setupWorkspace();
    const graph = ws.getActiveGraph();

    const rect = createNode('rect', { x: 0, y: 0, width: 100, height: 50 });
    graph.addNode(rect);
    graph.updateComponent(rect.id, 'variableBindings', {
      bindings: {
        'transform:width': { variablePath: 'does.not.exist', expectedType: 'dimension' },
      },
    });

    expect(() => propagateVariableModeChange(ws)).not.toThrow();
    // Width remains at its initial value — the binding never wrote anything.
    expect(graph.getNode(rect.id)!.components.transform.width).toBe(100);
  });
});
