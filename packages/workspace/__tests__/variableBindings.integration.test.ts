/**
 * End-to-end test for the "click a variable to bind it" flow. Mirrors the
 * UI path: `doc.labeledTransact('Bind variable', () => graph.updateComponent(id, 'variableBindings', ...))`.
 *
 * Added after a user report that binding stopped working after the
 * ephemeralTransact / drag rewrite landed. Verifies the write path itself
 * so we can localise the failure (graph vs. React layer).
 */

import { describe, it, expect } from 'vitest';
import { WorkspaceTesting } from '../src/testing';
import type { BaseNode } from '@repo/engine/nodes';

function rect(id: string): BaseNode {
  return {
    id,
    type: 'rect',
    name: 'Rect',
    parentId: null,
    components: {
      transform: { x: 0, y: 0, width: 100, height: 50, rotation: 0 },
      appearance: { opacity: 1, visible: true, locked: false, blendMode: 'normal' },
    },
  };
}

describe('variable binding flow (end-to-end)', () => {
  it('labeledTransact + updateComponent(variableBindings) persists the binding', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    graph.addNode(rect('n1'));

    doc.labeledTransact('Bind variable', () => {
      graph.updateComponent('n1', 'variableBindings', {
        bindings: {
          'fill:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      });
    });

    const node = graph.getNode('n1');
    expect(node?.components.variableBindings?.bindings).toEqual({
      'fill:paint': { variablePath: 'color.primary', expectedType: 'color' },
    });
    await doc.destroy();
  });

  it('binding survives a subsequent ephemeralTransact transform write (simulates drag after bind)', async () => {
    // The drag rewrite runs `commit('Move', applySnapshot(...))` on every
    // pointerup — including pure clicks — and that writes the transform
    // component unconditionally. This test verifies that such writes do NOT
    // clobber the variableBindings stored on the same node.
    const doc = await WorkspaceTesting.open({ workspaceId: 'w1' });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    graph.addNode(rect('n1'));

    doc.labeledTransact('Bind variable', () => {
      graph.updateComponent('n1', 'variableBindings', {
        bindings: {
          'fill:paint': { variablePath: 'color.primary', expectedType: 'color' },
        },
      });
    });

    // Simulate drag pointerup: ephemeral revert + tracked reapply, both
    // writing only the transform component.
    doc.ephemeralTransact(() => {
      graph.updateComponent('n1', 'transform', { x: 0, y: 0, width: 100, height: 50, rotation: 0 });
    });
    doc.labeledTransact('Move', () => {
      graph.updateComponent('n1', 'transform', { x: 0, y: 0, width: 100, height: 50, rotation: 0 });
    });

    const node = graph.getNode('n1');
    expect(node?.components.variableBindings?.bindings).toEqual({
      'fill:paint': { variablePath: 'color.primary', expectedType: 'color' },
    });
    await doc.destroy();
  });
});
