import {
  registerLiveTestScene,
  resolveTestSceneTarget,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { uniformValue } from '@repo/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useStroke } from '@/features/editor/ui/properties/hooks/useStroke';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import {
  createDefaultStroke,
  strokeScalarWidth,
  type Stroke,
} from '@repo/paint';

import { createTestNode } from '@repo/engine/testing';

const stroke = (
  r: number,
  g: number,
  b: number,
  width = 1,
  position: Stroke['position'] = 'center',
): Stroke => ({
  paint: { type: 'solid', color: { r, g, b, a: 1 } },
  weight: uniformValue(width),
  opacity: 1,
  position,
  visible: true,
});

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

describe('useStroke', () => {
  it('reads inherited strokes reactively from an instance active variant', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const inherited = stroke(1, 0, 0, 3);
    const updated = stroke(0, 0, 1, 5);
    const variant = {
      ...createTestNode('frame', { strokes: { strokes: [inherited] } }),
      id: 'variant',
    };
    graph.addNode(variant);
    const base = createTestNode('frame', {
      instance: { componentSetId: 'set', variantId: variant.id },
    });
    const {
      fills: _fills,
      strokes: _strokes,
      effects: _effects,
      ...components
    } = base.components;
    graph.addNode({ ...base, id: 'instance', components });

    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    expect(result.current.strokes).toMatchObject([inherited]);

    act(() => graph.replaceCollectionItems(variant.id, 'strokes', [updated]));
    expect(result.current.strokes).toMatchObject([updated]);
  });

  it('materializes the full inherited list when toggling an instance stroke weight mode', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const inherited = [stroke(1, 0, 0, 3), stroke(0, 0, 1, 5)];
    const variant = {
      ...createTestNode('frame', { strokes: { strokes: inherited } }),
      id: 'variant',
    };
    graph.addNode(variant);
    const base = createTestNode('frame', {
      instance: { componentSetId: 'set', variantId: variant.id },
    });
    const {
      fills: _fills,
      strokes: _strokes,
      effects: _effects,
      ...components
    } = base.components;
    graph.addNode({ ...base, id: 'instance', components });

    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    await act(async () => result.current.toggleStrokeWeightMode(0));

    const own = resolveTestSceneTarget(doc, nodeSceneTarget('instance')).node
      .components.strokes?.strokes;
    expect(own).toHaveLength(2);
    expect(own?.[0]?.weight.kind).toBe('per-side');
    expect(own?.[1]).toMatchObject(inherited[1]);
    expect(graph.getNode(variant.id)?.components.strokes?.strokes).toMatchObject(
      inherited,
    );
  });

  it('returns the first node strokes list for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        strokes: { strokes: [createDefaultStroke()] },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.strokes).toHaveLength(1);
  });

  it('addStroke fans out across multi-selection ids', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { strokes: { strokes: [] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { strokes: { strokes: [] } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.addStroke();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.strokes?.strokes,
    ).toHaveLength(1);
    expect(
      page.sceneGraph.getNode('b')?.components.strokes?.strokes,
    ).toHaveLength(1);
  });

  it('updateStroke fans out to all ids in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        strokes: { strokes: [createDefaultStroke()] },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        strokes: { strokes: [createDefaultStroke()] },
      }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.updateStroke(0, { weight: uniformValue(5) });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      page.sceneGraph.getNode('a')?.components.strokes?.strokes[0]?.weight,
    ).toEqual(uniformValue(5));
    expect(
      page.sceneGraph.getNode('b')?.components.strokes?.strokes[0]?.weight,
    ).toEqual(uniformValue(5));
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.strokes?.strokes[0]?.weight,
    ).toEqual(uniformValue(1));
    expect(
      page.sceneGraph.getNode('b')?.components.strokes?.strokes[0]?.weight,
    ).toEqual(uniformValue(1));
  });
});

describe('useStroke — mixed (whole-section)', () => {
  it('reports mixed=true when nodes carry different stroke lists', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { strokes: { strokes: [stroke(1, 0, 0)] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { strokes: { strokes: [stroke(0, 0, 1)] } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.mixed).toBe(true);
    expect(result.current.strokes).toHaveLength(0);
  });

  it('is NOT mixed when strokes are identical but carry different referenceIds', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const s = stroke(1, 0, 0);
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        strokes: { strokes: [{ ...s, referenceId: 'r1' }] },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        strokes: { strokes: [{ ...s, referenceId: 'r2' }] },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.mixed).toBe(false);
    expect(result.current.strokes).toHaveLength(1);
  });

  it('collapseTo replaces every list with one stroke, keeping seed geometry, in ONE undo', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    // a's first stroke seeds the collapsed geometry (width 4, inside).
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        strokes: { strokes: [stroke(1, 0, 0, 4, 'inside'), stroke(0, 0, 1)] },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { strokes: { strokes: [stroke(0, 1, 0)] } }),
      id: 'b',
    });

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.mixed).toBe(true);

    await act(async () => {
      result.current.collapseTo(
        { type: 'solid', color: { r: 1, g: 1, b: 0, a: 1 } },
        0.5,
      );
    });

    const sa = page.sceneGraph.getNode('a')?.components.strokes?.strokes;
    const sb = page.sceneGraph.getNode('b')?.components.strokes?.strokes;
    expect(sa).toHaveLength(1);
    expect(sb).toHaveLength(1);
    expect(sa?.[0]?.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 1, b: 0, a: 1 },
    });
    expect(sa?.[0]?.opacity).toBe(0.5);
    // Seed geometry (width 4 / inside) preserved on BOTH — a color pick never
    // resets the stroke's weight or alignment.
    expect(sa?.[0]?.weight).toEqual(uniformValue(4));
    expect(sa?.[0]?.position).toBe('inside');
    expect(sb?.[0]?.weight).toEqual(uniformValue(4));
    expect(sb?.[0]?.position).toBe('inside');
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.strokes?.strokes,
    ).toHaveLength(2);
    expect(
      page.sceneGraph.getNode('b')?.components.strokes?.strokes,
    ).toHaveLength(1);
  });

  it('clearAll removes every stroke from every selected node', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        strokes: { strokes: [stroke(1, 0, 0), stroke(0, 0, 1)] },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { strokes: { strokes: [stroke(0, 1, 0)] } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useStroke(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.clearAll();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.strokes?.strokes ?? [],
    ).toHaveLength(0);
    expect(
      page.sceneGraph.getNode('b')?.components.strokes?.strokes ?? [],
    ).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Scrub — a stroke width (or color) DRAG previews on the LocalScene overlay and
// batches on release. See `useFill.dom.test.tsx` for the shared pattern.
// ---------------------------------------------------------------------------

async function setupGesture(): Promise<{
  doc: WorkspaceDoc;
  localScene: LocalScene;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0];
  page.sceneGraph.addNode({
    ...createTestNode('rect', { strokes: { strokes: [stroke(0, 0, 0, 1)] } }),
    id: 'a',
  });
  page.sceneGraph.addNode({
    ...createTestNode('rect', { strokes: { strokes: [stroke(0, 0, 0, 1)] } }),
    id: 'b',
  });
  attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  const localScene = new LocalScene(page.sceneGraph);
  liveSceneReleases.push(registerLiveTestScene(doc, localScene).release);
  doc.undo.stopCapturing();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, localScene, wrapper };
}

const widthOf = (doc: WorkspaceDoc, id: string) => {
  const s = doc.getPages()[0].sceneGraph.getNode(id)?.components.strokes
    ?.strokes[0];
  return s ? strokeScalarWidth(s.weight) : undefined;
};

const useStrokeHarness = (ids: readonly string[]) => ({
  stroke: useStroke(useResolvedNodeTargets(ids)),
  gesture: useLiveEditSession(),
});

describe('useStroke — scrub (gesture preview batches on release)', () => {
  it('previews on LocalScene, keeps the committed graph pristine, and lands ONE undo entry', async () => {
    const { doc, localScene, wrapper } = await setupGesture();
    const graph = doc.getPages()[0].sceneGraph;
    const baseline = doc.undo.undoStackLength;
    const version = graph.getVersion();
    const { result } = renderHook(() => useStrokeHarness(['a', 'b']), {
      wrapper,
    });

    act(() => {
      result.current.gesture.begin();
      for (const w of [2, 4, 6, 8])
        result.current.stroke.updateStroke(0, { weight: uniformValue(w) });
    });

    expect(widthOf(doc, 'a')).toBe(1);
    expect(widthOf(doc, 'b')).toBe(1);
    expect(graph.getVersion()).toBe(version);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(
      localScene.getEffectiveNode('a')!.components.strokes!.strokes[0]!.weight,
    ).toEqual(uniformValue(8));
    expect(
      localScene.getEffectiveNode('b')!.components.strokes!.strokes[0]!.weight,
    ).toEqual(uniformValue(8));

    await act(async () => {
      await result.current.gesture.commit();
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(widthOf(doc, 'a')).toBe(8);
    expect(widthOf(doc, 'b')).toBe(8);
    expect(localScene.isOverridden('a')).toBe(false);

    act(() => doc.undo.undo());
    expect(widthOf(doc, 'a')).toBe(1);
    expect(widthOf(doc, 'b')).toBe(1);
  });

  it('a discrete addStroke (no active gesture) is its OWN one undo entry', async () => {
    const { doc, wrapper } = await setupGesture();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useStrokeHarness(['a', 'b']), {
      wrapper,
    });

    await act(async () => {
      result.current.stroke.addStroke();
    });

    expect(
      doc.getPages()[0].sceneGraph.getNode('a')?.components.strokes?.strokes,
    ).toHaveLength(2);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('cancel reverts the preview and commits nothing', async () => {
    const { doc, localScene, wrapper } = await setupGesture();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useStrokeHarness(['a']), { wrapper });

    act(() => {
      result.current.gesture.begin();
      result.current.stroke.updateStroke(0, { weight: uniformValue(12) });
    });
    expect(localScene.isOverridden('a')).toBe(true);

    act(() => {
      result.current.gesture.cancel();
    });

    expect(widthOf(doc, 'a')).toBe(1);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(localScene.isOverridden('a')).toBe(false);
  });
});
