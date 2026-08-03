// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';

import { createTestNode } from '@repo/engine/testing';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';

afterEach(() => {
  setCurrentDoc(null);
  useActivePageStore.getState().setActivePageId(null);
creationPropertyMemory.resetAll();
});

describe('CanvasStateProvider', () => {
  it('projects generic creation properties by node type', () => {
    const properties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontSize: 30,
    };
    creationPropertyMemory.capture('text', properties);

    const state = createStateProvider();

    // `capture` validates each field and stores its own parsed snapshot, so the
    // projection is compared by value — holding the caller's object would let a
    // later mutation reach session-sticky memory.
    expect(state.getCreationProperties('text')).toEqual(properties);
    expect(state.getCreationProperties('text')).not.toBe(properties);
    expect(state.getCreationProperties('rect')).toBeNull();
  });

  it('runs through WorkspaceActionRunner with the active-page scene capability', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'state-provider-action' });
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();

    await state.commit('Canvas action', (scene) => {
      scene.addNode({ ...createTestNode('rect'), id: 'from-capability' });
    });

    expect(page.sceneGraph.getNode('from-capability')).toBeDefined();
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toMatchObject({
      kind: 'local',
      ownerId: 'client-product',
      label: 'Canvas action',
      actionId: expect.any(String),
    });
    setCurrentDoc(null);
    await doc.destroy();
  });
});
