import { type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { propagateValueSources, WorkspaceActionRunner } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setValueSource } from '@/features/editor/core/operations/values';
import { useVariablePicker } from '@/features/editor/core/values/hooks/useVariablePicker';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { addTestSet } from '../../../_variableTestUtils';

afterEach(() => {
  cleanup();
});

describe('Sizing Property-source public lifecycle', () => {
  it('binds through the picker hook, types Height, propagates, detaches, and undo/redoes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `property-source-lifecycle-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
        'card.size': {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '4rem' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const picker = renderHook(
      () =>
        useVariablePicker(card.id, {
          kind: 'transform',
          field: 'width',
        }),
      { wrapper },
    );

    act(() => {
      picker.result.current.bind({ name: 'card.size', type: 'sizing' });
    });
    await act(async () => awaitWorkspaceActionsIdle(doc));
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      64,
    );

    const typedHeight = await setValueSource({
      nodeId: card.id,
      target: { kind: 'transform', field: 'height' },
      text: '{card.size}',
    });
    expect(typedHeight.ok).toBe(true);
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform,
    ).toMatchObject({ width: 64, height: 64 });

    const token = doc.variableStore.getFlatContext().get('card.size');
    if (!token?.id) throw new Error('Expected materialized card.size Token');
    const tokenId = token.id;
    const propagated = await new WorkspaceActionRunner(doc).run(
      'Update card size',
      (mutation) => {
        mutation.variables().setVariable('tokens', tokenId, {
          id: tokenId,
          setId: 'tokens',
          path: 'card.size',
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '5rem' },
        });
        return propagateValueSources(doc, mutation, new Set(['card.size']));
      },
    );
    expect(propagated.ok).toBe(true);
    if (!propagated.ok) throw propagated.error.cause;
    expect(propagated.value).toHaveLength(2);
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform,
    ).toMatchObject({ width: 80, height: 80 });

    act(() => picker.result.current.detach());
    await act(async () => awaitWorkspaceActionsIdle(doc));
    expect(
      page.sceneGraph.getNode(card.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toBeUndefined();

    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode(card.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toEqual({ source: '{card.size}' });
    await doc.undo.redoAsync();
    expect(
      page.sceneGraph.getNode(card.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toBeUndefined();

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });
});
