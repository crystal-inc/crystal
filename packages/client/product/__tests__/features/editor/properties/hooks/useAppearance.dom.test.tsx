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
  it('returns the single node value for a 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 0.5 } }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useAppearance(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.opacity).toBe(0.5);
    expect(result.current.exists).toBe(true);
  });

  it('returns the common value when all nodes carry the same value', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 0.5 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 0.5 } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useAppearance(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.opacity).toBe(0.5);
  });

  it('returns MIXED when values differ', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 0.4 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 0.7 } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useAppearance(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.opacity).toBe(MIXED);
  });

  it('single-id setter writes one workspace action', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 1 } }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useAppearance(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    await act(async () => {
      result.current.setOpacity(0.25);
    });
    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(
      0.25,
    );
  });

  it('multi-id setter fans out to every id under one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 1 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { appearance: { opacity: 1 } }),
      id: 'b',
    });

    // Close the seed's capture window so the edit below is a fresh discrete
    // action (the >500ms gap a real user leaves).
    doc.undo.stopCapturing();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useAppearance(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.setOpacity(0.3);
    });

    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(
      0.3,
    );
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(
      0.3,
    );
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.appearance.opacity).toBe(1);
    expect(page.sceneGraph.getNode('b')?.components.appearance.opacity).toBe(1);
  });

  it('no-ops on empty id list', async () => {
    const { wrapper } = await setup();
    const { result } = renderHook(
      () => useAppearance(useResolvedNodeTargets([])),
      { wrapper },
    );
    expect(result.current.exists).toBe(false);
    expect(result.current.opacity).toBeUndefined();
    // Should not throw.
    await act(async () => {
      result.current.setOpacity(0.5);
    });
  });
});
