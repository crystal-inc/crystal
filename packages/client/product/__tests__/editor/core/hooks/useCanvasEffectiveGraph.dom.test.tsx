import { LocalScene } from '@repo/engine/scene';
import { createTestNode } from '@repo/engine/testing';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import { useCanvasEffectiveGraph } from '@/features/editor/core/hooks/useCanvasTextEditor';
import {
  attachLiveTestScene,
  clearLiveTestScene,
} from '../../../_sceneTargetTestUtils';

it('reads the scene the canvas draws now, also after the canvas was replaced', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: `effective-graph-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const { sceneGraph } = attachLiveTestScene(doc);
  sceneGraph.addNode({
    ...createTestNode('rect', { transform: { x: 10 } }),
    id: 'box',
  });
  const presence = getDocumentPresence(doc);
  const drawnAt = (x: number) => {
    const scene = new LocalScene(sceneGraph);
    scene.forOwner(Symbol('layout')).overrideNode('box', { transform: { x } });
    act(() => setCurrentLocalScene(scene, presence));
  };
  act(() => setCurrentLocalScene(null, presence));
  const view = renderHook(useCanvasEffectiveGraph);
  const x = () => view.result.current?.getNode('box')?.components.transform.x;
  try {
    expect(x()).toBe(10);
    drawnAt(50);
    expect(x()).toBe(50);
    drawnAt(70);
    expect(x()).toBe(70);
  } finally {
    view.unmount();
    clearLiveTestScene(doc);
    setCurrentDoc(null);
    await doc.destroy();
  }
});
