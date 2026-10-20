import {
  registerLiveTestScene,
  resolveTestSceneTarget,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, nodeSceneTarget } from '@repo/engine/scene';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useFill } from '@/features/editor/ui/properties/hooks/useFill';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { createTestNode } from '@repo/engine/testing';
import { createDefaultFill, equalFill, type Fill } from '@repo/paint';

const solid = (r: number, g: number, b: number): Fill => ({
  paint: { type: 'solid', color: { r, g, b, a: 1 } },
  opacity: 1,
  visible: true,
});
const RED = solid(1, 0, 0);
const BLUE = solid(0, 0, 1);
const GREEN = solid(0, 1, 0);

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

describe('useFill', () => {
  it('reads and materializes inherited fills from a component source on another page', async () => {
    const { doc, wrapper } = await setup();
    const consumer = doc.getPages()[0]!;
    const sourceId = doc.addPage('Components');
    const source = doc.getPage(sourceId)!;
    const set = createTestNode('frame', {
      componentSet: { defaultVariantId: 'remote-variant', variantAxes: [] },
    });
    set.id = 'remote-set';
    const variant = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      fills: { fills: [RED, BLUE] },
    });
    variant.id = 'remote-variant';
    const base = createTestNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    const {
      fills: _fills,
      strokes: _strokes,
      effects: _effects,
      ...components
    } = base.components;
    const instance = { ...base, id: 'instance', components };
    await doc.atomic('Create cross-page instance', () => {
      source.sceneGraph.addNode(set);
      source.sceneGraph.addNode(variant, set.id);
      consumer.sceneGraph.addNode(instance);
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets([instance.id])),
      { wrapper },
    );

    expect(result.current.fills).toMatchObject([RED, BLUE]);
    act(() =>
      source.sceneGraph.replaceCollectionItems(variant.id, 'fills', [
        RED,
        GREEN,
      ]),
    );
    expect(result.current.fills).toMatchObject([RED, GREEN]);
    await act(async () => result.current.updateFill(0, { opacity: 0.25 }));
    const override = resolveTestSceneTarget(doc, nodeSceneTarget(instance.id))
      .node.components.fills?.fills;
    expect(override).toHaveLength(2);
    expect(override?.[0]).toMatchObject({ opacity: 0.25 });
    expect(override?.[1]).toMatchObject(GREEN);
  });

  it('reads inherited fills reactively from an instance active variant', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const variant = {
      ...createTestNode('frame', { fills: { fills: [RED] } }),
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
      () => useFill(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    expect(result.current.fills).toMatchObject([RED]);

    act(() => graph.replaceCollectionItems(variant.id, 'fills', [GREEN]));
    expect(result.current.fills).toMatchObject([GREEN]);
  });

  it('does not create an override or history when an inherited fill is set to its effective value', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const variant = {
      ...createTestNode('frame', { fills: { fills: [RED, BLUE] } }),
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
    doc.undo.stopCapturing();
    const version = graph.getVersion();
    const undoEntries = doc.undo.undoStackLength;

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    await act(async () => {
      result.current.updateFill(0, { paint: RED.paint });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(graph.getNode('instance')?.components.fills).toBeUndefined();
    expect(graph.getVersion()).toBe(version);
    expect(doc.undo.undoStackLength).toBe(undoEntries);
  });

  it('captures the complete inherited collection when adding an instance fill', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const variant = {
      ...createTestNode('frame', { fills: { fills: [RED, BLUE] } }),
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
      () => useFill(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    await act(async () => result.current.addFill());

    const overridden = resolveTestSceneTarget(doc, nodeSceneTarget('instance'))
      .node.components.fills?.fills;
    expect(overridden?.slice(0, 2)).toMatchObject([RED, BLUE]);
    expect(overridden).toHaveLength(3);
  });

  it('undo and redo restore override presence as well as its fill value', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const variant = {
      ...createTestNode('frame', { fills: { fills: [GREEN] } }),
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
    doc.undo.clear();

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    await act(async () => result.current.updateFill(0, { paint: BLUE.paint }));
    const overridden = resolveTestSceneTarget(doc, nodeSceneTarget('instance'))
      .node.components.fills?.fills;
    expect(overridden).toHaveLength(1);
    expect(equalFill(overridden![0]!, BLUE)).toBe(true);
    expect(overridden![0]!.referenceId).toEqual(expect.any(String));

    await act(async () => doc.undo.undoAsync());
    expect(
      resolveTestSceneTarget(doc, nodeSceneTarget('instance')).node.components
        .fills,
    ).toBeUndefined();
    expect(result.current.fills).toMatchObject([GREEN]);

    await act(async () => doc.undo.redoAsync());
    const restored = resolveTestSceneTarget(doc, nodeSceneTarget('instance'))
      .node.components.fills?.fills;
    expect(restored).toHaveLength(1);
    expect(equalFill(restored![0]!, BLUE)).toBe(true);
    expect(restored![0]!.referenceId).toBe(overridden![0]!.referenceId);

    await act(async () =>
      doc.atomic('change main fill', () => {
        graph.replaceCollectionItems(variant.id, 'fills', [RED]);
      }),
    );
    expect(result.current.fills).toHaveLength(1);
    expect(equalFill(result.current.fills[0]!, BLUE)).toBe(true);
  });

  it('returns the first node fills list for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [createDefaultFill()] } }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.fills).toHaveLength(1);
  });

  it('addFill fans out across multi-selection ids', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [] } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.addFill();
    });
    expect(page.sceneGraph.getNode('a')?.components.fills?.fills).toHaveLength(
      1,
    );
    expect(page.sceneGraph.getNode('b')?.components.fills?.fills).toHaveLength(
      1,
    );
  });

  it('adds the default element gray to an empty node', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [] } }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    await act(async () => result.current.addFill());

    expect(
      page.sceneGraph.getNode('a')?.components.fills?.fills[0]?.paint,
    ).toEqual({
      type: 'solid',
      color: {
        r: 196 / 255,
        g: 196 / 255,
        b: 196 / 255,
        a: 1,
      },
    });
  });

  it('updateFill fans out to all ids in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [createDefaultFill()] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [createDefaultFill()] } }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.updateFill(0, { opacity: 0.25 });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      page.sceneGraph.getNode('a')?.components.fills?.fills[0]?.opacity,
    ).toBe(0.25);
    expect(
      page.sceneGraph.getNode('b')?.components.fills?.fills[0]?.opacity,
    ).toBe(0.25);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.fills?.fills[0]?.opacity,
    ).toBe(1);
    expect(
      page.sceneGraph.getNode('b')?.components.fills?.fills[0]?.opacity,
    ).toBe(1);
  });
});

describe('useFill — mixed (whole-section)', () => {
  it('reports mixed=true and empty fills when nodes carry different fill lists', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [RED] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [BLUE] } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.mixed).toBe(true);
    expect(result.current.fills).toHaveLength(0);
  });

  it('is NOT mixed when fills are visually identical but carry different referenceIds', async () => {
    // referenceId is a lazy per-node handle, excluded from equalFill — two nodes
    // with the same visible fill must read as uniform, never Mixed (otherwise any
    // multi-selection touched by a bind / modifier would falsely read Mixed).
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        fills: { fills: [{ ...RED, referenceId: 'r1' }] },
      }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', {
        fills: { fills: [{ ...RED, referenceId: 'r2' }] },
      }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.mixed).toBe(false);
    expect(result.current.fills).toHaveLength(1);
  });

  it('a single selection is never mixed', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [RED, BLUE] } }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.mixed).toBe(false);
    expect(result.current.fills).toHaveLength(2);
  });

  it("collapseTo replaces every node's whole fill list with one paint in ONE undo", async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    // Uneven, genuinely-mixed selection: a has TWO fills, b has one different.
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [RED, BLUE] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [GREEN] } }),
      id: 'b',
    });

    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    expect(result.current.mixed).toBe(true);

    await act(async () => {
      result.current.collapseTo(
        { type: 'solid', color: { r: 1, g: 1, b: 0, a: 1 } },
        0.5,
      );
    });

    const fa = page.sceneGraph.getNode('a')?.components.fills?.fills;
    const fb = page.sceneGraph.getNode('b')?.components.fills?.fills;
    expect(fa).toHaveLength(1);
    expect(fb).toHaveLength(1);
    expect(fa?.[0]?.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 1, b: 0, a: 1 },
    });
    expect(fa?.[0]?.opacity).toBe(0.5);
    expect(fb?.[0]?.opacity).toBe(0.5);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    // One undo restores the original uneven lists — the collapse was one action.
    await act(async () => {
      doc.undo.undo();
    });
    expect(page.sceneGraph.getNode('a')?.components.fills?.fills).toHaveLength(
      2,
    );
    expect(page.sceneGraph.getNode('b')?.components.fills?.fills).toHaveLength(
      1,
    );
  });

  it('clearAll removes every fill from every selected node', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [RED, BLUE] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { fills: { fills: [GREEN] } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useFill(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.clearAll();
    });
    expect(
      page.sceneGraph.getNode('a')?.components.fills?.fills ?? [],
    ).toHaveLength(0);
    expect(
      page.sceneGraph.getNode('b')?.components.fills?.fills ?? [],
    ).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Scrub — the fill color / opacity DRAG previews on the LocalScene overlay and
// batches on release. A scrub is `begin → updateFill×N → commit`; every frame
// previews (committed graph pristine), the whole drag lands as ONE undo entry.
// Wires the module singletons (currentDoc + currentLocalScene) the gesture path
// resolves at call time — mirrors `useEditSelection.dom.test.tsx`.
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
    ...createTestNode('rect', { fills: { fills: [RED] } }),
    id: 'a',
  });
  page.sceneGraph.addNode({
    ...createTestNode('rect', { fills: { fills: [RED] } }),
    id: 'b',
  });
  attachSceneGraph(page.sceneGraph);
  setCurrentDoc(doc);
  const localScene = new LocalScene(page.sceneGraph);
  liveSceneReleases.push(registerLiveTestScene(doc, localScene).release);
  // Close the seed's capture window so each edit is a fresh discrete action.
  doc.undo.stopCapturing();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return { doc, localScene, wrapper };
}

const opacityOf = (doc: WorkspaceDoc, id: string) =>
  doc.getPages()[0].sceneGraph.getNode(id)?.components.fills?.fills[0]?.opacity;

/** renderHook value: both the fill setters and the gesture lifecycle. */
const useFillHarness = (ids: readonly string[]) => ({
  fill: useFill(useResolvedNodeTargets(ids)),
  gesture: useLiveEditSession(),
});

describe('useFill — scrub (gesture preview batches on release)', () => {
  it('previews on LocalScene, keeps the committed graph pristine, and lands ONE undo entry', async () => {
    const { doc, localScene, wrapper } = await setupGesture();
    const graph = doc.getPages()[0].sceneGraph;
    const baseline = doc.undo.undoStackLength;
    const version = graph.getVersion();
    const { result } = renderHook(() => useFillHarness(['a', 'b']), {
      wrapper,
    });

    act(() => {
      result.current.gesture.begin();
      for (const o of [0.9, 0.8, 0.7, 0.6])
        result.current.fill.updateFill(0, { opacity: o });
    });

    // Committed graph pristine — no value change, no version bump, no undo entry.
    expect(opacityOf(doc, 'a')).toBe(1);
    expect(opacityOf(doc, 'b')).toBe(1);
    expect(graph.getVersion()).toBe(version);
    expect(doc.undo.undoStackLength).toBe(baseline);
    // Preview lands on the overlay — the render-side view shows the drag.
    expect(
      localScene.getEffectiveNode('a')!.components.fills!.fills[0]!.opacity,
    ).toBe(0.6);
    expect(
      localScene.getEffectiveNode('b')!.components.fills!.fills[0]!.opacity,
    ).toBe(0.6);

    await act(async () => {
      await result.current.gesture.commit();
    });

    // ONE entry carries the net final value on every id; the overlay is released.
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(opacityOf(doc, 'a')).toBe(0.6);
    expect(opacityOf(doc, 'b')).toBe(0.6);
    expect(localScene.isOverridden('a')).toBe(false);

    act(() => doc.undo.undo());
    expect(opacityOf(doc, 'a')).toBe(1);
    expect(opacityOf(doc, 'b')).toBe(1);
  });

  it('a discrete addFill (no active gesture) is its OWN one undo entry', async () => {
    const { doc, wrapper } = await setupGesture();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useFillHarness(['a', 'b']), {
      wrapper,
    });

    await act(async () => {
      result.current.fill.addFill();
    });

    expect(
      doc.getPages()[0].sceneGraph.getNode('a')?.components.fills?.fills,
    ).toHaveLength(2);
    expect(
      doc.getPages()[0].sceneGraph.getNode('b')?.components.fills?.fills,
    ).toHaveLength(2);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('cancel reverts the preview and commits nothing', async () => {
    const { doc, localScene, wrapper } = await setupGesture();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useFillHarness(['a']), { wrapper });

    act(() => {
      result.current.gesture.begin();
      result.current.fill.updateFill(0, { opacity: 0.3 });
    });
    expect(localScene.isOverridden('a')).toBe(true);

    act(() => {
      result.current.gesture.cancel();
    });

    expect(opacityOf(doc, 'a')).toBe(1);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(localScene.isOverridden('a')).toBe(false);
  });
});
