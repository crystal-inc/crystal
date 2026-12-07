import { expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { createTestNode } from '@repo/engine/testing';
import { useSceneHasRootNodes } from '@/features/editor/core/hooks/useSceneHasRootNodes';

it('updates root emptiness without re-rendering consumers while the scene stays non-empty', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const graph = doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  const renders: boolean[] = [];
  const { result, unmount } = renderHook(() => {
    const hasRoots = useSceneHasRootNodes();
    renders.push(hasRoots);
    return hasRoots;
  }, { wrapper });
  try {
    expect(result.current).toBe(false);
    act(() => { graph.addNode({ ...createTestNode('frame'), id: 'a' }); });
    expect(result.current).toBe(true);
    const withFirstRoot = renders.length;
    act(() => { graph.addNode({ ...createTestNode('frame'), id: 'b' }); });
    act(() => { graph.removeNode('a'); });
    expect(renders).toHaveLength(withFirstRoot);
    act(() => { graph.removeNode('b'); });
    expect(result.current).toBe(false);
  } finally {
    unmount();
    await doc.destroy();
  }
});
