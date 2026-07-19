import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useTransform } from '@/features/editor/ui/properties/hooks/useTransform';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { createNode } from '@repo/engine/nodes';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  localScene: LocalScene;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  const localScene = new LocalScene(page.sceneGraph);
  setCurrentLocalScene(localScene);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, localScene, wrapper };
}

describe('useTransform', () => {
  it('returns the single transform for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 10, y: 20, width: 30, height: 40 } }),
      id: 'a',
    });

    const { result } = renderHook(() => useTransform(['a']), { wrapper });
    expect(result.current.x).toBe(10);
    expect(result.current.y).toBe(20);
    expect(result.current.width).toBe(30);
    expect(result.current.height).toBe(40);
    expect(result.current.exists).toBe(true);
  });

  it('returns MIXED when values differ across the selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 100, y: 100, width: 10, height: 10 } }),
      id: 'b',
    });

    const { result } = renderHook(() => useTransform(['a', 'b']), { wrapper });
    expect(result.current.x).toBe(MIXED);
    expect(result.current.y).toBe(MIXED);
    expect(result.current.width).toBe(10);
  });

  it('single-id setX (typed edit) commits ONE isolated atomic undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }),
      id: 'a',
    });
    doc.undo.stopCapturing();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useTransform(['a']), { wrapper });
    // Outside a scrub, a setter is a discrete `doc.atomic` — async (drained by
    // `await act`), one undo entry.
    await act(async () => {
      result.current.setX(50);
    });
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(50);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('multi-id setX (typed edit) translates the whole selection by bbox delta in ONE entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 10, y: 0, width: 10, height: 10 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 30, y: 0, width: 10, height: 10 } }),
      id: 'b',
    });
    // bbox.x = 10 → setting X to 100 means dx = 90 → a.x=100, b.x=120.
    doc.undo.stopCapturing();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useTransform(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.setX(100);
    });

    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(100);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(120);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(10);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(30);
  });

  it('a single-id X scrub previews on the overlay then collapses to ONE undo entry', async () => {
    const { doc, localScene, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }),
      id: 'a',
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const version = page.sceneGraph.getVersion();

    const { result } = renderHook(
      () => ({ t: useTransform(['a']), g: useLiveEditSession() }),
      { wrapper },
    );

    act(() => {
      result.current.g.begin();
      for (const v of [20, 40, 60, 80]) result.current.t.setX(v);
    });

    // Committed graph pristine during the scrub; the transform previews on the
    // presence overlay (localScene stays pass-through for transform).
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
    expect(page.sceneGraph.getVersion()).toBe(version);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(localScene.isOverridden('a')).toBe(false);

    await act(async () => {
      await result.current.g.commit('X');
    });

    // ONE entry carries the net final X; undo reverts it.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(80);
    act(() => doc.undo.undo());
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
  });

  it('a multi-id W scrub keeps the bbox-delta math and lands ONE undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 20, y: 0, width: 10, height: 10 } }),
      id: 'b',
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    const { result } = renderHook(
      () => ({ t: useTransform(['a', 'b']), g: useLiveEditSession() }),
      { wrapper },
    );

    // bbox starts { width: 30 }. Scrub through intermediate widths to a final 60
    // → each node's width doubles (10 → 20), b.x scales 20 → 40 at commit.
    act(() => {
      result.current.g.begin();
      for (const v of [40, 50, 60]) result.current.t.setWidth(v);
    });
    // Nothing committed mid-scrub.
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(page.sceneGraph.getNode('a')?.components.transform.width).toBe(10);

    await act(async () => {
      await result.current.g.commit('Width');
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(page.sceneGraph.getNode('a')?.components.transform.width).toBe(20);
    expect(page.sceneGraph.getNode('b')?.components.transform.width).toBe(20);
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(40);
  });

  it('multi-id setWidth scales the bbox via computeResize', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 20, y: 0, width: 10, height: 10 } }),
      id: 'b',
    });
    // bbox starts as { x: 0, y: 0, width: 30, height: 10 }
    // Doubling width to 60 → each node's width doubles (10 → 20), b.x scales
    // from 20 → 40 (its relative position is preserved against the bbox left).

    const { result } = renderHook(() => useTransform(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.setWidth(60);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.transform.width).toBe(20);
    expect(page.sceneGraph.getNode('b')?.components.transform.width).toBe(20);
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(40);
  });

  it('toggleFlipHorizontal applies per-node uniformly', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 0, y: 0, width: 10, height: 10 } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', { transform: { x: 100, y: 100, width: 10, height: 10 } }),
      id: 'b',
    });

    const { result } = renderHook(() => useTransform(['a', 'b']), { wrapper });
    await act(async () => {
      result.current.toggleFlipHorizontal();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.transform.flipHorizontal).toBe(true);
    expect(page.sceneGraph.getNode('b')?.components.transform.flipHorizontal).toBe(true);
  });
});
