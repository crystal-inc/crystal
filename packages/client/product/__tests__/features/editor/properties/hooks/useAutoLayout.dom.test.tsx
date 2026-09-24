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
import { DEFAULT_FLEX_LAYOUT, type FlexLayout } from '@repo/engine/layout';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';

import { createTestNode } from '@repo/engine/testing';
import { MIXED } from '@/features/editor/core/utils/mixed';

const baseLayout: FlexLayout = {
  ...DEFAULT_FLEX_LAYOUT,
  sizing: { horizontal: 'fixed', vertical: 'fixed' },
  distribution: { mode: 'packed', gap: 8 },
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

describe('useAutoLayout', () => {
  it('reports hasAutoLayout for a single layouted frame', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, flexLayout: baseLayout },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.hasAutoLayout).toBe(true);
    expect(result.current.layout?.direction).toBe('horizontal');
  });

  it('treats absent and explicit wrap defaults as the same multi-selection state', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, flexLayout: baseLayout },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: {
          clipContent: true,
          flexLayout: {
            ...baseLayout,
            wrap: false,
            counterAxis: { mode: 'auto' },
          },
        },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );

    expect(result.current.hasAutoLayout).toBe(true);
    expect(result.current.layout).not.toBeNull();
  });

  it('reports mixed Auto Layout fields independently without hiding shared values', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: {
          clipContent: true,
          flexLayout: {
            ...baseLayout,
            direction: 'horizontal',
            distribution: { mode: 'packed', gap: 60 },
            padding: { top: 10, right: 10, bottom: 10, left: 15 },
            stacking: 'last-on-top',
            sizing: { horizontal: 'fixed', vertical: 'hug' },
            wrap: true,
          },
        },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: {
          clipContent: true,
          flexLayout: {
            ...baseLayout,
            direction: 'vertical',
            distribution: { mode: 'packed', gap: 10 },
            padding: { top: 20, right: 20, bottom: 20, left: 15 },
            stacking: 'first-on-top',
            sizing: { horizontal: 'hug', vertical: 'fixed' },
          },
        },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );

    expect(result.current.hasAutoLayout).toBe(true);
    expect(result.current.layout).toMatchObject({
      direction: MIXED,
      gap: MIXED,
      paddingTop: MIXED,
      paddingRight: MIXED,
      paddingBottom: MIXED,
      paddingLeft: 15,
      stacking: MIXED,
      widthSizing: MIXED,
      heightSizing: MIXED,
      wrap: MIXED,
    });
  });

  it('multi-id setGap fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, flexLayout: baseLayout },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('frame', {
        children: { clipContent: true, flexLayout: baseLayout },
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
        page.sceneGraph.getNode('a')?.components.children?.flexLayout
          ?.distribution.gap,
      ).toBe(24);
      expect(
        page.sceneGraph.getNode('b')?.components.children?.flexLayout
          ?.distribution.gap,
      ).toBe(24);
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.children?.flexLayout
        ?.distribution.gap,
    ).toBe(8);
    expect(
      page.sceneGraph.getNode('b')?.components.children?.flexLayout
        ?.distribution.gap,
    ).toBe(8);
  });

  it('gap scrub reflows only the effective scene until one terminal commit', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const frame = createNode('frame', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      children: {
        flexLayout: {
          ...baseLayout,
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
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

    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
        .gap,
    ).toBe(8);
    expect(graph.getNode(second.id)?.components.transform.x).toBe(18);
    expect(
      localScene.getEffectiveNode(frame.id)?.components.children?.flexLayout
        ?.distribution.gap,
    ).toBe(20);
    expect(localScene.getEffectiveNode(second.id)?.components.transform.x).toBe(
      30,
    );

    act(() => {
      result.current.gapEdit.end();
    });

    await waitFor(() => {
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
      expect(graph.getNode(second.id)?.components.transform.x).toBe(30);
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('horizontal padding scrub previews both sides and commits one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const frame = createNode('frame', {
      children: { flexLayout: baseLayout },
    });
    graph.addNode(frame);
    const localScene = new LocalScene(graph);
    setCurrentLocalScene(localScene);
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useAutoLayout(useResolvedNodeTargets([frame.id])),
      { wrapper },
    );

    act(() => {
      result.current.paddingHorizontalEdit.begin();
      result.current.paddingHorizontalEdit.write(12);
      result.current.paddingHorizontalEdit.write(18);
    });
    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.padding,
    ).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
    expect(
      localScene.getEffectiveNode(frame.id)?.components.children?.flexLayout
        ?.padding,
    ).toEqual({ top: 8, right: 18, bottom: 8, left: 18 });

    act(() => result.current.paddingHorizontalEdit.end());
    await waitFor(() => {
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.padding,
      ).toEqual({ top: 8, right: 18, bottom: 8, left: 18 });
    });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    act(() => doc.undo.undo());
    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.padding,
    ).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });
  });

  it('cancels source and reflow previews when the canvas page projection changes', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const frame = createTestNode('frame', {
      children: { flexLayout: baseLayout },
    });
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
    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
        .gap,
    ).toBe(8);
  });

  it('commits source detach, gap, and reflow as one undo item', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const frame = createTestNode('frame', {
      children: { flexLayout: baseLayout },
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
      expect(
        graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
          .gap,
      ).toBe(20);
    });

    expect(graph.getNode(frame.id)?.components.valueSources).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    act(() => doc.undo.undo());
    expect(
      graph.getNode(frame.id)?.components.children?.flexLayout?.distribution
        .gap,
    ).toBe(8);
    expect(
      graph.getNode(frame.id)?.components.valueSources?.sources['layout:gap']
        ?.source,
    ).toBe('{spacing.gap}');
  });
});
