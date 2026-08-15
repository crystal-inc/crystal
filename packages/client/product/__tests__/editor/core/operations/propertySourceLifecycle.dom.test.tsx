import { type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTarget } from '@repo/engine/scene';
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
import { useVariablePicker } from '@/features/editor/core/values/hooks/useVariablePicker';
import { useApplyVariable } from '@/features/variables/shared/hooks/useApplyVariable';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { addTestSet } from '../../../_variableTestUtils';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useVariableActions } from '@/features/editor/core/variables/useVariables';

type LegacyThemeAction = Extract<
  keyof ReturnType<typeof useVariableActions>,
  | 'addVariableMode'
  | 'updateVariableMode'
  | 'removeVariableMode'
  | 'addVariableCollection'
  | 'updateVariableCollection'
  | 'removeVariableCollection'
  | 'setActiveVariableMode'
  | 'clearActiveVariableMode'
>;
const legacyThemeActionsAreAbsent: [LegacyThemeAction] extends [never] ? true : false = true;

afterEach(() => {
  cleanup();
  clearAllToasts();
  useSelectionStore.getState().clearSelection();
  useActivePageStore.getState().setActivePageId(null);
});

describe('Sizing Property-source public lifecycle', () => {
  it('exposes only canonical Theme actions on the Product action seam', () => {
    expect(legacyThemeActionsAreAbsent).toBe(true);
  });
  it('commits typed sources through the picker hook for every text atomic control', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `text-atomic-picker-source-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.variableStore, {
      id: 'text-tokens',
      name: 'Text tokens',
      variables: {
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
        () => useVariablePicker(text.id, { kind: 'text', field }),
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
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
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
        useVariablePicker(card.id, {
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
      expect.objectContaining({ error: true }),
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
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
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
    const apply = renderHook(() => useApplyVariable(), { wrapper });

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
      toggledOff: false,
    });
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform.rotation,
    ).toBe(15);
    expect(getToastsSnapshot()).toEqual([
      expect.objectContaining({ error: true }),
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
      toggledOff: false,
    });
    expect(
      page.sceneGraph.getNode(card.id)?.components.transform,
    ).toMatchObject({ width: 32, rotation: 15 });
    expect(getToastsSnapshot()).toEqual([
      expect.objectContaining({ error: true }),
      expect.objectContaining({ message: expect.stringContaining('Applied') }),
    ]);

    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });

  it('binds Number and Dimension to Width/Height through the picker hook', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `numeric-picker-width-${crypto.randomUUID()}`,
    });
    setCurrentDoc(doc);
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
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
      () => useVariablePicker(card.id, { kind: 'transform', field: 'width' }),
      { wrapper },
    );
    const heightPicker = renderHook(
      () => useVariablePicker(card.id, { kind: 'transform', field: 'height' }),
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
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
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
        useVariablePicker(card.id, {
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
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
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
        useVariablePicker(card.id, {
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
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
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
        useVariablePicker(card.id, {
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

    const token = doc.variableStore.getFlatContext().get('card.size');
    if (!token?.id) throw new Error('Expected materialized card.size Token');
    const tokenId = token.id;
    const propagated = await new WorkspaceActionRunner(doc).run(
      'Update card size',
      (mutation) => {
        mutation.variables().setVariable('tokens', tokenId, {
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
    addTestSet(doc.variableStore, {
      id: 'state',
      name: 'State',
      variables: {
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
    const actions = renderHook(() => useVariableActions(), { wrapper });

    await act(async () => {
      await actions.result.current.setBaseFontSize(20);
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      40,
    );
    await act(async () => {
      await actions.result.current.setVariableSetStatus('state', 'disabled');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'missing-reference',
      consumerAddress: address,
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      40,
    );
    await act(async () => {
      await actions.result.current.setVariableSetStatus('state', 'reference-only');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'reference-only',
      consumerAddress: address,
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
      40,
    );
    await act(async () => {
      await actions.result.current.setVariableSetStatus('state', 'enabled');
    });
    expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();

    await act(async () => {
      await actions.result.current.createThemeGroup({
        id: 'theme',
        name: 'Theme',
      });
      await actions.result.current.createTheme({
        id: 'reference-theme',
        name: 'Reference',
        groupId: 'theme',
        sets: [{ setId: 'state', status: 'reference-only' }],
      });
      await actions.result.current.createTheme({
        id: 'enabled-theme',
        name: 'Enabled',
        groupId: 'theme',
        sets: [{ setId: 'state', status: 'enabled' }],
      });
      await actions.result.current.selectTheme(
        'theme',
        'reference-theme',
      );
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'reference-only',
    });
    await act(async () => {
      await actions.result.current.selectTheme(
        'theme',
        'enabled-theme',
      );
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
    addTestSet(doc.variableStore, {
      id: 'fallback',
      name: 'Fallback',
      variables: {
        'card.size': {
          name: 'card.size',
          type: 'string',
          value: { type: 'string', source: 'not-a-size' },
        },
      },
    });
    addTestSet(doc.variableStore, {
      id: 'override',
      name: 'Override',
      variables: {
        'card.size': {
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source: '2rem' },
        },
      },
    });
    doc.variableStore.setTokenSetStatus('fallback', 'enabled');
    doc.variableStore.setTokenSetStatus('override', 'enabled');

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
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(32);

    const address = {
      pageId: page.id,
      sceneTarget: { kind: 'node', nodeId: card.id },
      bindingTarget: { kind: 'transform', field: 'width' },
    } as const;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const actions = renderHook(() => useVariableActions(), { wrapper });
    const baselineDepth = doc.undo.undoStackLength;

    await act(async () => {
      await actions.result.current.reorderVariableSets(['override', 'fallback']);
    });
    expect(doc.variableStore.getSetOrder()).toEqual(['override', 'fallback']);
    expect(doc.variableStore.getFlatContext().get('card.size')).toMatchObject({
      type: 'string',
      value: { type: 'string', source: 'not-a-size' },
    });
    expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
      code: 'incompatible-type',
    });
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(32);
    expect(doc.undo.undoStackLength).toBe(baselineDepth + 1);

    await doc.undo.undoAsync();
    expect(doc.variableStore.getSetOrder()).toEqual(['fallback', 'override']);
    expect(doc.variableStore.getFlatContext().get('card.size')?.type).toBe('sizing');
    expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
    expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(32);

    await doc.undo.redoAsync();
    expect(doc.variableStore.getSetOrder()).toEqual(['override', 'fallback']);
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
    addTestSet(doc.variableStore, {
      id: 'tokens',
      name: 'Tokens',
      variables: {
        'shadow.card': {
          name: 'shadow.card',
          type: 'boxShadow',
          value: {
            type: 'boxShadow',
            parts: [
              {
                type: 'innerShadow',
                color: '#ff000080',
                x: '1',
                y: '2',
                blur: '3',
                spread: '-1',
                blendMode: 'multiply',
              },
              {
                type: 'dropShadow',
                color: '#0000ffff',
                x: '4',
                y: '5',
                blur: '6',
                spread: '0',
              },
            ],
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
    useSelectionStore.getState().setSelection([nodeSceneTarget(card.id)]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <WorkspaceDocProvider value={doc}>{children}</WorkspaceDocProvider>
    );
    const apply = renderHook(() => useApplyVariable(), { wrapper });

    let result: Awaited<ReturnType<typeof apply.result.current>>;
    await act(async () => {
      result = await apply.result.current({
        name: 'shadow.card',
        type: 'boxShadow',
      });
    });
    expect(result!).toEqual({
      applied: 1,
      skipped: 0,
      total: 1,
      toggledOff: false,
    });
    expect(
      page.sceneGraph.getNode(card.id)!.components.effects!.effects,
    ).toMatchObject([
      { referenceId: 'shadow-a', type: 'innerShadow', radius: 3 },
      { referenceId: expect.any(String), type: 'dropShadow', radius: 6 },
    ]);
    expect(
      Object.values(
        page.sceneGraph.getNode(card.id)!.components.valueSources!.sources,
      ),
    ).toHaveLength(13);

    await doc.atomic('Remove bound shadow shapes', () =>
      page.sceneGraph.replaceCollectionItems(card.id, 'effects', []),
    );

    await act(async () => {
      result = await apply.result.current({
        name: 'shadow.card',
        type: 'boxShadow',
      });
    });
    expect(result!).toMatchObject({ applied: 1, toggledOff: true });
    expect(
      page.sceneGraph.getNode(card.id)!.components.valueSources,
    ).toBeUndefined();

    apply.unmount();
    detachGraph();
    setCurrentDoc(null);
    await doc.destroy();
  });
});
