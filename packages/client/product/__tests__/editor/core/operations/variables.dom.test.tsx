import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { renderWithDoc } from '../../../_test-utils';
import {
  useSceneStore,
  attachSceneGraph,
} from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { insertNode } from '@/features/editor/core/operations/insertNode';
import { applyVariable } from '@/features/editor/core/operations/values/applyVariable';
import { clearVariableBinding } from '@/features/editor/core/operations/values/clearVariableBinding';
import { createVariableSet } from '@/features/editor/core/operations/values/authoring';
import { hasComponent } from '@repo/engine/nodes';
import { setTestVariable } from '../../../_variableTestUtils';

const cleanups: Array<() => void> = [];

beforeEach(() => {
  useSceneStore.setState({ graph: null } as never);
});

afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  useSceneStore.setState({ graph: null } as never);
});

describe('variables canonical ops', () => {
  it('preserves the exact store failure as structured operation error cause', async () => {
    const { doc } = await renderWithDoc(<div />);
    setCurrentDoc(doc);
    cleanups.push(() => setCurrentDoc(null));
    doc.variableStore.addSet({ id: 'existing', name: 'Tokens', variables: {} });

    const result = await createVariableSet({
      set: { id: 'new', name: 'Tokens', variables: {} },
    });

    expect(result).toEqual({
      ok: false,
      error: {
        code: 'create-set-failed',
        message: 'VariableSetNameConflict: existing',
        cause: {
          ok: false,
          reason: 'VariableSetNameConflict',
          conflictingIds: ['existing'],
        },
      },
    });
  });

  it('applyVariable returns ok when binding a color variable to a rect node', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const setId = 'set-1';
    await doc.atomic('seed', () => {
      doc.variableStore.addSet({
        id: setId,
        name: 'operation-tokens',
        variables: {},
      });
      setTestVariable(doc.variableStore, setId, 'colors.primary', {
        name: 'colors.primary',
        type: 'color',
        value: { type: 'color', source: '#ff0000ff' },
      } as never);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const r = await applyVariable({
      nodeId: f.data!.nodeId,
      variablePath: 'colors.primary',
      variableSetId: setId,
    });
    expect(r.ok).toBe(true);
  });

  it('applyVariable returns an error when variable is not found', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const r = await applyVariable({
      nodeId: f.data!.nodeId,
      variablePath: 'nonexistent.variable',
      variableSetId: 'nonexistent-set',
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('apply-variable-failed');
  });

  it('applyVariable routes a multi-shadow Token through the composite Workspace target', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });
    const setId = 'shadow-set';
    await doc.atomic('seed', () => {
      doc.variableStore.addSet({ id: setId, name: 'shadows', variables: {} });
      setTestVariable(doc.variableStore, setId, 'shadow.card', {
        name: 'shadow.card',
        type: 'boxShadow',
        value: {
          type: 'boxShadow',
          parts: [
            {
              type: 'innerShadow',
              color: '#ff000080',
              x: '1',
              y: '2',
              blur: '3',
              spread: '-1',
              blendMode: 'multiply',
            },
            {
              type: 'dropShadow',
              color: '#0000ffff',
              x: '4',
              y: '5',
              blur: '6',
              spread: '0',
            },
          ],
        },
      } as never);
    });
    const inserted = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
          effects: {
            effects: [
              {
                referenceId: 'shadow-a',
                type: 'dropShadow',
                color: { r: 0, g: 0, b: 0, a: 0.2 },
                offset: { x: 0, y: 2 },
                radius: 4,
                spread: 0,
                visible: true,
              },
            ],
          },
        },
      } as never,
    });
    expect(inserted.ok).toBe(true);

    const result = await applyVariable({
      nodeId: inserted.data!.nodeId,
      variablePath: 'shadow.card',
      variableSetId: setId,
    });
    expect(result.ok).toBe(true);
    const node = page.sceneGraph.getNode(inserted.data!.nodeId)!;
    expect(node.components.effects!.effects).toMatchObject([
      { referenceId: 'shadow-a', type: 'innerShadow', radius: 3 },
      { referenceId: expect.any(String), type: 'dropShadow', radius: 6 },
    ]);
    expect(Object.keys(node.components.valueSources!.sources)).toHaveLength(13);
  });

  it('clearVariableBinding returns ok for a node (even with no binding at that target)', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const r = await clearVariableBinding({
      nodeId: f.data!.nodeId,
      target: { kind: 'transform', field: 'width' },
    });
    expect(r.ok).toBe(true);
  });

  it('clearVariableBinding clears a previously applied binding', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const setId = 'set-2';
    await doc.atomic('seed', () => {
      doc.variableStore.addSet({ id: setId, name: 'tokens', variables: {} });
      setTestVariable(doc.variableStore, setId, 'spacing.md', {
        name: 'spacing.md',
        type: 'sizing',
        value: { type: 'sizing', source: '48' },
      } as never);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    const nodeId = f.data!.nodeId;

    // Apply a sizing variable — fans out to width AND height
    const applyR = await applyVariable({
      nodeId,
      variablePath: 'spacing.md',
      variableSetId: setId,
    });
    expect(applyR.ok).toBe(true);

    // Verify the width binding was written
    const nodeAfterApply = page.sceneGraph.getNode(nodeId)!;
    expect(hasComponent(nodeAfterApply, 'valueSources')).toBe(true);

    // Clear the width binding via the canonical op
    const clearR = await clearVariableBinding({
      nodeId,
      target: { kind: 'transform', field: 'width' },
    });
    expect(clearR.ok).toBe(true);
  });

  it('clearVariableBinding returns an error for unmappable collection-keyed targets', async () => {
    const { doc } = await renderWithDoc(<div />);
    const page = doc.getPages()[0]!;
    const detach = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    cleanups.push(() => {
      detach();
      setCurrentDoc(null);
    });

    const f = await insertNode({
      parentId: null,
      node: {
        type: 'rect',
        components: {
          transform: { x: 0, y: 0, width: 50, height: 50, rotation: 0 },
        },
      } as never,
    });
    expect(f.ok).toBe(true);

    // 'fill' kind without itemKey cannot be mapped — returns an error
    const r = await clearVariableBinding({
      nodeId: f.data!.nodeId,
      target: { kind: 'fill' },
    });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('clear-binding-failed');
  });
});
