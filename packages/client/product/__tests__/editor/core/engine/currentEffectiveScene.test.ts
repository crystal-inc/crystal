import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  setCurrentLocalScene,
  subscribeEffectiveSceneNode,
} from '@/features/editor/core/engine/currentLocalScene';
import {
  attachSceneGraph,
  useSceneStore,
} from '@/features/editor/core/stores/scene';

afterEach(() => {
  setCurrentLocalScene(null);
  useSceneStore.setState({ graph: null } as never);
});

describe('effective scene node subscription', () => {
  it('invalidates for both canonical graph writes and owner-scoped overlays', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `effective-scene-${crypto.randomUUID()}`,
    });
    const page = doc.getPages()[0]!;
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    page.sceneGraph.addNode(node);
    attachSceneGraph(page.sceneGraph);
    const localScene = new LocalScene(page.sceneGraph);
    setCurrentLocalScene(localScene);
    const listener = vi.fn();
    const unsubscribe = subscribeEffectiveSceneNode(node.id, listener);
    listener.mockClear();

    page.sceneGraph.updateComponent(node.id, 'transform', { x: 20 });
    expect(listener).toHaveBeenCalledTimes(1);

    localScene.forOwner('preview').overrideNode(node.id, {
      transform: { x: 30 },
    });
    expect(listener).toHaveBeenCalledTimes(2);

    const replacement = new LocalScene(page.sceneGraph);
    setCurrentLocalScene(replacement);
    expect(listener).toHaveBeenCalledTimes(3);
    localScene.forOwner('retired-preview').overrideNode(node.id, {
      transform: { x: 40 },
    });
    expect(listener).toHaveBeenCalledTimes(3);
    replacement.forOwner('current-preview').overrideNode(node.id, {
      transform: { x: 50 },
    });
    expect(listener).toHaveBeenCalledTimes(4);

    unsubscribe();
    replacement.forOwner('released-preview').overrideNode(node.id, {
      transform: { x: 60 },
    });
    expect(listener).toHaveBeenCalledTimes(4);
    await doc.destroy();
  });
});
