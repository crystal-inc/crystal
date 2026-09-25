import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useLayoutChild } from '@/features/editor/ui/properties/hooks/useAutoLayout';
import {
  DEFAULT_FLEX_ITEM_LAYOUT,
  DEFAULT_FLEX_LAYOUT,
} from '@repo/engine/layout';
import { createTestNode } from '@repo/engine/testing';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';

const baseLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed' as const, vertical: 'fixed' as const },
  distribution: { mode: 'packed' as const, gap: 8 },
  padding: { top: 8, right: 8, bottom: 8, left: 8 },
};

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  setCurrentLocalScene(new LocalScene(page.sceneGraph));
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
}

afterEach(() => setCurrentLocalScene(null));

describe('useLayoutChild — parent reactivity', () => {
  it('reactively flips isInsideAutoLayout when the parent gains auto-layout', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    // Parent frame without auto-layout.
    page.sceneGraph.addNode({
      ...createTestNode('frame', { children: { clipContent: true } }),
      id: 'parent',
    });
    // Child placed inside the parent.
    page.sceneGraph.addNode(
      { ...createTestNode('rect'), id: 'child' },
      'parent',
    );

    let renderCount = 0;
    const { result } = renderHook(
      () => {
        renderCount++;
        return useLayoutChild(useResolvedNodeTargets(['child']));
      },
      { wrapper },
    );
    expect(result.current.isInsideAutoLayout).toBe(false);
    const baselineRenders = renderCount;

    // Toggle auto-layout on the parent — child's hook must re-derive.
    await act(async () => {
      page.sceneGraph.updateComponent('parent', 'children', {
        clipContent: true,
        flexLayout: baseLayout,
      });
    });

    // The hook must observe the parent's layout change without us needing to
    // poke the child. Asserting a render happened is the signal that the
    // hook subscribed to the parent — without the parent-subscription fix,
    // no re-render fires and `result.current` keeps the stale value.
    expect(renderCount).toBeGreaterThan(baselineRenders);
    expect(result.current.isInsideAutoLayout).toBe(true);
    expect(result.current.parentLayout?.direction).toBe('horizontal');
  });

  it('Ignore auto layout restores fixed sizing while preserving constraints', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    graph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, flexLayout: baseLayout },
      }),
      id: 'parent',
    });
    graph.addNode(
      {
        ...createTestNode('group', {
          layoutChild: {
            ...DEFAULT_FLEX_ITEM_LAYOUT,
            sizing: { horizontal: 'fill', vertical: 'fill' },
          },
          constraints: { horizontal: 'max', vertical: 'center' },
        }),
        id: 'child',
      },
      'parent',
    );
    const { result } = renderHook(
      () => useLayoutChild(useResolvedNodeTargets(['child'])),
      { wrapper },
    );

    await act(async () => {
      result.current.setIsAbsolute(true);
    });

    await waitFor(() => {
      expect(graph.getNode('child')?.components.layoutChild).toMatchObject({
        sizing: { horizontal: 'fixed', vertical: 'fixed' },
        participation: 'absolute',
      });
    });
    expect(graph.getNode('child')?.components.constraints).toEqual({
      horizontal: 'max',
      vertical: 'center',
    });
  });
});
