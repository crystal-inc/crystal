import { type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import {
  componentLayerId,
  getInstancePropertyOverride,
  nodeSceneTarget,
} from '@repo/engine/scene';
import {
  clearAllToasts,
  getToastsSnapshot,
} from '@repo/ui-kit/feedback/notify';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { propagateValueSources, WorkspaceActionRunner } from '@repo/workspace';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { setValueSource } from '@/features/editor/core/operations/values';
import { useTokenPicker } from '@/features/editor/core/values/hooks/useTokenPicker';
import { useApplyToken } from '@/features/tokens/shared/hooks/useApplyToken';
import { useUnbindToken } from '@/features/tokens/shared/hooks/useUnbindToken';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { addTestSet } from '../../../_tokenTestUtils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useTokenActions } from '@/features/editor/core/tokens/useTokens';

type LegacyTokenThemeAction = Extract<
  keyof ReturnType<typeof useTokenActions>,
  | 'addTheme'
  | 'updateTheme'
  | 'removeTheme'
  | 'addThemeGroup'
  | 'updateThemeGroup'
  | 'removeThemeGroup'
  | 'setActiveTheme'
  | 'clearActiveTheme'
>;
const legacyTokenThemeActionsAreAbsent: [LegacyTokenThemeAction] extends [never]
  ? true
  : false = true;

afterEach(() => {
  cleanup();
  clearAllToasts();
  useSelectionStore.getState().clearSelection();
  useActivePageStore.getState().setActivePageId(null);
});

async function seedInstanceOpacity() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `instance-descendant-apply-${crypto.randomUUID()}`,
  });
  setCurrentDoc(doc);
  addTestSet(doc.tokenStore, {
    id: 'tokens',
    name: 'Tokens',
    tokens: {
      'card.opacity': {
        name: 'card.opacity',
        type: 'opacity',
        value: { type: 'opacity', source: '0.4' },
      },
    },
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const detachGraph = attachSceneGraph(graph);
  useActivePageStore.getState().setActivePageId(page.id);
  const layerId = componentLayerId('card-layer');
  const componentSet = createNode('frame', {
    componentSet: { defaultVariantId: 'variant', variantAxes: [] },
  });
  componentSet.id = 'set';
  const variant = createNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = 'variant';
  const child = createNode('rect', {
    componentLayer: { id: layerId },
    appearance: { opacity: 1, visible: true },
  });
  child.id = 'component-child';
  const instance = createNode('frame', {
    instance: { componentSetId: componentSet.id, variantId: variant.id },
    instanceOverrides: { properties: [] },
  });
  instance.id = 'instance-a';
  await doc.atomic('Seed component instance', () => {
    graph.addNode(componentSet);
    graph.addNode(variant, componentSet.id);
    graph.addNode(child, variant.id);
    graph.addNode(instance);
  });
  const sceneTarget = {
    kind: 'instance-layer',
    instanceId: instance.id,
    layerPath: [layerId],
  } as const;
  useSelectionStore.getState().setSelection([sceneTarget]);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
  );
  return {
    doc,
    page,
    graph,
    layerId,
    child,
    instance,
    sceneTarget,
    wrapper,
    detachGraph,
  };
}

describe('Sizing Property-source public lifecycle', () => {
  it('exposes only canonical Theme actions on the Product action seam', () => {
    expect(legacyTokenThemeActionsAreAbsent).toBe(true);
  });
  it('commits typed sources through the picker hook for every text atomic control', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `text-atomic-picker-source-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'text-tokens',
      name: 'Text tokens',
      tokens: {
        'text.family': {
          name: 'text.family',
          type: 'fontFamily',
          value: { type: 'fontFamily', source: 'Inter' },
        },
        'text.weight': {
          name: 'text.weight',
          type: 'fontWeight',
          value: { type: 'fontWeight', source: '700' },
        },
        'text.case': {
          name: 'text.case',
          type: 'textCase',
          value: { type: 'textCase', source: 'upper' },
        },
        'text.decoration': {
          name: 'text.decoration',
          type: 'textDecoration',
          value: { type: 'textDecoration', source: 'underline' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const text = createNode('text');
    await doc.atomic('Add text', () => page.sceneGraph.addNode(text));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );

    for (const [field, path] of [
      ['fontFamily', 'text.family'],
      ['fontWeight', 'text.weight'],
      ['textCase', 'text.case'],
      ['textDecoration', 'text.decoration'],
    ] as const) {
      const picker = renderHook(
        () => useTokenPicker(text.id, { kind: 'text', field }),
        { wrapper },
      );
      let result: Awaited<ReturnType<typeof picker.result.current.setSource>>;
      await act(async () => {
        result = await picker.result.current.setSource(`{${path}}`);
      });
      expect(result!).toMatchObject({ ok: true });
      picker.unmount();
    }

    expect(
      page.sceneGraph.getNode(text.id)?.components.valueSources?.sources,
    ).toMatchObject({
      'text:fontFamily': { source: '{text.family}' },
      'text:fontWeight': { source: '{text.weight}' },
      'text:textCase': { source: '{text.case}' },
      'text:textDecoration': { source: '{text.decoration}' },
    });

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('picker returns and surfaces a canonical policy rejection without writing', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `numeric-picker-error-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'rotation.invalid': {
          name: 'rotation.invalid',
          type: 'number',
          value: { type: 'number', source: '2rem' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 15 },
    });
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const picker = renderHook(
      () =>
        useTokenPicker(card.id, {
          kind: 'transform',
          field: 'rotation',
        }),
      { wrapper },
    );

    let result: Awaited<ReturnType<typeof picker.result.current.bind>>;
    await act(async () => {
      result = await picker.result.current.bind({
        name: 'rotation.invalid',
        type: 'number',
      });
    });

    expect(result!).toMatchObject({
      ok: false,
      error: { code: 'unsupported-unit' },
    });
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform.rotation,
    ).toBe(15);
    expect(getToastsSnapshot()).toEqual([
      expect.objectContaining({ severity: 'error' }),
    ]);

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('apply menu counts and toasts only successful canonical writes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `numeric-apply-error-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'rotation.invalid': {
          name: 'rotation.invalid',
          type: 'number',
          value: { type: 'number', source: '2rem' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 15 },
    });
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
    useSelectionStore.getState().setSelection([nodeSceneTarget(card.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const apply = renderHook(() => useApplyToken(), { wrapper });

    let result: Awaited<ReturnType<typeof apply.result.current>>;
    await act(async () => {
      result = await apply.result.current(
        { name: 'rotation.invalid', type: 'number' },
        { target: () => ({ kind: 'transform', field: 'rotation' }) },
      );
    });

    expect(result!).toEqual({
      applied: 0,
      skipped: 1,
      total: 1,
      alreadyApplied: false,
    });
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform.rotation,
    ).toBe(15);
    expect(getToastsSnapshot()).toEqual([
      expect.objectContaining({ severity: 'error' }),
    ]);

    clearAllToasts();
    await act(async () => {
      result = await apply.result.current(
        { name: 'rotation.invalid', type: 'number' },
        {
          targets: [
            { kind: 'transform', field: 'width' },
            { kind: 'transform', field: 'rotation' },
          ],
        },
      );
    });
    expect(result!).toEqual({
      applied: 1,
      skipped: 0,
      total: 1,
      alreadyApplied: false,
    });
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform,
    ).toMatchObject({ width: 32, rotation: 15 });
    expect(getToastsSnapshot()).toEqual([
      expect.objectContaining({ severity: 'error' }),
      expect.objectContaining({ message: expect.stringContaining('Applied') }),
    ]);

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('applies a Token to the exact selected instance descendant', async () => {
    const {
      doc,
      page,
      graph,
      layerId,
      child,
      instance,
      sceneTarget,
      wrapper,
      detachGraph,
    } = await seedInstanceOpacity();
    const apply = renderHook(() => useApplyToken(), { wrapper });

    let result: Awaited<ReturnType<typeof apply.result.current>>;
    await act(async () => {
      result = await apply.result.current(
        { name: 'card.opacity', type: 'opacity' },
        { target: () => ({ kind: 'appearance', field: 'opacity' }) },
      );
    });

    expect(result!).toEqual({
      applied: 1,
      skipped: 0,
      total: 1,
      alreadyApplied: false,
    });
    expect(
      doc.valueSourceIndex.getSource({
        pageId: page.id,
        sceneTarget,
        bindingTarget: { kind: 'appearance', field: 'opacity' },
      }),
    ).toEqual({ source: '{card.opacity}' });
    expect(
      getInstancePropertyOverride(
        graph.getNode(instance.id)!.components.instanceOverrides!.properties,
        [layerId],
        {
          kind: 'component-field',
          component: 'appearance',
          path: ['opacity'],
        },
      )?.value,
    ).toMatchObject({ kind: 'value', value: 0.4 });
    expect(graph.getNode(child.id)!.components.appearance.opacity).toBe(1);

    const unbind = renderHook(() => useUnbindToken(), { wrapper });
    let removed: Awaited<ReturnType<typeof unbind.result.current>>;
    await act(async () => {
      removed = await unbind.result.current(
        { name: 'card.opacity', type: 'opacity' },
        { target: () => ({ kind: 'appearance', field: 'opacity' }) },
      );
    });
    expect(removed!).toEqual({ removed: 1, total: 1 });
    unbind.unmount();
    expect(
      doc.valueSourceIndex.getSource({
        pageId: page.id,
        sceneTarget,
        bindingTarget: { kind: 'appearance', field: 'opacity' },
      }),
    ).toBeUndefined();

    apply.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('applying the same Token twice leaves it bound and writes nothing the second time', async () => {
    const { doc, page, sceneTarget, wrapper, detachGraph } =
      await seedInstanceOpacity();
    const apply = renderHook(() => useApplyToken(), { wrapper });
    const opacity = {
      target: () => ({ kind: 'appearance', field: 'opacity' }) as const,
    };

    let first: Awaited<ReturnType<typeof apply.result.current>>;
    await act(async () => {
      first = await apply.result.current(
        { name: 'card.opacity', type: 'opacity' },
        opacity,
      );
    });
    expect(first!).toMatchObject({ applied: 1, alreadyApplied: false });
    const stackAfterFirst = doc.undo.undoStackLength;

    let yjsUpdates = 0;
    const countUpdate = () => {
      yjsUpdates += 1;
    };
    doc.ydoc.on('update', countUpdate);
    let second: Awaited<ReturnType<typeof apply.result.current>>;
    await act(async () => {
      second = await apply.result.current(
        { name: 'card.opacity', type: 'opacity' },
        opacity,
      );
    });
    doc.ydoc.off('update', countUpdate);
    expect(yjsUpdates).toBe(0);
    expect(second!).toEqual({
      applied: 0,
      skipped: 0,
      total: 1,
      alreadyApplied: true,
    });
    expect(doc.undo.undoStackLength).toBe(stackAfterFirst);
    expect(
      doc.valueSourceIndex.getSource({
        pageId: page.id,
        sceneTarget,
        bindingTarget: { kind: 'appearance', field: 'opacity' },
      }),
    ).toEqual({ source: '{card.opacity}' });

    apply.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('unbinding one Token from a node selection leaves every other Token bound and writes nothing when none carries it', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `node-unbind-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'fade.a': {
          name: 'fade.a',
          type: 'opacity',
          value: { type: 'opacity', source: '0.4' },
        },
        'fade.b': {
          name: 'fade.b',
          type: 'opacity',
          value: { type: 'opacity', source: '0.6' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const first = createNode('rect', {});
    first.id = 'fade-a-card';
    const second = createNode('rect', {});
    second.id = 'fade-b-card';
    await doc.atomic('Add cards', () => {
      page.sceneGraph.addNode(first);
      page.sceneGraph.addNode(second);
    });
    const opacity = { kind: 'appearance', field: 'opacity' } as const;
    for (const [nodeId, text] of [
      [first.id, '{fade.a}'],
      [second.id, '{fade.b}'],
    ] as const) {
      expect(
        await setValueSource({ nodeId, target: opacity, text }),
      ).toMatchObject({
        ok: true,
      });
    }
    const sourceOn = (nodeId: string) =>
      doc.valueSourceIndex.getSource({
        pageId: page.id,
        sceneTarget: nodeSceneTarget(nodeId),
        bindingTarget: opacity,
      });
    useSelectionStore
      .getState()
      .setSelection([nodeSceneTarget(first.id), nodeSceneTarget(second.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const unbind = renderHook(() => useUnbindToken(), { wrapper });

    let removed: Awaited<ReturnType<typeof unbind.result.current>>;
    await act(async () => {
      removed = await unbind.result.current({
        name: 'fade.a',
        type: 'opacity',
      });
    });
    expect(removed!).toEqual({ removed: 1, total: 2 });
    expect(sourceOn(first.id)).toBeUndefined();
    expect(sourceOn(second.id)).toEqual({ source: '{fade.b}' });
    expect(doc.undo.peekUndoLabel()).toBe('Unbind fade.a');

    // Nothing on the selection carries fade.a any more: the second node's
    // fade.b binding sits on the very key a blind removal would clear.
    const stackBefore = doc.undo.undoStackLength;
    let yjsUpdates = 0;
    const countUpdate = () => {
      yjsUpdates += 1;
    };
    doc.ydoc.on('update', countUpdate);
    await act(async () => {
      removed = await unbind.result.current({
        name: 'fade.a',
        type: 'opacity',
      });
    });
    doc.ydoc.off('update', countUpdate);
    expect(removed!).toEqual({ removed: 0, total: 2 });
    expect(yjsUpdates).toBe(0);
    expect(doc.undo.undoStackLength).toBe(stackBefore);
    expect(sourceOn(second.id)).toEqual({ source: '{fade.b}' });

    unbind.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  /**
   * Clicking a Token whose Set withholds it changes NOTHING — not the paint,
   * and not what the Property says it is driven by.
   *
   * The chip is present and clickable whatever its Set's status: the panel is
   * where Tokens are authored and moved, and the apply offer is computed from
   * the NODE, so neither the chip nor the menu entry disappears. The rule is
   * about what the click can DO, and it used to do half of it — no paint, but a
   * recorded binding, so the Fill row announced a Token that could drive
   * nothing. Colour is the property that shows this, because it is the one that
   * publishes a binding readout.
   */
  it('refuses to apply a Token from a withheld Set, leaving neither paint nor binding', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `withheld-set-apply-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    for (const [id, name, path, status] of [
      ['retired', 'Retired', 'retired.color.legacy', 'disabled'],
      ['primitives', 'Primitives', 'primitives.color.base', 'reference-only'],
    ] as const) {
      addTestSet(doc.tokenStore, {
        id,
        name,
        tokens: {
          [path]: {
            name: path,
            type: 'color',
            value: { type: 'color', source: '#ff00ff' },
          },
        },
      });
      doc.tokenStore.setTokenSetStatus(id, status);
    }
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const card = createNode('rect');
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
    useSelectionStore.getState().setSelection([nodeSceneTarget(card.id)]);
    const paintBefore = page.sceneGraph.getNode(card.id)?.components.fills
      ?.fills[0]?.paint;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const apply = renderHook(() => useApplyToken(), { wrapper });

    for (const [path, setName, status] of [
      ['retired.color.legacy', 'Retired', 'disabled'],
      ['primitives.color.base', 'Primitives', 'reference-only'],
    ] as const) {
      clearAllToasts();
      let result: Awaited<ReturnType<typeof apply.result.current>>;
      await act(async () => {
        result = await apply.result.current({ name: path, type: 'color' });
      });

      expect(result!, status).toEqual({
        applied: 0,
        skipped: 1,
        total: 1,
        alreadyApplied: false,
      });
      const node = page.sceneGraph.getNode(card.id);
      expect(node?.components.fills?.fills[0]?.paint, status).toEqual(
        paintBefore,
      );
      expect(node?.components.valueSources?.sources ?? {}, status).toEqual({});
      // The only thing the designer gets is the reason, naming the Set rather
      // than claiming the Token they can see in the panel does not exist.
      expect(getToastsSnapshot(), status).toEqual([
        expect.objectContaining({
          severity: 'error',
          message: `Token '${path}' belongs to '${setName}', a ${status} Set`,
        }),
      ]);
    }

    apply.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('binds Number and Dimension to Width/Height through the picker hook', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `numeric-picker-width-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'card.number': {
          name: 'card.number',
          type: 'number',
          value: { type: 'number', source: '2rem' },
        },
        'card.dimension': {
          name: 'card.dimension',
          type: 'dimension',
          value: { type: 'dimension', source: '3rem' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const widthPicker = renderHook(
      () => useTokenPicker(card.id, { kind: 'transform', field: 'width' }),
      { wrapper },
    );
    const heightPicker = renderHook(
      () => useTokenPicker(card.id, { kind: 'transform', field: 'height' }),
      { wrapper },
    );

    act(() => {
      widthPicker.result.current.bind({ name: 'card.number', type: 'number' });
    });
    await act(async () => awaitWorkspaceActionsIdle(doc));
    act(() => {
      heightPicker.result.current.bind({
        name: 'card.dimension',
        type: 'dimension',
      });
    });
    await act(async () => awaitWorkspaceActionsIdle(doc));

    expect(
      page.sceneGraph.getNode(card.id)?.components.transform,
    ).toMatchObject({
      width: 32,
      height: 48,
    });
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('routes picker edits to the active page when node ids repeat', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `property-source-page-routing-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'card.size': {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '4rem' },
        },
      },
    });

    const firstPage = doc.getPages()[0]!;
    const secondPageId = doc.addPage('Second page');
    const secondPage = doc.getPage(secondPageId)!;
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    await doc.atomic('Add cards', () => {
      firstPage.sceneGraph.addNode(card);
      secondPage.sceneGraph.addNode(card);
    });

    const detachGraph = attachSceneGraph(secondPage.sceneGraph);
    useActivePageStore.getState().setActivePageId(secondPage.id);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const picker = renderHook(
      () =>
        useTokenPicker(card.id, {
          kind: 'transform',
          field: 'width',
        }),
      { wrapper },
    );

    act(() => {
      picker.result.current.bind({ name: 'card.size', type: 'sizing' });
    });
    await act(async () => awaitWorkspaceActionsIdle(doc));

    expect(
      firstPage.sceneGraph.getNode(card.id)?.components.transform.width,
    ).toBe(100);
    expect(
      secondPage.sceneGraph.getNode(card.id)?.components.transform.width,
    ).toBe(64);

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('falls back to the attached scene instead of the first page when no active page is selected', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `property-source-attached-routing-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'card.size': {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '4rem' },
        },
      },
    });
    const firstPage = doc.getPages()[0]!;
    const secondPage = doc.getPage(doc.addPage('Second page'))!;
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    await doc.atomic('Add cards', () => {
      firstPage.sceneGraph.addNode(card);
      secondPage.sceneGraph.addNode(card);
    });
    const detachGraph = attachSceneGraph(secondPage.sceneGraph);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const picker = renderHook(
      () =>
        useTokenPicker(card.id, {
          kind: 'transform',
          field: 'width',
        }),
      { wrapper },
    );

    act(() => {
      picker.result.current.bind({ name: 'card.size', type: 'sizing' });
    });
    await act(async () => awaitWorkspaceActionsIdle(doc));

    expect(
      firstPage.sceneGraph.getNode(card.id)?.components.transform.width,
    ).toBe(100);
    expect(
      secondPage.sceneGraph.getNode(card.id)?.components.transform.width,
    ).toBe(64);

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('binds through the picker hook, types Height, propagates, detaches, and undo/redoes', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `property-source-lifecycle-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'card.size': {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '4rem' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    const card = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
    });
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const picker = renderHook(
      () =>
        useTokenPicker(card.id, {
          kind: 'transform',
          field: 'width',
        }),
      { wrapper },
    );

    act(() => {
      picker.result.current.bind({ name: 'card.size', type: 'sizing' });
    });
    await act(async () => awaitWorkspaceActionsIdle(doc));
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      64,
    );

    const typedHeight = await setValueSource({
      nodeId: card.id,
      target: { kind: 'transform', field: 'height' },
      text: '{card.size}',
    });
    expect(typedHeight.ok).toBe(true);
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform,
    ).toMatchObject({ width: 64, height: 64 });

    const token = doc.tokenStore.getFlatContext().get('card.size');
    if (!token?.id) throw new Error('Expected materialized card.size Token');
    const tokenId = token.id;
    const propagated = await new WorkspaceActionRunner(doc).run(
      'Update card size',
      (mutation) => {
        mutation.tokens().setToken('tokens', tokenId, {
          id: tokenId,
          setId: 'tokens',
          path: 'card.size',
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '5rem' },
        });
        return propagateValueSources(doc, mutation, new Set(['card.size']));
      },
    );
    expect(propagated.ok).toBe(true);
    if (!propagated.ok) throw propagated.error.cause;
    expect(propagated.value).toHaveLength(2);
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform,
    ).toMatchObject({ width: 80, height: 80 });

    act(() => picker.result.current.detach());
    await act(async () => awaitWorkspaceActionsIdle(doc));
    expect(
      page.sceneGraph.getNode(card.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toBeUndefined();

    await doc.undo.undoAsync();
    expect(
      page.sceneGraph.getNode(card.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toEqual({ source: '{card.size}' });
    await doc.undo.redoAsync();
    expect(
      page.sceneGraph.getNode(card.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toBeUndefined();

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('routes Set, Theme, and environment actions through exact Property recovery', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `property-state-actions-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'state',
      name: 'State',
      tokens: {
        'state.size': {
          name: 'state.size',
          type: 'sizing',
          value: { type: 'sizing', source: '2rem' },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const card = createNode('rect');
    card.id = 'state-card';
    await doc.atomic('Add state card', () => page.sceneGraph.addNode(card));
    expect(
      await setValueSource({
        nodeId: card.id,
        target: { kind: 'transform', field: 'width' },
        text: '{state.size}',
      }),
    ).toMatchObject({ ok: true });
    const address = {
      pageId: page.id,
      sceneTarget: { kind: 'node', nodeId: card.id },
      bindingTarget: { kind: 'transform', field: 'width' },
    } as const;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const actions = renderHook(() => useTokenActions(), { wrapper });

    await act(async () => {
      await actions.result.current.setBaseFontSize(20);
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      40,
    );
    await act(async () => {
      await actions.result.current.setTokenSetStatus('state', 'disabled');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'missing-reference',
      consumerAddress: address,
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      40,
    );
    await act(async () => {
      await actions.result.current.setTokenSetStatus('state', 'reference-only');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'reference-only',
      consumerAddress: address,
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      40,
    );
    await act(async () => {
      await actions.result.current.setTokenSetStatus('state', 'enabled');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();

    await act(async () => {
      await actions.result.current.createTokenThemeGroup({
        id: 'theme',
        name: 'Theme',
      });
      await actions.result.current.createTokenTheme({
        id: 'reference-theme',
        name: 'Reference',
        groupId: 'theme',
        sets: [{ setId: 'state', status: 'reference-only' }],
      });
      await actions.result.current.createTokenTheme({
        id: 'enabled-theme',
        name: 'Enabled',
        groupId: 'theme',
        sets: [{ setId: 'state', status: 'enabled' }],
      });
      await actions.result.current.selectTokenTheme('theme', 'reference-theme');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'reference-only',
    });
    await act(async () => {
      await actions.result.current.selectTokenTheme('theme', 'enabled-theme');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();

    actions.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('reorders the whole cross-type Token definition with diagnostics and undo recovery atomically', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `token-set-reorder-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'fallback',
      name: 'Fallback',
      tokens: {
        'card.size': {
          name: 'card.size',
          type: 'fontFamily',
          value: { type: 'fontFamily', source: 'not-a-size' },
        },
      },
    });
    addTestSet(doc.tokenStore, {
      id: 'override',
      name: 'Override',
      tokens: {
        'card.size': {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '2rem' },
        },
      },
    });
    doc.tokenStore.setTokenSetStatus('fallback', 'enabled');
    doc.tokenStore.setTokenSetStatus('override', 'enabled');

    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const card = createNode('rect');
    card.id = 'reorder-card';
    await doc.atomic('Add reorder card', () => page.sceneGraph.addNode(card));
    expect(
      await setValueSource({
        nodeId: card.id,
        target: { kind: 'transform', field: 'width' },
        text: '{card.size}',
      }),
    ).toMatchObject({ ok: true });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      32,
    );

    const address = {
      pageId: page.id,
      sceneTarget: { kind: 'node', nodeId: card.id },
      bindingTarget: { kind: 'transform', field: 'width' },
    } as const;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const actions = renderHook(() => useTokenActions(), { wrapper });
    const baselineDepth = doc.undo.undoStackLength;

    await act(async () => {
      await actions.result.current.reorderTokenSets(['override', 'fallback']);
    });
    expect(doc.tokenStore.getSetOrder()).toEqual(['override', 'fallback']);
    expect(doc.tokenStore.getFlatContext().get('card.size')).toMatchObject({
      type: 'fontFamily',
      value: { type: 'fontFamily', source: 'not-a-size' },
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'incompatible-type',
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      32,
    );
    expect(doc.undo.undoStackLength).toBe(baselineDepth + 1);

    await doc.undo.undoAsync();
    expect(doc.tokenStore.getSetOrder()).toEqual(['fallback', 'override']);
    expect(doc.tokenStore.getFlatContext().get('card.size')?.type).toBe(
      'sizing',
    );
    expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      32,
    );

    await doc.undo.redoAsync();
    expect(doc.tokenStore.getSetOrder()).toEqual(['override', 'fallback']);
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'incompatible-type',
    });

    actions.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('routes composite apply-menu apply and unbind through the canonical Workspace plan', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `composite-apply-menu-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.tokenStore, {
      id: 'tokens',
      name: 'Tokens',
      tokens: {
        'shadow.card': {
          name: 'shadow.card',
          type: 'effect',
          value: {
            type: 'effect',
            parts: {
              type: 'innerShadow',
              color: '#ff000080',
              x: '1',
              y: '2',
              radius: '3',
              spread: '-1',
            },
          },
        },
      },
    });
    const page = doc.getPages()[0]!;
    const detachGraph = attachSceneGraph(page.sceneGraph);
    useActivePageStore.getState().setActivePageId(page.id);
    const card = createNode('rect', {
      effects: {
        effects: [
          {
            // Default Apply addresses the first effect of the token's kind
            // (da6f1a063); this dropShadow is another kind, so it gains a sibling.
            referenceId: 'shadow-a',
            type: 'dropShadow',
            color: { r: 0, g: 0, b: 0, a: 0.2 },
            offset: { x: 0, y: 2 },
            radius: 4,
            spread: 0,
            visible: true,
          },
        ],
      },
    });
    await doc.atomic('Add composite target', () =>
      page.sceneGraph.addNode(card),
    );
    const originalShadow = structuredClone(
      page.sceneGraph.getNode(card.id)!.components.effects!.effects[0]!,
    );
    useSelectionStore.getState().setSelection([nodeSceneTarget(card.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const apply = renderHook(() => useApplyToken(), { wrapper });

    let result: Awaited<ReturnType<typeof apply.result.current>>;
    await act(async () => {
      result = await apply.result.current({
        name: 'shadow.card',
        type: 'effect',
      });
    });
    expect(result!).toEqual({
      applied: 1,
      skipped: 0,
      total: 1,
      alreadyApplied: false,
    });
    const effects = page.sceneGraph.getNode(card.id)!.components.effects!
      .effects;
    expect(effects).toHaveLength(2);
    expect(effects[0]).toEqual(originalShadow);
    expect(effects[1]).toMatchObject({
      referenceId: expect.any(String),
      type: 'innerShadow',
      radius: 3,
      spread: -1,
      offset: { x: 1, y: 2 },
    });
    expect(effects[1]!.referenceId).not.toBe(originalShadow.referenceId);
    expect(
      Object.values(
        page.sceneGraph.getNode(card.id)!.components.valueSources!.sources,
      ),
    ).toHaveLength(6);

    await doc.atomic('Remove bound shadow', () =>
      page.sceneGraph.replaceCollectionItems(card.id, 'effects', [
        originalShadow,
      ]),
    );

    const unbind = renderHook(() => useUnbindToken(), { wrapper });
    let removed: Awaited<ReturnType<typeof unbind.result.current>>;
    await act(async () => {
      removed = await unbind.result.current({
        name: 'shadow.card',
        type: 'effect',
      });
    });
    expect(removed!).toEqual({ removed: 1, total: 1 });
    unbind.unmount();
    expect(
      page.sceneGraph.getNode(card.id)!.components.valueSources,
    ).toBeUndefined();

    expect(
      page.sceneGraph.getNode(card.id)!.components.effects!.effects,
    ).toEqual([originalShadow]);

    apply.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });
});
