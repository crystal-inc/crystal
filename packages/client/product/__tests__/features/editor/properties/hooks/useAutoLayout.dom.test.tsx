import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useAutoLayout } from '@/features/editor/ui/properties/hooks/useAutoLayout';
import { createNode } from '@repo/engine/nodes';
import type { LayoutConfig } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';

import { createTestNode } from '@repo/engine/testing';

const baseLayout: LayoutConfig = {
  mode: 'horizontal',
  gap: 8,
  paddingTop: 8,
  paddingRight: 8,
  paddingBottom: 8,
  paddingLeft: 8,
  primaryAxisAlign: 'min',
  crossAxisAlign: 'min',
  itemReverseZIndex: false,
  widthSizing: 'fixed',
  heightSizing: 'fixed',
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

describe('useAutoLayout', () => {
  it('reports hasAutoLayout for a single layouted frame', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, layout: baseLayout },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.hasAutoLayout).toBe(true);
    expect(result.current.layout?.mode).toBe('horizontal');
  });

  it('multi-id setGap fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, layout: baseLayout },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, layout: baseLayout },
      }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    act(() => {
      result.current.setGap(24);
    });

    await waitFor(() => {
      expect(
        page.sceneGraph.getNode('a')?.components.children?.layout?.gap,
      ).toBe(24);
      expect(
        page.sceneGraph.getNode('b')?.components.children?.layout?.gap,
      ).toBe(24);
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.children?.layout?.gap).toBe(
      8,
    );
    expect(page.sceneGraph.getNode('b')?.components.children?.layout?.gap).toBe(
      8,
    );
  });

  it('gap scrub reflows only the effective scene until one terminal commit', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      children: {
        layout: {
          ...baseLayout,
          paddingTop: 0,
          paddingRight: 0,
          paddingBottom: 0,
          paddingLeft: 0,
        },
      },
    });
    graph.addNode(frame);
    const first = createNode('rect', {
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
    });
    const second = createNode('rect', {
      transform: { x: 18, y: 0, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(first, frame.id);
    graph.addNode(second, frame.id);
    const localScene = new LocalScene(graph);
    setCurrentLocalScene(localScene);
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets([frame.id])),
      { wrapper },
    );

    act(() => {
      result.current.gapEdit.begin();
      result.current.gapEdit.write(20);
    });

    expect(graph.getNode(frame.id)?.components.children?.layout?.gap).toBe(8);
    expect(graph.getNode(second.id)?.components.transform.x).toBe(18);
    expect(
      localScene.getEffectiveNode(frame.id)?.components.children?.layout?.gap,
    ).toBe(20);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      30,
    );

    act(() => {
      result.current.gapEdit.end();
    });

    await waitFor(() => {
      expect(graph.getNode(frame.id)?.components.children?.layout?.gap).toBe(
        20,
      );
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('cancels source and reflow previews when the canvas page projection changes', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const frame = createTestNode('frame', { children: { layout: baseLayout } });
    graph.addNode(frame);
    const localScene = new LocalScene(graph);
    setCurrentLocalScene(localScene);
    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets([frame.id])),
      { wrapper },
    );
    act(() => {
      result.current.gapEdit.begin();
      result.current.gapEdit.write(20);
    });
    expect(localScene.isEmpty()).toBe(false);

    act(() => setCurrentLocalScene(new LocalScene(graph)));

    expect(localScene.isEmpty()).toBe(true);
    expect(graph.getNode(frame.id)?.components.children?.layout?.gap).toBe(8);
  });

  it('commits source detach, gap, and reflow as one undo item', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const frame = createTestNode('frame', {
      children: { layout: baseLayout },
      valueSources: { sources: { 'layout:gap': { source: '{spacing.gap}' } } },
    });
    graph.addNode(frame);
    const child = createNode('rect', {
      transform: { x: 8, y: 8, width: 10, height: 10, rotation: 0 },
    });
    graph.addNode(child, frame.id);
    setCurrentLocalScene(new LocalScene(graph));
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets([frame.id])),
      { wrapper },
    );

    act(() => {
      result.current.gapEdit.begin();
      result.current.gapEdit.write(20);
      result.current.gapEdit.end();
    });
    await waitFor(() => {
      expect(graph.getNode(frame.id)?.components.children?.layout?.gap).toBe(
        20,
      );
    });

    expect(graph.getNode(frame.id)?.components.valueSources).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    act(() => doc.undo.undo());
    expect(graph.getNode(frame.id)?.components.children?.layout?.gap).toBe(8);
    expect(
      graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap']
        ?.source,
    ).toBe('{spacing.gap}');
  });
});
