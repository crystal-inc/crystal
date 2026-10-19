import {
  registerLiveTestScene,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { perCornerValue, uniformValue } from '@repo/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useCornerRadius } from '@/features/editor/ui/properties/hooks/useCornerRadius';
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

// The scrub tests drive the module-level live-edit controller; reset the
// engine singletons after each so no gesture / doc / overlay leaks into the next.

describe('useCornerRadius', () => {
  it('returns uniform value for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(12) },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useCornerRadius(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.perCorner).toBe(false);
    expect(result.current.uniformValue).toBe(12);
  });

  it('returns MIXED when radii differ', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(4) },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(8) },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useCornerRadius(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.cornerRadius).toBe(MIXED);
  });

  it('multi-id setUniform fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(4) },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(8) },
      }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useCornerRadius(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.setUniform(16);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(16));
    expect(
      page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(16));
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(4));
    expect(
      page.sceneGraph.getNode('b')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(8));
  });

  it('setUniform SCRUB previews on LocalScene (graph pristine) and batches to ONE undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(0) },
      }),
      id: 'a',
    });
    // A live overlay + current doc so the scrub previews on LocalScene and the
    // release commits through a real `doc.atomic` (exactly one labeled entry).
    const localScene = new LocalScene(page.sceneGraph);
    setCurrentDoc(doc);
    liveSceneReleases.push(registerLiveTestScene(doc, localScene).release);

    const { result } = renderHook(
      () => ({
        cr: useCornerRadius(useResolvedNodeTargets(['a'])),
        gesture: useLiveEditSession(),
      }),
      { wrapper },
    );

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const versionBefore = page.sceneGraph.getVersion();

    // Arm the gesture, then scrub across a couple of frames.
    act(() => {
      result.current.gesture.begin();
      result.current.cr.setUniform(4);
      result.current.cr.setUniform(9);
    });

    // INVARIANT: no graph write during the preview — committed value + version
    // are untouched; the overlay carries the live radius.
    expect(
      page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
    expect(page.sceneGraph.getVersion()).toBe(versionBefore);
    expect(
      localScene.getEffectiveNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(9));
    expect(doc.undo.undoStackLength).toBe(baseline);

    // Release → the whole scrub lands as ONE undo entry with the final value.
    await act(async () => {
      await result.current.gesture.commit();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(9));
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    // Overlay released back to pass-through.
    expect(localScene.isOverridden('a')).toBe(false);

    // Undo reverts the whole scrub in one step.
    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(0));
  });

  it('toggleMode DISCRETE edit is its own single undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(6) },
      }),
      id: 'a',
    });

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useCornerRadius(useResolvedNodeTargets(['a'])),
      { wrapper },
    );

    // A one-click toggle (no gesture) → one discrete atomic that flips uniform
    // → per-corner, preserving the value on every corner.
    await act(async () => {
      result.current.toggleMode();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(
      perCornerValue({
        topLeft: 6,
        topRight: 6,
        bottomRight: 6,
        bottomLeft: 6,
      }),
    );
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.cornerRadius?.cornerRadius,
    ).toEqual(uniformValue(6));
  });

  it('reports supportsPerCorner=false for radial shapes (polygon/star), true for rect', async () => {
    // Regression: radial shapes are uniform-radius-only (the kernel reads a
    // scalar and ignores a tuple), so the UI must NOT offer the per-corner
    // toggle for them — a tuple would silently drop all rounding.
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        cornerRadius: { cornerRadius: uniformValue(8) },
      }),
      id: 'r',
    });
    page.sceneGraph.addNode({
      ...createTestNode('star', {
        cornerRadius: { cornerRadius: uniformValue(8) },
      }),
      id: 's',
    });
    page.sceneGraph.addNode({
      ...createTestNode('polygon', {
        cornerRadius: { cornerRadius: uniformValue(8) },
      }),
      id: 'p',
    });

    expect(
      renderHook(() => useCornerRadius(useResolvedNodeTargets(['r'])), {
        wrapper,
      }).result.current.supportsPerCorner,
    ).toBe(true);
    expect(
      renderHook(() => useCornerRadius(useResolvedNodeTargets(['s'])), {
        wrapper,
      }).result.current.supportsPerCorner,
    ).toBe(false);
    expect(
      renderHook(() => useCornerRadius(useResolvedNodeTargets(['p'])), {
        wrapper,
      }).result.current.supportsPerCorner,
    ).toBe(false);
    // A mixed rect+star selection blocks per-corner (not EVERY node supports it).
    expect(
      renderHook(() => useCornerRadius(useResolvedNodeTargets(['r', 's'])), {
        wrapper,
      }).result.current.supportsPerCorner,
    ).toBe(false);
  });
});
