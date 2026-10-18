import { useAuthoredPosition } from '@/features/editor/core/hooks/useAuthoredPosition';
import { useSceneGraph } from '@/features/editor/core/hooks/useSelectedScene';
import { useResolvedNodeTargets } from '@test/_sceneTargetTestUtils';
import { describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import {
  canonicalLinearSegment,
  getNodeWorldCorners,
  getNodePointBoundsInParent,
  getNodePositionBoundsInWorld,
  mapAffinePoint,
  nodeWorldAffine,
  transformAffine,
} from '@repo/engine/geometry';
import { publishedSelectionFlipPatches } from '@repo/renderer';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, type SceneGraphLike } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { useTransform } from '@/features/editor/ui/properties/hooks/useTransform';
import { getNodePanelPosition } from '@/features/editor/ui/properties/utils/nodePanelPosition';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { MIXED } from '@/features/editor/core/utils/mixed';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';

async function setup(): Promise<{
  doc: WorkspaceDoc;
  localScene: LocalScene;
  wrapper: ({ children }: { children: ReactNode }) => React.JSX.Element;
}> {
  const doc = await WorkspaceTesting.open({
    workspaceId: `t-${crypto.randomUUID()}`,
  });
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

function worldCenterAndHandedness(
  graph: SceneGraphLike,
  id: string,
): { center: { x: number; y: number }; handedness: number } {
  const node = graph.getNode(id);
  if (!node) throw new Error(`Expected node '${id}'`);
  const affine = nodeWorldAffine(graph, id);
  return {
    center: mapAffinePoint(affine, {
      x: node.components.transform.width / 2,
      y: node.components.transform.height / 2,
    }),
    handedness: Math.sign(affine.a * affine.d - affine.b * affine.c),
  };
}

function useTransformWithPosition(ids: readonly string[]) {
  const targets = useResolvedNodeTargets(ids);
  const transform = useTransform(targets);
  const position = useAuthoredPosition(useSceneGraph(), targets);
  return { ...transform, ...position };
}

describe('useTransform', () => {
  it('returns the single transform for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 10, y: 20, width: 30, height: 40, rotation: 0 },
      }),
      id: 'a',
    });

    const { result } = renderHook(() => useTransformWithPosition(['a']), {
      wrapper,
    });
    expect(result.current.x).toBe(10);
    expect(result.current.y).toBe(20);
    expect(result.current.width).toBe(30);
    expect(result.current.height).toBe(40);
    expect(result.current.exists).toBe(true);
  });

  it('reads line position from the more-left and higher canonical endpoints', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const geometry = canonicalLinearSegment(
      { x: 50.25, y: 40.75 },
      { x: 20.5, y: 10.25 },
    );
    const line = {
      ...createNode('line', {
        transform: geometry.transform,
        points: { points: geometry.points },
      }),
      id: 'a',
    };
    page.sceneGraph.addNode(line);

    const { result } = renderHook(() => useTransformWithPosition(['a']), {
      wrapper,
    });

    expect(result.current.x).toBeCloseTo(20.5, 12);
    expect(result.current.y).toBeCloseTo(10.25, 12);
    if (
      typeof result.current.x !== 'number' ||
      typeof result.current.y !== 'number'
    ) {
      throw new Error('A single line must expose numeric endpoint coordinates');
    }
    expect(Math.round(Number(result.current.x.toFixed(10)))).toBe(21);
    expect(Math.round(Number(result.current.y.toFixed(10)))).toBe(10);
    expect(result.current.width).toBeCloseTo(geometry.transform.width, 12);
    expect(result.current.height).toBe(1);
    expect(result.current.rotation).toBeCloseTo(
      geometry.transform.rotation,
      12,
    );
  });

  it('line setX/setY translates endpoint bounds exactly without changing geometry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const geometry = canonicalLinearSegment(
      { x: 10.25, y: 20.75 },
      { x: 40.25, y: 50.75 },
    );
    const line = {
      ...createNode('line', {
        transform: geometry.transform,
        points: { points: geometry.points },
      }),
      id: 'a',
    };
    page.sceneGraph.addNode(line);

    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    await act(async () => {
      result.current.setX(100);
    });
    await act(async () => {
      result.current.setY(200);
    });

    const updated = page.sceneGraph.getNode('a')!;
    const endpointBounds = getNodePointBoundsInParent(
      updated,
      updated.components.points!.points,
    );
    expect(endpointBounds.x).toBeCloseTo(100, 12);
    expect(endpointBounds.y).toBeCloseTo(200, 12);
    expect(updated.components.transform.width).toBeCloseTo(
      geometry.transform.width,
      12,
    );
    expect(updated.components.transform.height).toBe(1);
    expect(updated.components.transform.rotation).toBeCloseTo(
      geometry.transform.rotation,
      12,
    );
    expect(updated.components.points).toEqual({ points: geometry.points });
  });

  it('a line X scrub preserves its exact endpoint translation on commit', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const geometry = canonicalLinearSegment(
      { x: 10.25, y: 20.75 },
      { x: 40.25, y: 50.75 },
    );
    const line = {
      ...createNode('line', {
        transform: geometry.transform,
        points: { points: geometry.points },
      }),
      id: 'a',
    };
    page.sceneGraph.addNode(line);

    const { result } = renderHook(
      () => ({
        t: useTransform(useResolvedNodeTargets(['a'])),
        g: useLiveEditSession(),
      }),
      { wrapper },
    );
    act(() => {
      result.current.g.begin();
      result.current.t.setX(100);
    });
    expect(
      getNodePointBoundsInParent(
        page.sceneGraph.getNode('a')!,
        page.sceneGraph.getNode('a')!.components.points!.points,
      ).x,
    ).toBeCloseTo(10.25, 12);

    await act(async () => {
      await result.current.g.commit('X');
    });

    const updated = page.sceneGraph.getNode('a')!;
    expect(
      getNodePointBoundsInParent(updated, updated.components.points!.points).x,
    ).toBeCloseTo(100, 12);
    expect(updated.components.transform.width).toBeCloseTo(
      geometry.transform.width,
      12,
    );
    expect(updated.components.transform.rotation).toBeCloseTo(
      geometry.transform.rotation,
      12,
    );
  });

  it('returns MIXED when values differ across the selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 100, y: 100, width: 10, height: 10, rotation: 0 },
      }),
      id: 'b',
    });

    const { result } = renderHook(() => useTransformWithPosition(['a', 'b']), {
      wrapper,
    });
    expect(result.current.x).toBe(MIXED);
    expect(result.current.y).toBe(MIXED);
    expect(result.current.width).toBe(10);
  });

  it('single-id setX (typed edit) commits ONE isolated atomic undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    doc.undo.stopCapturing();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    // Outside a scrub, a setter is a discrete `doc.atomic` — async (drained by
    // `await act`), one undo entry.
    await act(async () => {
      result.current.setX(50);
    });
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(50);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('multi-id setX (typed edit) gives EVERY element the typed X in ONE entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    // The two X values MUST differ: at a shared X, an absolute per-element write
    // and a translation of the selection box land on the same answer, because
    // the box's left edge IS that shared value.
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 10, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 30, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'b',
    });
    doc.undo.stopCapturing();

    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.setX(100);
    });

    // Both land ON 100 and therefore overlap. Translating the box by the same
    // delta would have left them 20 apart, at 100 and 120.
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(100);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(100);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(10);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(30);
  });

  it('multi line+arrow X/Y uses endpoint bounds across different parents', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const firstParent = {
      ...createNode('frame', {
        transform: { x: 100, y: 40, width: 300, height: 200, rotation: 0 },
      }),
      id: 'parent-a',
    };
    const secondParent = {
      ...createNode('frame', {
        transform: { x: -50, y: 250, width: 300, height: 200, rotation: 0 },
      }),
      id: 'parent-b',
    };
    page.sceneGraph.addNode(firstParent);
    page.sceneGraph.addNode(secondParent);

    const lineGeometry = canonicalLinearSegment(
      { x: 10.25, y: 20.75 },
      { x: 60.5, y: 70.25 },
    );
    const arrowGeometry = canonicalLinearSegment(
      { x: 30.5, y: 100.75 },
      { x: 30.5, y: 10.25 },
    );
    const line = {
      ...createNode('line', {
        transform: lineGeometry.transform,
        points: { points: lineGeometry.points },
      }),
      id: 'line',
    };
    const arrow = {
      ...createNode('arrow', {
        transform: arrowGeometry.transform,
        points: { points: arrowGeometry.points },
      }),
      id: 'arrow',
    };
    page.sceneGraph.addNode(line, firstParent.id);
    page.sceneGraph.addNode(arrow, secondParent.id);

    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets([line.id, arrow.id])),
      {
        wrapper,
      },
    );
    await act(async () => {
      result.current.setX(500);
    });
    await act(async () => {
      result.current.setY(-80);
    });

    // Each element's DISPLAYED position — its endpoint bounds, in its OWN
    // parent — takes the typed number. The two parents sit hundreds of units
    // apart, so a single world-space translation could not put both there.
    for (const id of [line.id, arrow.id]) {
      const panel = getNodePanelPosition(page.sceneGraph.getNode(id)!);
      expect(panel.x).toBeCloseTo(500, 12);
      expect(panel.y).toBeCloseTo(-80, 12);
    }
    // …and the consequence, stated the other way round: identical local
    // coordinates under different parents are DIFFERENT places on the canvas.
    expect(
      getNodePositionBoundsInWorld(page.sceneGraph, line.id).x,
    ).not.toBeCloseTo(
      getNodePositionBoundsInWorld(page.sceneGraph, arrow.id).x,
      6,
    );
    expect(
      page.sceneGraph.getNode(line.id)!.components.transform.width,
    ).toBeCloseTo(lineGeometry.transform.width, 12);
    expect(
      page.sceneGraph.getNode(line.id)!.components.transform.rotation,
    ).toBeCloseTo(lineGeometry.transform.rotation, 12);
    expect(
      page.sceneGraph.getNode(arrow.id)!.components.transform.width,
    ).toBeCloseTo(arrowGeometry.transform.width, 12);
    expect(
      page.sceneGraph.getNode(arrow.id)!.components.transform.rotation,
    ).toBeCloseTo(arrowGeometry.transform.rotation, 12);
  });

  it('multi line+arrow X/Y writes each element in its OWN parent space under rotated parents', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const firstParent = {
      ...createNode('frame', {
        transform: {
          x: 100,
          y: 40,
          width: 300,
          height: 200,
          rotation: 31,
        },
      }),
      id: 'rotated-parent-a',
    };
    const secondParent = {
      ...createNode('frame', {
        transform: {
          x: -50,
          y: 250,
          width: 300,
          height: 200,
          rotation: -47,
        },
      }),
      id: 'rotated-parent-b',
    };
    page.sceneGraph.addNode(firstParent);
    page.sceneGraph.addNode(secondParent);

    const lineGeometry = canonicalLinearSegment(
      { x: 10.25, y: 20.75 },
      { x: 60.5, y: 70.25 },
    );
    const arrowGeometry = canonicalLinearSegment(
      { x: 30.5, y: 100.75 },
      { x: 30.5, y: 10.25 },
    );
    const line = {
      ...createNode('line', {
        transform: lineGeometry.transform,
        points: { points: lineGeometry.points },
      }),
      id: 'rotated-line',
    };
    const arrow = {
      ...createNode('arrow', {
        transform: arrowGeometry.transform,
        points: { points: arrowGeometry.points },
      }),
      id: 'rotated-arrow',
    };
    page.sceneGraph.addNode(line, firstParent.id);
    page.sceneGraph.addNode(arrow, secondParent.id);

    const before = new Map(
      [line.id, arrow.id].map((id) => [
        id,
        getNodePositionBoundsInWorld(page.sceneGraph, id),
      ]),
    );
    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets([line.id, arrow.id])),
      {
        wrapper,
      },
    );

    const beforePanel = new Map(
      [line.id, arrow.id].map((id) => [
        id,
        getNodePanelPosition(page.sceneGraph.getNode(id)!),
      ]),
    );

    await act(async () => {
      result.current.setX(500);
    });
    // X is a LOCAL coordinate, written absolutely — so the field lands on 500 in
    // each element's own parent, and the OTHER local axis is untouched.
    for (const id of [line.id, arrow.id]) {
      const panel = getNodePanelPosition(page.sceneGraph.getNode(id)!);
      expect(panel.x).toBeCloseTo(500, 10);
      expect(panel.y).toBeCloseTo(beforePanel.get(id)!.y, 10);
    }
    // The sharp consequence, and the thing that separates this from a world-space
    // translation: a parent turned 31 degrees carries a move along ITS x-axis
    // into world Y as well, so typing an X moves these elements diagonally on
    // the canvas. Under the replaced rule the world Y was the quantity held
    // fixed — the exact opposite claim.
    for (const id of [line.id, arrow.id]) {
      expect(
        getNodePositionBoundsInWorld(page.sceneGraph, id).y,
      ).not.toBeCloseTo(before.get(id)!.y, 6);
    }

    await act(async () => {
      result.current.setY(-80);
    });
    for (const id of [line.id, arrow.id]) {
      const panel = getNodePanelPosition(page.sceneGraph.getNode(id)!);
      expect(panel.x).toBeCloseTo(500, 10);
      expect(panel.y).toBeCloseTo(-80, 10);
    }
  });

  it('multi line+rect X/Y puts BOTH on the typed coordinate, each read its own way', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const geometry = canonicalLinearSegment(
      { x: 25.25, y: 30.75 },
      { x: 95.5, y: 80.25 },
    );
    const line = {
      ...createNode('line', {
        transform: geometry.transform,
        points: { points: geometry.points },
      }),
      id: 'line',
    };
    const rect = {
      ...createNode('rect', {
        transform: {
          x: -40,
          y: 120,
          width: 30,
          height: 50,
          rotation: 0,
        },
      }),
      id: 'rect',
    };
    page.sceneGraph.addNode(line);
    page.sceneGraph.addNode(rect);

    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets([line.id, rect.id])),
      {
        wrapper,
      },
    );
    await act(async () => {
      result.current.setX(250);
    });
    await act(async () => {
      result.current.setY(400);
    });

    // Two node kinds whose panel position is read two different ways — the line
    // from its endpoint bounds, the rect from its transform origin — and BOTH
    // land on the typed pair. Asserting the selection's combined bounds instead
    // would prove nothing: the minimum of two coordinates is the typed number
    // whether both moved onto it or only the leftmost one did.
    for (const id of [line.id, rect.id]) {
      const panel = getNodePanelPosition(page.sceneGraph.getNode(id)!);
      expect(panel.x).toBeCloseTo(250, 12);
      expect(panel.y).toBeCloseTo(400, 12);
    }
    // The rect's stored origin IS its panel position; the line's is not, and the
    // gap between the two is exactly what `getNodePanelPosition` closes.
    expect(
      page.sceneGraph.getNode(rect.id)!.components.transform.x,
    ).toBeCloseTo(250, 12);
    expect(
      page.sceneGraph.getNode(line.id)!.components.transform.x,
    ).not.toBeCloseTo(250, 6);
  });

  it('a single-id X scrub previews on the overlay then collapses to ONE undo entry', async () => {
    const { doc, localScene, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const version = page.sceneGraph.getVersion();

    const { result } = renderHook(
      () => ({
        t: useTransform(useResolvedNodeTargets(['a'])),
        g: useLiveEditSession(),
      }),
      { wrapper },
    );

    act(() => {
      result.current.g.begin();
      for (const v of [20, 40, 60, 80]) result.current.t.setX(v);
    });

    // Committed graph pristine during the scrub; the semantic transform
    // previews on the shared LocalScene overlay.
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
    expect(page.sceneGraph.getVersion()).toBe(version);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(localScene.isOverridden('a')).toBe(true);
    expect(localScene.getEffectiveNode('a')?.components.transform.x).toBe(80);

    await act(async () => {
      await result.current.g.commit('X');
    });

    // ONE entry carries the net final X; undo reverts it.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(80);
    act(() => doc.undo.undo());
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
  });

  it('a multi-id W scrub lands the FINAL width on every element in ONE undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 20, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'b',
    });
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;

    const { result } = renderHook(
      () => ({
        t: useTransform(useResolvedNodeTargets(['a', 'b'])),
        g: useLiveEditSession(),
      }),
      { wrapper },
    );

    // A scrub sweeps through intermediate widths; only the last one survives.
    // The field writes PER ELEMENT, so both nodes take the final 60 and neither
    // origin moves — what this case is here for is the SESSION, not the
    // arithmetic: nothing lands mid-scrub and the whole sweep collapses into one
    // undo entry. (The per-element rule itself is pinned against the audit in
    // `properties/sections/TransformInputs.perElementFields.dom.test.tsx`,
    // driving the real field.)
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
    expect(page.sceneGraph.getNode('a')?.components.transform.width).toBe(60);
    expect(page.sceneGraph.getNode('b')?.components.transform.width).toBe(60);
    expect(page.sceneGraph.getNode('a')?.components.transform.x).toBe(0);
    expect(page.sceneGraph.getNode('b')?.components.transform.x).toBe(20);
  });

  it('toggleFlipHorizontal keeps a single selection on the per-node path', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      }),
      id: 'a',
    });
    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    await act(async () => {
      result.current.toggleFlipHorizontal();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      page.sceneGraph.getNode('a')?.components.transform.flipHorizontal,
    ).toBe(true);
  });

  it('multi panel flip reflects rotated nodes around the shared wrapper and reverses handedness', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    const transforms = {
      a: {
        x: 40,
        y: -12,
        width: 120,
        height: 70,
        rotation: 37,
        skew: 23,
      },
      b: {
        x: 410,
        y: 95,
        width: 190,
        height: 55,
        rotation: -28,
        skew: -17,
      },
    } as const;
    for (const [id, transform] of Object.entries(transforms)) {
      page.sceneGraph.addNode({
        ...createNode('rect', { transform }),
        id,
      });
    }
    doc.undo.stopCapturing();

    const ids = Object.keys(transforms);
    const historyBefore = doc.undo.undoStackLength;
    const geometryBefore = new Map(
      ids.map((id) => [id, worldCenterAndHandedness(page.sceneGraph, id)]),
    );
    const allCorners = ids.flatMap((id) => [
      ...(getNodeWorldCorners(page.sceneGraph, id) ?? []),
    ]);
    const wrapperPivotX =
      (Math.min(...allCorners.map(({ x }) => x)) +
        Math.max(...allCorners.map(({ x }) => x))) /
      2;
    const exactPatches = publishedSelectionFlipPatches({
      selectedIds: new Set(ids),
      graph: page.sceneGraph,
      presence: null,
      axis: 'horizontal',
    });
    if (!exactPatches)
      throw new Error('Expected complete renderer flip patches');
    const exactCentres = new Map(
      ids.map((id) => {
        const node = page.sceneGraph.getNode(id)!;
        const transform = {
          ...node.components.transform,
          ...exactPatches.get(id),
        };
        return [
          id,
          mapAffinePoint(transformAffine(transform), {
            x: transform.width / 2,
            y: transform.height / 2,
          }),
        ] as const;
      }),
    );
    for (const id of ids) {
      const before = geometryBefore.get(id)!;
      const exact = exactCentres.get(id)!;
      expect(exact.x).toBeCloseTo(2 * wrapperPivotX - before.center.x, 10);
      expect(exact.y).toBeCloseTo(before.center.y, 10);
    }
    const transformsBefore = new Map(
      ids.map((id) => [id, page.sceneGraph.getNode(id)!.components.transform]),
    );
    const notifiedIds = new Set<string>();
    const unsubscribe = page.sceneGraph.subscribeAll((dirtyIds) => {
      for (const id of dirtyIds) notifiedIds.add(id);
    });

    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets(ids)),
      { wrapper },
    );
    await act(async () => {
      result.current.toggleFlipHorizontal();
      await awaitWorkspaceActionsIdle(doc);
    });
    unsubscribe();

    expect([...notifiedIds].sort()).toEqual(ids);
    expect(doc.undo.undoStackLength).toBe(historyBefore + 1);
    const transformsAfter = new Map(
      ids.map((id) => [id, page.sceneGraph.getNode(id)!.components.transform]),
    );
    for (const id of ids) {
      const before = geometryBefore.get(id)!;
      const after = worldCenterAndHandedness(page.sceneGraph, id);
      // The renderer facade is exact above. SceneGraph then applies the rect
      // transform write policy (integer x/y), so persistence may move either
      // centre by less than one pixel from that exact answer.
      const exact = exactCentres.get(id)!;
      expect(Math.abs(after.center.x - exact.x)).toBeLessThan(1);
      expect(Math.abs(after.center.y - exact.y)).toBeLessThan(1);
      expect(Math.abs(after.center.x - before.center.x)).toBeGreaterThan(100);
      expect(after.handedness).toBe(-before.handedness);
    }

    await act(async () => {
      await doc.undo.undoAsync();
    });
    for (const id of ids) {
      expect(page.sceneGraph.getNode(id)!.components.transform).toEqual(
        transformsBefore.get(id),
      );
    }

    await act(async () => {
      await doc.undo.redoAsync();
    });
    for (const id of ids) {
      expect(page.sceneGraph.getNode(id)!.components.transform).toEqual(
        transformsAfter.get(id),
      );
      const before = geometryBefore.get(id)!;
      const redone = worldCenterAndHandedness(page.sceneGraph, id);
      const exact = exactCentres.get(id)!;
      expect(Math.abs(redone.center.x - exact.x)).toBeLessThan(1);
      expect(Math.abs(redone.center.y - exact.y)).toBeLessThan(1);
      expect(redone.handedness).toBe(-before.handedness);
    }
  });

  it('a flip negates the stored skew instead of wiping it', async () => {
    // The engine proves `flipTransform` negates skew; this proves the panel
    // actually HANDS it the node's skew and persists what comes back. Without
    // that one argument the helper defaults to 0 and the spread that builds the
    // patch writes it — silently shearing a skewed node flat on every flip,
    // with every engine test still green.
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0, skew: 23 },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    await act(async () => {
      result.current.toggleFlipHorizontal();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.transform.skew).toBeCloseTo(
      -23,
      10,
    );

    // Flip back on the VERTICAL axis rather than the horizontal one. The wire
    // is axis-independent — `writeFlip` takes `axis` as a pure pass-through and
    // this layer has no axis branch — so the assertion above already catches
    // the argument going missing, and this is NOT a second test of the
    // negation. What it covers is the other public entry point:
    // `toggleFlipVertical` is a separate export, and only this half fails if
    // the two toggles ever stop sharing one `writeFlip`.
    await act(async () => {
      result.current.toggleFlipVertical();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.transform.skew).toBeCloseTo(
      23,
      10,
    );
    // Two flips on different axes = a half turn, and the node is unmirrored again.
    expect(
      page.sceneGraph.getNode('a')?.components.transform.flipHorizontal ??
        false,
    ).toBe(false);
    expect(
      page.sceneGraph.getNode('a')?.components.transform.rotation,
    ).toBeCloseTo(-180, 10);
  });

  it('rotate90 advances rotation by a normalized quarter turn', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 10, height: 10, rotation: 300 },
      }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useTransform(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    await act(async () => {
      result.current.rotate90();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(page.sceneGraph.getNode('a')?.components.transform.rotation).toBe(
      30,
    );
  });
});

it('reports the effective instance size after a variant changes the hard padding minimum', async () => {
  const { doc, wrapper, localScene } = await setup();
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createNode('frame', {
      componentSet: { defaultVariantId: 'base', variantAxes: [] },
    }),
    id: 'set',
  });
  for (const [id, right] of [
    ['base', 10],
    ['alt', 20],
  ] as const) {
    graph.addNode(
      {
        ...createNode('frame', {
          componentVariant: { coordinates: {} },
          transform: { width: 100, height: 60 },
          children: {
            clipContent: false,
            flexLayout: {
              ...DEFAULT_FLEX_LAYOUT,
              sizing: { horizontal: 'fixed', vertical: 'fixed' },
              padding: { top: 0, right, bottom: 0, left: 10 },
            },
          },
        }),
        id,
      },
      'set',
    );
  }
  const instance = {
    ...createInstanceNode({
      componentSetId: 'set',
      variantId: 'base',
      transform: { x: 0, y: 0, width: 80, height: 60, rotation: 0 },
    }),
    id: 'instance',
  };
  instance.components.instanceOverrides = {
    properties: [
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        value: { kind: 'value', value: 48 },
      },
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'children',
          path: ['flexLayout', 'padding', 'left'],
        },
        value: { kind: 'value', value: 46 },
      },
    ],
  };
  graph.addNode(instance);
  const { result, unmount } = renderHook(
    () => useTransform(useResolvedNodeTargets(['instance'])),
    { wrapper },
  );
  expect(result.current.width).toBe(56);
  act(() =>
    graph.updateComponent('instance', 'instance', {
      ...graph.getNode('instance')!.components.instance!,
      variantId: 'alt',
    }),
  );
  expect(result.current.width).toBe(66);
  expect(graph.getNode('instance')!.components.transform.width).toBe(80);
  unmount();
  localScene.clearAll();
  await doc.destroy();
});
