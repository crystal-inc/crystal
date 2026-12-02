import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph, useSceneNodes } from '@/features/editor/core/stores/scene';
import { createTestNode } from '@repo/engine/testing';
import { useSceneHasRootNodes } from '@/features/editor/core/hooks/useSceneHasRootNodes';

async function setup(): Promise<{ doc: WorkspaceDoc; wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element }> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

describe('useSceneNodes', () => {
  it('returns nodes for all ids', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const a = { ...createTestNode('rect'), id: 'a' };
    const b = { ...createTestNode('rect'), id: 'b' };
    page.sceneGraph.addNode(a);
    page.sceneGraph.addNode(b);

    const { result } = renderHook(() => useSceneNodes(['a', 'b']), { wrapper });
    expect(result.current.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('re-renders when any id mutates', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const a = { ...createTestNode('rect'), id: 'a', name: 'Original' };
    page.sceneGraph.addNode(a);

    const { result } = renderHook(() => useSceneNodes(['a']), { wrapper });
    expect(result.current[0].name).toBe('Original');

    await act(async () => {
      page.sceneGraph.updateNode('a', { name: 'Renamed' });
    });
    expect(result.current[0].name).toBe('Renamed');
  });

  it('drops undefined results when an id is missing', async () => {
    const { wrapper } = await setup();
    const { result } = renderHook(() => useSceneNodes(['ghost']), { wrapper });
    expect(result.current).toEqual([]);
  });
});

it('updates root emptiness without re-rendering consumers while the scene stays non-empty', async () => {
  const { doc, wrapper } = await setup();
  const graph = doc.getPages()[0]!.sceneGraph;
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
