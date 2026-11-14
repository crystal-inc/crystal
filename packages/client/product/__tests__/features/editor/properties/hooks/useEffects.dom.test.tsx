import type { BuiltinEffect } from '@repo/paint';
import {
  registerLiveTestScene,
  useResolvedNodeTargets,
} from '@test/_sceneTargetTestUtils';
import { afterEach, describe, expect, it } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React, { type ReactNode } from 'react';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import { LocalScene, componentLayerId } from '@repo/engine/scene';
import { useResolvedSceneTargets } from '@/features/editor/core/hooks';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useEffects } from '@/features/editor/ui/properties/hooks/useEffects';
import { useLiveEditSession } from '@/features/editor/core/workspace/useLiveEditSession';
import { BLACK, type Effect } from '@repo/paint';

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

const shadow: Effect = {
  type: 'dropShadow',
  visible: true,
  color: { ...BLACK },
  offset: { x: 0, y: 4 },
  radius: 4,
  spread: 0,
};

describe('useEffects', () => {
  it('reads inherited effects reactively from an instance active variant', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const updated: Effect = { type: 'blur', visible: true, radius: 12 };
    const variant = {
      ...createTestNode('frame', { effects: { effects: [shadow] } }),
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
      () => useEffects(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    expect(result.current.effects).toMatchObject([shadow]);

    act(() => graph.replaceCollectionItems(variant.id, 'effects', [updated]));
    expect(result.current.effects).toMatchObject([updated]);
  });

  it('reads and edits the active swapped source of a nested instance', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0]!.sceneGraph;
    const layer = componentLayerId('nested');
    for (const [name, radius] of [
      ['outer', 1],
      ['original', 2],
      ['replacement', 12],
    ] as const) {
      graph.addNode({
        ...createTestNode('frame', {
          componentSet: { defaultVariantId: `${name}-v`, variantAxes: [] },
          ...(name === 'outer'
            ? {
                componentPropertyDefs: {
                  definitions: [
                    {
                      id: 'swap',
                      name: 'Nested',
                      type: 'instanceSwap',
                      defaultValue: 'replacement',
                    },
                  ],
                },
              }
            : {}),
        }),
        id: name,
      });
      graph.addNode(
        {
          ...createTestNode('frame', {
            componentVariant: { coordinates: {} },
            effects: {
              effects: [
                {
                  referenceId: `${name}-effect`,
                  type: 'blur',
                  radius,
                  visible: true,
                },
              ],
            },
          }),
          id: `${name}-v`,
        },
        name,
      );
    }
    const nested = {
      ...createTestNode('frame', {
        componentLayer: { id: layer },
        instance: { componentSetId: 'original', variantId: 'original-v' },
        componentPropertyRefs: { mainComponent: 'swap' },
      }),
      id: 'nested',
    };
    delete nested.components.effects;
    graph.addNode(nested, 'outer-v');
    graph.addNode({
      ...createTestNode('frame', {
        instance: { componentSetId: 'outer', variantId: 'outer-v' },
      }),
      id: 'outer-instance',
    });
    doc.undo.stopCapturing();
    const selected = [
      {
        kind: 'instance-layer' as const,
        instanceId: 'outer-instance',
        layerPath: [layer],
      },
    ];
    const { result } = renderHook(
      () => useEffects(useResolvedSceneTargets(selected).targets),
      { wrapper },
    );
    expect(result.current.effects).toMatchObject([
      { referenceId: 'replacement-effect', radius: 12 },
    ]);
    await act(async () => {
      result.current.updateEffect(0, { radius: 14 });
    });
    expect(result.current.effects).toMatchObject([
      { referenceId: 'replacement-effect', radius: 14 },
    ]);
    expect(
      (graph.getNode('replacement-v')!.components.effects!.effects[0]! as BuiltinEffect).radius,
    ).toBe(12);
    await act(async () => doc.undo.undoAsync());
    expect(result.current.effects).toMatchObject([{ radius: 12 }]);
  });

  it('does not create an override when an inherited effect patch changes no visible value', async () => {
    const { doc, wrapper } = await setup();
    const graph = doc.getPages()[0].sceneGraph;
    const variant = {
      ...createTestNode('frame', { effects: { effects: [shadow] } }),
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
    const undoEntries = doc.undo.undoStackLength;

    const { result } = renderHook(
      () => useEffects(useResolvedNodeTargets(['instance'])),
      { wrapper },
    );
    await act(async () => {
      result.current.updateEffect(0, { radius: shadow.radius });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(graph.getNode('instance')?.components.effects).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(undoEntries);
  });

  it('returns the first node effects for 1-id selection', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { effects: { effects: [shadow] } }),
      id: 'a',
    });

    const { result } = renderHook(
      () => useEffects(useResolvedNodeTargets(['a'])),
      { wrapper },
    );
    expect(result.current.effects).toHaveLength(1);
  });

  it('addEffect fans out across multi-selection ids', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { effects: { effects: [] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { effects: { effects: [] } }),
      id: 'b',
    });

    const { result } = renderHook(
      () => useEffects(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.addEffect('dropShadow');
    });
    expect(
      page.sceneGraph.getNode('a')?.components.effects?.effects,
    ).toHaveLength(1);
    expect(
      page.sceneGraph.getNode('b')?.components.effects?.effects,
    ).toHaveLength(1);
  });

  it('updateEffect fans out in one undo entry', async () => {
    const { doc, wrapper } = await setup();
    const page = doc.getPages()[0];
    page.sceneGraph.addNode({
      ...createTestNode('rect', { effects: { effects: [shadow] } }),
      id: 'a',
    });
    page.sceneGraph.addNode({
      ...createTestNode('rect', { effects: { effects: [shadow] } }),
      id: 'b',
    });

    // Fresh discrete action after the seed (the >500ms gap a real user leaves);
    // the fan-out is now a synchronous, undo-tracked `graph.batchUpdate`.
    doc.undo.stopCapturing();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(
      () => useEffects(useResolvedNodeTargets(['a', 'b'])),
      { wrapper },
    );
    await act(async () => {
      result.current.updateEffect(0, { radius: 12 });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      (page.sceneGraph.getNode('a')?.components.effects?.effects[0] as BuiltinEffect | undefined)?.radius,
    ).toBe(12);
    expect(
      (page.sceneGraph.getNode('b')?.components.effects?.effects[0] as BuiltinEffect | undefined)?.radius,
    ).toBe(12);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);

    await act(async () => {
      doc.undo.undo();
    });
    expect(
      (page.sceneGraph.getNode('a')?.components.effects?.effects[0] as BuiltinEffect | undefined)?.radius,
    ).toBe(4);
    expect(
      (page.sceneGraph.getNode('b')?.components.effects?.effects[0] as BuiltinEffect | undefined)?.radius,
    ).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// Scrub — an effect radius / spread / offset (or shadow color) DRAG previews on
// the LocalScene overlay and batches on release. See `useFill.dom.test.tsx`.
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
    ...createTestNode('rect', { effects: { effects: [shadow] } }),
    id: 'a',
  });
  page.sceneGraph.addNode({
    ...createTestNode('rect', { effects: { effects: [shadow] } }),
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

const radiusOf = (doc: WorkspaceDoc, id: string) =>
  (
    doc.getPages()[0].sceneGraph.getNode(id)?.components.effects?.effects[0] as
      | BuiltinEffect
      | undefined
  )?.radius;

const useEffectsHarness = (ids: readonly string[]) => ({
  effects: useEffects(useResolvedNodeTargets(ids)),
  gesture: useLiveEditSession(),
});

describe('useEffects — scrub (gesture preview batches on release)', () => {
  it('previews on LocalScene, keeps the committed graph pristine, and lands ONE undo entry', async () => {
    const { doc, localScene, wrapper } = await setupGesture();
    const graph = doc.getPages()[0].sceneGraph;
    const baseline = doc.undo.undoStackLength;
    const version = graph.getVersion();
    const { result } = renderHook(() => useEffectsHarness(['a', 'b']), {
      wrapper,
    });

    act(() => {
      result.current.gesture.begin();
      for (const r of [6, 9, 12, 16])
        result.current.effects.updateEffect(0, { radius: r });
    });

    expect(radiusOf(doc, 'a')).toBe(4);
    expect(radiusOf(doc, 'b')).toBe(4);
    expect(graph.getVersion()).toBe(version);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(
      (localScene.getEffectiveNode('a')!.components.effects!.effects[0]! as BuiltinEffect).radius,
    ).toBe(16);
    expect(
      (localScene.getEffectiveNode('b')!.components.effects!.effects[0]! as BuiltinEffect).radius,
    ).toBe(16);

    await act(async () => {
      await result.current.gesture.commit();
    });

    expect(doc.undo.undoStackLength).toBe(baseline + 1);
    expect(radiusOf(doc, 'a')).toBe(16);
    expect(radiusOf(doc, 'b')).toBe(16);
    expect(localScene.isOverridden('a')).toBe(false);

    act(() => doc.undo.undo());
    expect(radiusOf(doc, 'a')).toBe(4);
    expect(radiusOf(doc, 'b')).toBe(4);
  });

  it('a discrete addEffect (no active gesture) is its OWN one undo entry', async () => {
    const { doc, wrapper } = await setupGesture();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useEffectsHarness(['a', 'b']), {
      wrapper,
    });

    await act(async () => {
      result.current.effects.addEffect('blur');
    });

    expect(
      doc.getPages()[0].sceneGraph.getNode('a')?.components.effects?.effects,
    ).toHaveLength(2);
    expect(doc.undo.undoStackLength).toBe(baseline + 1);
  });

  it('cancel reverts the preview and commits nothing', async () => {
    const { doc, localScene, wrapper } = await setupGesture();
    const baseline = doc.undo.undoStackLength;
    const { result } = renderHook(() => useEffectsHarness(['a']), { wrapper });

    act(() => {
      result.current.gesture.begin();
      result.current.effects.updateEffect(0, { radius: 20 });
    });
    expect(localScene.isOverridden('a')).toBe(true);

    act(() => {
      result.current.gesture.cancel();
    });

    expect(radiusOf(doc, 'a')).toBe(4);
    expect(doc.undo.undoStackLength).toBe(baseline);
    expect(localScene.isOverridden('a')).toBe(false);
  });
});
