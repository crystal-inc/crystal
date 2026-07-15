// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

afterEach(() => {
  setCurrentDoc(null);
  useActivePageStore.getState().setActivePageId(null);
});

describe('CanvasStateProvider.commit', () => {
  it('runs through WorkspaceActionRunner with the active-page scene capability', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'state-provider-action' });
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();

    await state.commit('Canvas action', (scene) => {
      scene.addNode({ ...createNode('rect'), id: 'from-capability' });
    });

    expect(page.sceneGraph.getNode('from-capability')).toBeDefined();
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toMatchObject({
      kind: 'local',
      ownerId: 'canvas-state-provider',
      label: 'Canvas action',
      actionId: expect.any(String),
    });
    setCurrentDoc(null);
    await doc.destroy();
  });
});
