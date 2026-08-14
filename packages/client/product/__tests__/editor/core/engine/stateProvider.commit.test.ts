import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import * as workspaceActions from '@/features/editor/core/workspace/workspaceActions';
import { creationPropertyMemory } from '@/features/editor/core/creation-property-memory/creationPropertyMemory';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { nodeSceneTarget, type SceneGraph } from '@repo/engine/scene';

import { createTestNode } from '@repo/engine/testing';
import { createSetPropertyIntent } from '@repo/engine/operations';
import { DEFAULT_TEXT_CREATION_PROPERTIES } from '@repo/engine/nodes';

vi.mock('@/shared/stores/theme', () => ({
  useAppThemeStore: {
    getState: () => ({ theme: 'light' }),
  },
}));

afterEach(() => {
  vi.restoreAllMocks();
  setCurrentDoc(null);
  useActivePageStore.getState().setActivePageId(null);
  useSelectionStore.getState().clearSelection();
  creationPropertyMemory.resetAll();
});

function addFrameInstanceRootFixture(graph: SceneGraph): void {
  const set = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    }),
    id: 'set',
    name: 'Card',
  };
  const variant = {
    ...createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { width: 240, height: 120 },
    }),
    id: 'variant',
  };
  const instance = {
    ...createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
      transform: { width: 100, height: 60 },
    }),
    id: 'instance',
  };

  graph.batchUpdate(() => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(instance);
  });
}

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
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-action',
    });
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();

    await state.commit('Canvas action', (scene) => {
      scene.addNode({ ...createTestNode('rect'), id: 'from-capability' });
    });

    expect(page.sceneGraph.getNode('from-capability')).toBeDefined();
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toMatchObject(
      {
        kind: 'local',
        ownerId: 'client-product',
        label: 'Canvas action',
        actionId: expect.any(String),
      },
    );
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('commits semantic canvas edits through the page owning the captured graph', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-semantic-edit',
    });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createTestNode('rect'),
      id: 'semantic-target',
    });
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();

    await state.commitEditIntents('Canvas opacity', [
      createSetPropertyIntent(
        { kind: 'node', nodeId: 'semantic-target' },
        {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
        0.4,
      ),
    ]);

    expect(
      page.sceneGraph.getNode('semantic-target')?.components.appearance.opacity,
    ).toBe(0.4);
    expect(doc.undo.manager.undoStack.at(-1)?.meta.get('origin')).toMatchObject(
      {
        kind: 'local',
        ownerId: 'client-product',
        label: 'Canvas opacity',
        actionId: expect.any(String),
      },
    );

    setCurrentDoc(null);
    await doc.destroy();
  });

  it('captures frame creation properties after a successful semantic resize', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-frame-resize',
    });
    const page = doc.getPages()[0]!;
    page.sceneGraph.addNode({
      ...createTestNode('frame'),
      id: 'frame-target',
    });
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    creationPropertyMemory.reset('frame');
    const state = createStateProvider();

    await state.commitEditIntents('Resize frame', [
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        240,
      ),
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['height'],
        },
        160,
      ),
    ]);

    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 240,
      height: 160,
    });

    setCurrentDoc(null);
    await doc.destroy();
  });

  it('preserves frame memory when a semantic resize is rejected', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-rejected-frame-resize',
    });
    const page = doc.getPages()[0]!;
    attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    const state = createStateProvider();
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });

    await expect(
      state.commitEditIntents('Resize missing frame', [
        createSetPropertyIntent(
          nodeSceneTarget('missing-frame'),
          {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          320,
        ),
      ]),
    ).rejects.toBeDefined();

    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 220,
      height: 140,
    });

    setCurrentDoc(null);
    await doc.destroy();
  });

  it('captures effective committed geometry for an instance-root frame', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-instance-root-frame-resize',
    });
    const page = doc.getPages()[0]!;
    addFrameInstanceRootFixture(page.sceneGraph);
    const detachGraph = attachSceneGraph(page.sceneGraph);
    setCurrentDoc(doc);
    useActivePageStore.getState().setActivePageId(page.id);
    creationPropertyMemory.capture('frame', { width: 220, height: 140 });
    const state = createStateProvider();

    await state.commitEditIntents('Resize frame instance root', [
      createSetPropertyIntent(
        nodeSceneTarget('instance'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        300,
      ),
      createSetPropertyIntent(
        nodeSceneTarget('instance'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['height'],
        },
        150,
      ),
    ]);

    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 300,
      height: 150,
    });

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('captures semantic edits from their original context after the active document changes', async () => {
    const committedDoc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-stable-capture-source',
    });
    const committedPage = committedDoc.getPages()[0]!;
    committedPage.sceneGraph.addNode({
      ...createTestNode('frame'),
      id: 'frame-target',
    });
    const detachCommittedGraph = attachSceneGraph(committedPage.sceneGraph);
    setCurrentDoc(committedDoc);
    useActivePageStore.getState().setActivePageId(committedPage.id);
    const state = createStateProvider();

    const otherDoc = await WorkspaceTesting.open({
      workspaceId: 'state-provider-stable-capture-other',
    });
    const otherPage = otherDoc.getPages()[0]!;
    otherPage.sceneGraph.addNode({
      ...createTestNode('frame', {
        transform: { width: 480, height: 360 },
      }),
      id: 'frame-target',
    });

    let actionEntered!: () => void;
    let releaseAction!: () => void;
    const entered = new Promise<void>((resolve) => {
      actionEntered = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      releaseAction = resolve;
    });
    const originalRunWorkspaceAction = workspaceActions.runWorkspaceAction;
    const runSpy = vi
      .spyOn(workspaceActions, 'runWorkspaceAction')
      .mockImplementation((doc, label, action) =>
        originalRunWorkspaceAction(doc, label, async (mutation) => {
          const result = action(mutation);
          actionEntered();
          await gate;
          return result;
        }),
      );

    const pending = state.commitEditIntents('Resize stable frame', [
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        240,
      ),
      createSetPropertyIntent(
        nodeSceneTarget('frame-target'),
        {
          kind: 'component-field',
          component: 'transform',
          path: ['height'],
        },
        160,
      ),
    ]);
    await entered;

    const detachOtherGraph = attachSceneGraph(otherPage.sceneGraph);
    setCurrentDoc(otherDoc);
    useActivePageStore.getState().setActivePageId(otherPage.id);
    releaseAction();
    await pending;

    expect(
      committedPage.sceneGraph.getNode('frame-target')?.components.transform,
    ).toMatchObject({ width: 240, height: 160 });
    expect(creationPropertyMemory.get('frame')).toEqual({
      width: 240,
      height: 160,
    });

    runSpy.mockRestore();
    detachOtherGraph();
    detachCommittedGraph();
    setCurrentDoc(null);
    await otherDoc.destroy();
    await committedDoc.destroy();
  });

});
