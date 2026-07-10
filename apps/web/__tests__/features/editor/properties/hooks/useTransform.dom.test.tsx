import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useTransform } from '@/features/editor/ui/properties/hooks/useTransform';
import { useLiveScrub } from '@/features/editor/core/workspace/useLiveScrub';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { createNode } from '@repo/engine/nodes';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  wrapper: ({ children }: { children: ReactNode }) => JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({ workspaceId: `t-${crypto.randomUUID()}` });
  const page = doc.getPages()[0];
  attachSceneGraph(page.sceneGraph);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, wrapper };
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

  it('a multi-id setX SCRUB (session bracket) lands ONE undo entry that reverts to the start', async () => {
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
    doc.undo.stopCapturing();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => ({ t: useTransform(['a', 'b']), scrub: useLiveScrub() }),
      { wrapper },
    );
    // A real scrub: begin → several bbox-delta preview frames (ephemeralLive,
    // SYNCHRONOUS, so each recomputes off the prior frame: 10→100→200→300) →
    // release. The whole gesture lands as ONE atomic on release.
    act(() => {
      result.current.scrub.begin();
      result.current.t.setX(100);
      result.current.t.setX(200);
      result.current.t.setX(300);
    });
    await act(async () => {
      result.current.scrub.end();
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(300);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(320);

    await act(async () => {
      doc.undo.undo();
    });
    // One undo unwinds the whole gesture back to the pre-scrub position.
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(10);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(30);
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
