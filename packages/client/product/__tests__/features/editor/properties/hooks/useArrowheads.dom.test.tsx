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
import { useArrowheads } from '@/features/editor/ui/properties/hooks/useArrowheads';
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

describe('useArrowheads', () => {
  it('returns the single value for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        arrowheads: { startArrowhead: 'arrow', endArrowhead: 'circle' },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useArrowheads(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.startArrowhead).toBe('arrow');
    expect(result.current.endArrowhead).toBe('circle');
  });

  it('returns common value across matched selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        arrowheads: { startArrowhead: 'arrow', endArrowhead: 'none' },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        arrowheads: { startArrowhead: 'arrow', endArrowhead: 'none' },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useArrowheads(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.startArrowhead).toBe('arrow');
  });

  it('returns MIXED when values differ', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        arrowheads: { startArrowhead: 'arrow', endArrowhead: 'none' },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        arrowheads: { startArrowhead: 'circle', endArrowhead: 'none' },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useArrowheads(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.startArrowhead).toBe(MIXED);
    expect(result.current.endArrowhead).toBe('none');
  });

  it('multi-id setter applies to all ids in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        arrowheads: { startArrowhead: 'none', endArrowhead: 'none' },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('arrow', {
        arrowheads: { startArrowhead: 'none', endArrowhead: 'none' },
      }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useArrowheads(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.setStartArrowhead('arrow');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      page.sceneGraph.getNode('a')?.components.arrowheads?.startArrowhead,
    ).toBe('arrow');
    expect(
      page.sceneGraph.getNode('b')?.components.arrowheads?.startArrowhead,
    ).toBe('arrow');
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.arrowheads?.startArrowhead,
    ).toBe('none');
    expect(
      page.sceneGraph.getNode('b')?.components.arrowheads?.startArrowhead,
    ).toBe('none');
  });
});
