import {
  registerLiveTestScene,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useAppearance } from '@/features/editor/ui/properties/hooks/useAppearance';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { createTestNode } from '@repo/engine/testing';

const liveSceneReleases: Array<() => void> = [];
afterEach(() => {
  for (const release of liveSceneReleases.splice(0)) release();
});

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  const scene = registerLiveTestScene(doc);
  liveSceneReleases.push(scene.release);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

describe('useAppearance', () => {
  it('reads empty, single, common, and mixed selections without writing', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    for (const id of ['a', 'b']) {
      graph.addNode({
        ...createTestNode('rect', { appearance: { opacity: 0.5 } }),
        id,
      });
    }
    const before = doc.undo.undoStackLength;
    const { result, rerender } = renderHook(
      ({ ids }) => useAppearance(useResolvedNodeTargets(ids)),
      { wrapper, initialProps: { ids: [] as string[] } },
    );

    expect(result.current.exists).toBe(false);
    expect(result.current.opacity).toBeUndefined();
    await act(async () => result.current.setOpacity(0.25));
    expect(doc.undo.undoStackLength).toBe(before);

    rerender({ ids: ['a'] });
    expect(result.current.exists).toBe(true);
    expect(result.current.opacity).toBe(0.5);
    rerender({ ids: ['a', 'b'] });
    expect(result.current.opacity).toBe(0.5);

    act(() => graph.updateComponent('b', 'appearance', { opacity: 0.7 }));
    expect(result.current.opacity).toBe(MIXED);
  });

  it('edits one node and then fans out to both in another undo step', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    for (const id of ['a', 'b']) {
      graph.addNode({
        ...createTestNode('rect', { appearance: { opacity: 1 } }),
        id,
      });
    }
    const opacity = (id: string) =>
      graph.getNode(id)?.components.appearance.opacity;
    doc.undo.stopCapturing();
    const before = doc.undo.undoStackLength;
    const { result, rerender } = renderHook(
      ({ ids }) => useAppearance(useResolvedNodeTargets(ids)),
      { wrapper, initialProps: { ids: ['a'] } },
    );
    await act(async () => result.current.setOpacity(0.25));
    expect(opacity('a')).toBe(0.25);
    expect(opacity('b')).toBe(1);
    expect(doc.undo.undoStackLength).toBe(before + 1);

    doc.undo.stopCapturing();
    rerender({ ids: ['a', 'b'] });
    await act(async () => result.current.setOpacity(0.3));
    expect(opacity('a')).toBe(0.3);
    expect(opacity('b')).toBe(0.3);
    expect(doc.undo.undoStackLength).toBe(before + 2);

    await act(async () => doc.undo.undo());
    expect(opacity('a')).toBe(0.25);
    expect(opacity('b')).toBe(1);
    await act(async () => doc.undo.undo());
    expect(opacity('a')).toBe(1);
    expect(opacity('b')).toBe(1);
  });
});
