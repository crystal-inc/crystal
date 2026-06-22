import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import type { SceneGraph } from '@repo/engine/scene';
import type { Variable, VariableSet } from '@repo/engine/variables';
import { createNode } from '@repo/engine/nodes';
import type { BaseNode } from '@repo/engine/nodes';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setValueSource, clearValueSource } from '@/features/editor/core/operations/values';

/**
 * Integration tests for `setValueSource` / `clearValueSource`. Each test boots
 * a fresh in-memory `WorkspaceDoc` (no IDB), attaches the scene store shim,
 * adds a node, then asserts against the GRAPH (resolved component value AND
 * the `valueSources` entry) — engine truth, not spies.
 */

let cleanups: Array<() => void> = [];

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: `ws-${Math.random().toString(36).slice(2)}` });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detachScene = attachSceneGraph(page.sceneGraph);
  cleanups.push(() => {
    detachScene();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { doc, graph: page.sceneGraph };
}

function makeSet(id: string, variables: Record<string, Variable>): VariableSet {
  return { id, name: id, variables };
}

async function addNode(doc: WorkspaceDoc, graph: SceneGraph, node: BaseNode): Promise<void> {
  await doc.atomic('add node', () => graph.addNode(node));
}

async function addVariable(doc: WorkspaceDoc, setId: string, variable: Variable) {
  await doc.atomic('seed variable', () => {
    if (!doc.variableStore.getSet(setId)) {
      doc.variableStore.addSet(makeSet(setId, {}));
    }
    doc.variableStore.setVariable(setId, variable.name, variable);
  });
}

const WIDTH = { kind: 'transform', field: 'width' } as const;

describe('setValueSource', () => {
  it('expression "25 + 3" → width 28 + entry stored', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 10 } });
    await addNode(doc, graph, node);
    const res = await setValueSource({ nodeId: node.id, target: WIDTH, text: '25 + 3' });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(28);
    expect(updated.components.valueSources?.sources['transform:width']?.source).toBe('25 + 3');
  });

  it('unit literal "1rem" (base 16) → width 16 + entry stored', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 10 } });
    await addNode(doc, graph, node);
    const res = await setValueSource({ nodeId: node.id, target: WIDTH, text: '1rem' });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(16);
    expect(updated.components.valueSources?.sources['transform:width']?.source).toBe('1rem');
  });

  it('plain number "100" → width 100 + NO entry', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 10 } });
    await addNode(doc, graph, node);
    const res = await setValueSource({ nodeId: node.id, target: WIDTH, text: '100' });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(100);
    expect(updated.components.valueSources?.sources['transform:width']).toBeUndefined();
  });

  it('plain number clears a pre-existing source entry', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 10 } });
    await addNode(doc, graph, node);

    // First set a non-trivial source so an entry exists.
    await setValueSource({ nodeId: node.id, target: WIDTH, text: '1rem' });
    expect(graph.getNode(node.id)!.components.valueSources?.sources['transform:width']).toBeDefined();

    // Now a plain number must drop it.
    const res = await setValueSource({ nodeId: node.id, target: WIDTH, text: '100' });
    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(100);
    expect(updated.components.valueSources).toBeUndefined();
  });

  it('reference "{spacing.base}" → entry + resolved px', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 10 } });
    await addNode(doc, graph, node);
    await addVariable(doc, 'spacing', {
      name: 'spacing.base',
      type: 'sizing',
      value: { type: 'sizing', source: '24' } as Variable['value'],
    });

    const res = await setValueSource({ nodeId: node.id, target: WIDTH, text: '{spacing.base}' });

    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(24);
    expect(updated.components.valueSources?.sources['transform:width']?.source).toBe('{spacing.base}');
  });

  it('invalid "abc" → ok:false, width unchanged, no entry', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 42 } });
    await addNode(doc, graph, node);
    const res = await setValueSource({ nodeId: node.id, target: WIDTH, text: 'abc' });

    expect(res.ok).toBe(false);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(42);
    expect(updated.components.valueSources).toBeUndefined();
  });

  it('valid-but-unresolvable "{does.not.exist}" → ok:false, NO orphan entry, width unchanged', async () => {
    // Regression: a syntactically-valid reference that can't resolve (no such
    // variable) parses fine, so the non-trivial branch writes the source entry
    // BEFORE resolve fails. Since the op RETURNS (not throws), doc.atomic does
    // not roll back → a dead `{does.not.exist}` entry would be committed. The
    // op must clear the just-written entry when resolve fails.
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 42 } });
    await addNode(doc, graph, node);

    const res = await setValueSource({ nodeId: node.id, target: WIDTH, text: '{does.not.exist}' });

    expect(res.ok).toBe(false);
    const updated = graph.getNode(node.id)!;
    expect(updated.components.transform.width).toBe(42);
    // No orphan entry left behind.
    expect(updated.components.valueSources).toBeUndefined();
  });
});

describe('clearValueSource', () => {
  it('drops the entry after a "1rem" set, leaves width as resolved px', async () => {
    const { doc, graph } = await setup();
    const node = createNode('rect', { transform: { width: 10 } });
    await addNode(doc, graph, node);

    await setValueSource({ nodeId: node.id, target: WIDTH, text: '1rem' });
    expect(graph.getNode(node.id)!.components.transform.width).toBe(16);
    expect(graph.getNode(node.id)!.components.valueSources?.sources['transform:width']).toBeDefined();

    const res = await clearValueSource({ nodeId: node.id, target: WIDTH });
    expect(res.ok).toBe(true);
    const updated = graph.getNode(node.id)!;
    // Entry gone; numeric component value left intact (already the resolved px).
    expect(updated.components.valueSources).toBeUndefined();
    expect(updated.components.transform.width).toBe(16);
  });
});
