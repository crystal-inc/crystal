import type { BuiltinEffect } from '@repo/paint';
import { type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget, resolveSceneTarget } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useApplyToken } from '@/features/tokens/shared/hooks/useApplyToken';
import { useUnbindToken } from '@/features/tokens/shared/hooks/useUnbindToken';
import { hasPropertySource } from '@/features/tokens/shared/domain/hasPropertySource';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import { addTestSet } from '../../_tokenTestUtils';

afterEach(() => {
  cleanup();
  clearAllToasts();
  useSelectionStore.getState().clearSelection();
  useActivePageStore.getState().setActivePageId(null);
});

it('Apply accepts an empty rectangle, creates its Effect once, and undoes it together', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'apply-empty-effect',
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detach = attachSceneGraph(page.sceneGraph);
  useActivePageStore.getState().setActivePageId(page.id);
  try {
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        shadow: {
          name: 'shadow',
          type: 'effect',
          value: { type: 'effect', parts: { type: 'blur', radius: '12' } },
        },
      },
    });
    const rect = createNode('rect');
    await doc.atomic('Add empty rectangle', () =>
      page.sceneGraph.addNode(rect),
    );
    useSelectionStore.getState().setSelection([nodeSceneTarget(rect.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const apply = renderHook(() => useApplyToken(), { wrapper });
    let result: Awaited<ReturnType<typeof apply.result.current>> | undefined;
    await act(async () => {
      result = await apply.result.current({ name: 'shadow', type: 'effect' });
    });
    expect(result).toEqual({
      applied: 1,
      skipped: 0,
      total: 1,
      alreadyApplied: false,
    });
    const effects = page.sceneGraph.getNode(rect.id)!.components.effects!
      .effects;
    expect(effects).toMatchObject([
      { type: 'blur', radius: 12, visible: true },
    ]);
    expect(effects).toHaveLength(1);
    await act(async () => {
      result = await apply.result.current({ name: 'shadow', type: 'effect' });
    });
    expect(result).toEqual({
      applied: 0,
      skipped: 0,
      total: 1,
      alreadyApplied: true,
    });
    await act(async () => {
      await doc.undo.undoAsync();
    });
    expect(
      page.sceneGraph.getNode(rect.id)!.components.effects!.effects,
    ).toEqual([]);
    expect(
      page.sceneGraph.getNode(rect.id)!.components.valueSources?.sources ?? {},
    ).toEqual({});
    apply.unmount();
  } finally {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  }
});

it('Apply uses inherited root Effect, Fill and Stroke rows and recognizes the applied Effect', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'apply-inherited-appearance',
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const detach = attachSceneGraph(graph);
  useActivePageStore.getState().setActivePageId(page.id);
  try {
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        shadow: {
          name: 'shadow',
          type: 'effect',
          value: { type: 'effect', parts: { type: 'blur', radius: '12' } },
        },
        red: {
          name: 'red',
          type: 'color',
          value: { type: 'color', source: '#ff0000ff' },
        },
        outline: {
          name: 'outline',
          type: 'stroke',
          value: {
            type: 'stroke',
            parts: { color: '#00ff00ff', width: '7', style: 'solid' },
          },
        },
      },
    });
    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
      effects: {
        effects: [
          { referenceId: 'first', type: 'blur', radius: 2, visible: false },
          { referenceId: 'second', type: 'blur', radius: 5, visible: true },
        ],
      },
      strokes: {
        strokes: [
          {
            referenceId: 'outline',
            paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
            weight: { kind: 'uniform', value: 1 },
            position: 'inside',
            dashPattern: [],
            dashCap: 'butt',
          },
        ],
      },
    });
    variant.id = 'variant';
    const instance = createNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    delete instance.components.fills;
    delete instance.components.strokes;
    delete instance.components.effects;
    await doc.atomic('Add component instance', () => {
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(instance);
    });
    useSelectionStore.getState().setSelection([nodeSceneTarget(instance.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const apply = renderHook(() => useApplyToken(), { wrapper });
    for (const token of [
      { name: 'shadow', type: 'effect' },
      { name: 'red', type: 'color' },
      { name: 'outline', type: 'stroke' },
    ] as const) {
      let result;
      await act(async () => {
        result = await apply.result.current(token);
      });
      expect(result).toEqual({
        applied: 1,
        skipped: 0,
        total: 1,
        alreadyApplied: false,
      });
    }
    const resolved = resolveSceneTarget({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      target: nodeSceneTarget(instance.id),
    })!.node;
    expect(resolved.components.effects!.effects).toEqual([
      { referenceId: 'first', type: 'blur', radius: 12, visible: false },
      { referenceId: 'second', type: 'blur', radius: 5, visible: true },
    ]);
    expect(resolved.components.fills!.fills[0]!.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
    expect(resolved.components.strokes!.strokes[0]).toMatchObject({
      referenceId: 'outline',
      weight: { kind: 'uniform', value: 7 },
      position: 'inside',
    });
    expect(
      (
        graph.getNode(variant.id)!.components.effects!
          .effects[0]! as BuiltinEffect
      ).radius,
    ).toBe(2);
    let repeated;
    await act(async () => {
      repeated = await apply.result.current({ name: 'shadow', type: 'effect' });
    });
    expect(repeated).toEqual({
      applied: 0,
      skipped: 0,
      total: 1,
      alreadyApplied: true,
    });
    apply.unmount();
  } finally {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  }
});

it('Unbind detaches an inherited Effect only on the selected instance and undo restores it', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'unbind-inherited-effect',
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const detach = attachSceneGraph(graph);
  useActivePageStore.getState().setActivePageId(page.id);
  try {
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        shadow: {
          name: 'shadow',
          type: 'effect',
          value: { type: 'effect', parts: { type: 'blur', radius: '12' } },
        },
      },
    });
    const set = createNode('frame', {
      componentSet: { defaultVariantId: 'variant', variantAxes: [] },
    });
    set.id = 'set';
    const variant = createNode('frame', {
      componentVariant: { coordinates: {} },
      effects: {
        effects: [
          { referenceId: 'first', type: 'blur', radius: 12, visible: true },
          { referenceId: 'second', type: 'blur', radius: 5, visible: false },
        ],
      },
      valueSources: {
        sources: {
          'effect:first:type': { source: '{shadow}', subField: 'type' },
          'effect:first:radius': { source: '{shadow}', subField: 'radius' },
        },
      },
    });
    variant.id = 'variant';
    const instance = createNode('frame', {
      instance: { componentSetId: set.id, variantId: variant.id },
      instanceOverrides: { properties: [] },
    });
    instance.id = 'instance';
    delete instance.components.effects;
    const sibling = { ...instance, id: 'sibling' };
    await doc.atomic('Add bound component instance', () => {
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(instance);
      graph.addNode(sibling);
    });
    useSelectionStore.getState().setSelection([nodeSceneTarget(instance.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const hooks = renderHook(
      () => ({ apply: useApplyToken(), unbind: useUnbindToken() }),
      { wrapper },
    );
    let applied;
    await act(async () => {
      applied = await hooks.result.current.apply({
        name: 'shadow',
        type: 'effect',
      });
    });
    expect(applied).toMatchObject({ applied: 0, alreadyApplied: true });
    let removed;
    await act(async () => {
      removed = await hooks.result.current.unbind({
        name: 'shadow',
        type: 'effect',
      });
    });
    expect(removed).toEqual({ removed: 1, total: 1 });
    expect(
      hasPropertySource(
        doc,
        page.id,
        nodeSceneTarget(instance.id),
        { kind: 'composite', property: 'effect.all' },
        'shadow',
      ),
    ).toBe(false);
    expect(
      hasPropertySource(
        doc,
        page.id,
        nodeSceneTarget(sibling.id),
        { kind: 'composite', property: 'effect.all' },
        'shadow',
      ),
    ).toBe(true);
    const node = resolveSceneTarget({
      pageId: page.id,
      graph,
      components: doc.componentIndex,
      target: nodeSceneTarget(instance.id),
    })!.node;
    expect(node.components.effects!.effects).toEqual(
      variant.components.effects!.effects,
    );
    expect(graph.getNode(variant.id)!.components.valueSources).toEqual(
      variant.components.valueSources,
    );
    await act(async () => {
      await doc.undo.undoAsync();
    });
    expect(
      hasPropertySource(
        doc,
        page.id,
        nodeSceneTarget(instance.id),
        { kind: 'composite', property: 'effect.all' },
        'shadow',
      ),
    ).toBe(true);
    hooks.unmount();
  } finally {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  }
});

it('default Apply replaces the first matching effect kind and appends a missing kind', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'effect-type-defaults',
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detach = attachSceneGraph(page.sceneGraph);
  useActivePageStore.getState().setActivePageId(page.id);
  try {
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        shadowA: {
          name: 'shadowA',
          type: 'effect',
          value: {
            type: 'effect',
            parts: {
              type: 'dropShadow',
              color: '#ff0000',
              x: '1',
              y: '2',
              radius: '7',
              spread: '0',
            },
          },
        },
        shadowB: {
          name: 'shadowB',
          type: 'effect',
          value: { type: 'effect', source: '{shadowA}' },
        },
        inner: {
          name: 'inner',
          type: 'effect',
          value: {
            type: 'effect',
            parts: {
              type: 'innerShadow',
              color: '#0000ff',
              x: '0',
              y: '1',
              radius: '9',
              spread: '0',
            },
          },
        },
      },
    });
    const rect = createNode('rect');
    rect.components.effects = {
      effects: [
        { referenceId: 'blur', type: 'blur', radius: 3, visible: true },
        {
          referenceId: 'shadow',
          type: 'dropShadow',
          radius: 5,
          visible: false,
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 0, y: 4 },
          spread: 0,
        },
        {
          referenceId: 'duplicate',
          type: 'dropShadow',
          radius: 15,
          visible: true,
          color: { r: 0, g: 0, b: 0, a: 1 },
          offset: { x: 0, y: 4 },
          spread: 0,
        },
      ],
    };
    await doc.atomic('Seed effects', () => page.sceneGraph.addNode(rect));
    useSelectionStore.getState().setSelection([nodeSceneTarget(rect.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const hook = renderHook(() => useApplyToken(), { wrapper });
    const effects = () =>
      page.sceneGraph.getNode(rect.id)!.components.effects!.effects;
    const source = () =>
      page.sceneGraph.getNode(rect.id)!.components.valueSources!.sources[
        'effect:shadow:radius'
      ];
    await act(async () => {
      await hook.result.current({ name: 'shadowA', type: 'effect' });
    });
    expect(effects()).toMatchObject([
      { referenceId: 'blur', type: 'blur', radius: 3 },
      { referenceId: 'shadow', type: 'dropShadow', radius: 7, visible: false },
      { referenceId: 'duplicate', type: 'dropShadow', radius: 15 },
    ]);
    expect(effects()).toHaveLength(3);
    expect(source()).toEqual({ source: '{shadowA}', subField: 'radius' });
    await act(async () => {
      await hook.result.current({ name: 'inner', type: 'effect' });
    });
    expect(effects()).toHaveLength(4);
    expect(effects()[3]).toMatchObject({
      type: 'innerShadow',
      radius: 9,
      visible: true,
    });
    const innerKey = effects()[3]!.referenceId;
    await act(async () => {
      await hook.result.current({ name: 'shadowB', type: 'effect' });
    });
    expect(effects()).toHaveLength(4);
    expect(effects()[0]).toMatchObject({ referenceId: 'blur', radius: 3 });
    expect(effects()[2]).toMatchObject({
      referenceId: 'duplicate',
      radius: 15,
    });
    expect(effects()[3]).toMatchObject({
      referenceId: innerKey,
      type: 'innerShadow',
      radius: 9,
    });
    expect(source()).toEqual({ source: '{shadowB}', subField: 'radius' });
    const before = doc.undo.undoStackLength;
    let repeated: Awaited<ReturnType<typeof hook.result.current>> | undefined;
    await act(async () => {
      repeated = await hook.result.current({ name: 'shadowB', type: 'effect' });
    });
    expect(repeated).toMatchObject({ alreadyApplied: true, applied: 0 });
    expect(doc.undo.undoStackLength).toBe(before);
    await act(async () => doc.undo.undoAsync());
    expect(source()).toEqual({ source: '{shadowA}', subField: 'radius' });
    expect(effects()).toHaveLength(4);
    hook.unmount();
  } finally {
    detach();
    setCurrentDoc(null);
    await doc.destroy();
  }
});
