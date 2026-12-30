import {
  registerLiveTestScene,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useImage } from '@/features/editor/ui/properties/hooks/useImage';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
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

// The scrub test drives the module-level live-edit controller; reset the
// engine singletons after each so no gesture / doc / overlay leaks into the next.

describe('useImage', () => {
  it('reads live image selection and edits every selected image in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('image', { image: { src: 'data:a', fit: 'fill' } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('image', { image: { src: 'data:b', fit: 'fill' } }),
      id: 'b',
    });

    page.sceneGraph.addNode({ ...createTestNode('rect'), id: 'rect' });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result, rerender } = renderHook(
      (ids: readonly string[]) => useImage(useResolvedNodeTargets(ids)),
      { wrapper, initialProps: ['a'] },
    );
    expect(result.current.exists).toBe(true);
    expect(result.current.src).toBe('data:a');

    rerender(['a', 'rect']);
    expect(result.current.exists).toBe(false);

    rerender(['a', 'b']);
    expect(result.current.exists).toBe(true);
    expect(result.current.src).toBe(MIXED);

    await act(async () => {
      result.current.setImage('data:NEW');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.image?.src).toBe(
      'data:NEW',
    );
    expect(page.sceneGraph.getNode('b')?.components.image?.src).toBe(
      'data:NEW',
    );
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.image?.src).toBe('data:a');
    expect(page.sceneGraph.getNode('b')?.components.image?.src).toBe('data:b');
  });

  it('reads an image without a scaling as smooth and sets pixelated on the whole selection in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    for (const id of ['a', 'b'])
      page.sceneGraph.addNode({
        ...createTestNode('image', { image: { src: 'data:a', fit: 'cover' } }),
        id,
      });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useImage(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.scaling).toBe('smooth');

    await act(async () => {
      result.current.setScaling('pixelated');
      await Promise.resolve();
      await Promise.resolve();
    });

    for (const id of ['a', 'b'])
      expect(page.sceneGraph.getNode(id)?.components.image).toEqual({
        src: 'data:a',
        fit: 'cover',
        scaling: 'pixelated',
      });
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    // Smooth is the absence of the field, so the image stores nothing new.
    await act(async () => {
      result.current.setScaling('smooth');
      await Promise.resolve();
      await Promise.resolve();
    });
    for (const id of ['a', 'b'])
      expect(page.sceneGraph.getNode(id)?.components.image).toStrictEqual({
        src: 'data:a',
        fit: 'cover',
      });
  });

  it('setTileScale SCRUB previews on LocalScene (graph pristine) and batches to ONE undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('image', {
        image: { src: 'data:a', fit: 'fill', tileScale: 1 },
      }),
      id: 'a',
    });
    const localScene = new LocalScene(page.sceneGraph);
    setCurrentDoc(doc);
    liveSceneReleases.push(registerLiveTestScene(doc, localScene).release);

    const { result } = renderHook(
      () => ({
        img: useImage(useResolvedNodeTargets(['a'])),
        gesture: useLiveEditSession(),
      }),
      { wrapper },
    );

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const versionBefore = page.sceneGraph.getVersion();

    act(() => {
      result.current.gesture.begin();
      result.current.img.setTileScale(2);
      result.current.img.setTileScale(3);
    });

    // INVARIANT: no graph write during the preview; committed tileScale + the
    // sibling `src` are untouched, version stable; the overlay carries the live
    // value (and keeps the other image fields via the full-component patch).
    expect(page.sceneGraph.getNode('a')?.components.image?.tileScale).toBe(1);
    expect(page.sceneGraph.getVersion()).toBe(versionBefore);
    const eff = localScene.getEffectiveNode('a')?.components.image;
    expect(eff?.tileScale).toBe(3);
    expect(eff?.src).toBe('data:a');

    await act(async () => {
      await result.current.gesture.commit();
    });
    expect(page.sceneGraph.getNode('a')?.components.image?.tileScale).toBe(3);
    expect(page.sceneGraph.getNode('a')?.components.image?.src).toBe('data:a');
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(localScene.isOverridden('a')).toBe(false);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.image?.tileScale).toBe(1);
  });

  it('setFit DISCRETE edit is its own single undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('image', { image: { src: 'data:a', fit: 'fill' } }),
      id: 'a',
    });

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useImage(useResolvedNodeTargets(['a'])),
      { wrapper },
    );

    // A select (no gesture) → one discrete atomic.
    await act(async () => {
      result.current.setFit('cover');
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.image?.fit).toBe('cover');
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.image?.fit).toBe('fill');
  });

  it('merges each adjustment with the latest image state', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('image', { image: { src: 'data:a', fit: 'fill' } }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useImage(useResolvedNodeTargets(['a'])),
      { wrapper },
    );

    await act(async () => {
      result.current.setAdjustment('exposure', 0.25);
    });
    await act(async () => {
      result.current.setAdjustment('contrast', 0.5);
    });

    expect(
      page.sceneGraph.getNode('a')?.components.image?.adjustments,
    ).toMatchObject({
      exposure: 0.25,
      contrast: 0.5,
    });
  });
});
