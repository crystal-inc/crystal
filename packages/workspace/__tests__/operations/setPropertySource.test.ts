import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { parseVariableId } from '@repo/engine/variables';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';

describe('setPropertySource', () => {
  it('atomically stores Sizing source plus Width/Height values and supports undo/redo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'sizing-property-source-lifecycle',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const card = createTestNode('rect');
    card.id = 'card';
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    const tokenId = parseVariableId('card-size');
    doc.variableStore.setVariable('tokens', tokenId, {
      id: tokenId,
      setId: 'tokens',
      path: 'card.size',
      name: 'card.size',
      type: 'sizing',
      value: { type: 'sizing', source: '4rem' },
    });
    await doc.atomic('Add card', () => graph.addNode(card));

    const result = await new WorkspaceActionRunner(doc).run(
      'Bind card size',
      (mutation) => {
        const width = setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: card.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '{card.size}',
        });
        const height = setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: card.id },
          bindingTarget: { kind: 'transform', field: 'height' },
          authoredSource: '{card.size}',
        });
        return { width, height };
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw result.error.cause;
    expect(result.value.width.ok).toBe(true);
    expect(result.value.height.ok).toBe(true);
    expect(graph.getNode(card.id)?.components.transform).toMatchObject({
      width: 64,
      height: 64,
    });
    expect(graph.getNode(card.id)?.components.valueSources?.sources).toEqual({
      'transform:width': { source: '{card.size}' },
      'transform:height': { source: '{card.size}' },
    });

    await doc.undo.undoAsync();
    expect(graph.getNode(card.id)?.components.transform).toMatchObject({
      width: 100,
      height: 100,
    });
    expect(graph.getNode(card.id)?.components.valueSources).toBeUndefined();

    await doc.undo.redoAsync();
    expect(graph.getNode(card.id)?.components.transform).toMatchObject({
      width: 64,
      height: 64,
    });
    expect(graph.getNode(card.id)?.components.valueSources?.sources).toEqual({
      'transform:width': { source: '{card.size}' },
      'transform:height': { source: '{card.size}' },
    });
    await doc.destroy();
  });

  it('rejects raw geometry percent before mutation', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'sizing-property-source-percent',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const card = createTestNode('rect');
    card.id = 'card';
    await doc.atomic('Add card', () => graph.addNode(card));
    const undoDepth = doc.undo.undoStackLength;

    const action = await new WorkspaceActionRunner(doc).run(
      'Reject percent',
      (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: card.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '50%',
        }),
    );

    expect(action.ok).toBe(true);
    if (!action.ok) throw action.error.cause;
    expect(action.value).toMatchObject({
      ok: false,
      error: { code: 'missing-percentage-basis' },
    });
    expect(graph.getNode(card.id)?.components.transform.width).toBe(100);
    expect(graph.getNode(card.id)?.components.valueSources).toBeUndefined();
    expect(doc.undo.undoStackLength).toBe(undoDepth);
    await doc.destroy();
  });

  it('propagates through the same edit, detaches Height, and keeps token update plus Width undoable', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'sizing-property-source-propagation',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const runner = new WorkspaceActionRunner(doc);
    const card = createTestNode('rect');
    card.id = 'card';
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    const tokenId = parseVariableId('card-size');
    const writeToken = (source: string) =>
      doc.variableStore.setVariable('tokens', tokenId, {
        id: tokenId,
        setId: 'tokens',
        path: 'card.size',
        name: 'card.size',
        type: 'sizing',
        value: { type: 'sizing', source },
      });
    writeToken('4rem');
    await doc.atomic('Add card', () => graph.addNode(card));
    await runner.run('Bind card size', (mutation) => {
      for (const bindingTarget of [
        { kind: 'transform', field: 'width' },
        { kind: 'transform', field: 'height' },
      ] as const) {
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: card.id },
          bindingTarget,
          authoredSource: '{card.size}',
        });
      }
    });

    const detach = await runner.run('Detach Height', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'height' },
        authoredSource: null,
      }),
    );
    expect(detach.ok).toBe(true);
    expect(
      graph.getNode(card.id)?.components.valueSources?.sources[
        'transform:height'
      ],
    ).toBeUndefined();

    await doc.undo.undoAsync();
    expect(
      graph.getNode(card.id)?.components.valueSources?.sources[
        'transform:height'
      ],
    ).toEqual({ source: '{card.size}' });
    await doc.undo.redoAsync();
    expect(
      graph.getNode(card.id)?.components.valueSources?.sources[
        'transform:height'
      ],
    ).toBeUndefined();

    const update = await runner.run('Update card size', (mutation) => {
      mutation.variables().setVariable('tokens', tokenId, {
        id: tokenId,
        setId: 'tokens',
        path: 'card.size',
        name: 'card.size',
        type: 'sizing',
        value: { type: 'sizing', source: '5rem' },
      });
      return propagateValueSources(doc, mutation, new Set(['card.size']));
    });
    expect(update.ok).toBe(true);
    expect(graph.getNode(card.id)?.components.transform).toMatchObject({
      width: 80,
      height: 64,
    });

    await doc.undo.undoAsync();
    expect(doc.variableStore.resolve('card.size')).toMatchObject({
      kind: 'Resolved',
      value: 64,
    });
    expect(graph.getNode(card.id)?.components.transform).toMatchObject({
      width: 64,
      height: 64,
    });
    await doc.undo.redoAsync();
    expect(graph.getNode(card.id)?.components.transform).toMatchObject({
      width: 80,
      height: 64,
    });
    await doc.destroy();
  });

  it('returns the canonical preparation error when a bound Sizing Token disappears', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'sizing-property-source-missing-propagation',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const runner = new WorkspaceActionRunner(doc);
    const card = createTestNode('rect');
    card.id = 'card';
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    const tokenId = parseVariableId('card-size');
    doc.variableStore.setVariable('tokens', tokenId, {
      id: tokenId,
      setId: 'tokens',
      path: 'card.size',
      name: 'card.size',
      type: 'sizing',
      value: { type: 'sizing', source: '4rem' },
    });
    await doc.atomic('Add card', () => graph.addNode(card));
    await runner.run('Bind card size', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
        authoredSource: '{card.size}',
      }),
    );
    expect(doc.valueSourceIndex.getNodesForVariable('card.size')).toEqual([
      { pageId: page.id, nodeId: card.id },
    ]);

    const missing = await runner.run('Remove card size', (mutation) => {
      mutation.variables().removeVariable(tokenId);
      expect(doc.valueSourceIndex.getNodesForVariable('card.size')).toEqual([
        { pageId: page.id, nodeId: card.id },
      ]);
      return propagateValueSources(doc, mutation, new Set(['card.size']));
    });

    expect(missing.ok).toBe(true);
    if (!missing.ok) throw missing.error.cause;
    expect(missing.value).toMatchObject([
      { ok: false, error: { code: 'invalid-source' } },
    ]);
    expect(graph.getNode(card.id)?.components.transform.width).toBe(64);
    expect(
      graph.getNode(card.id)?.components.valueSources?.sources[
        'transform:width'
      ],
    ).toEqual({ source: '{card.size}' });
    await doc.destroy();
  });

  it.each([
    ['number', '2rem'],
    ['dimension', '2em'],
  ] as const)(
    'binds %s to Width through the canonical Workspace operation',
    async (type, source) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: `numeric-width-${type}`,
      });
      const page = doc.getPages()[0]!;
      const card = createTestNode('rect');
      card.id = 'card';
      doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
      const tokenId = parseVariableId(`card-${type}`);
      doc.variableStore.setVariable('tokens', tokenId, {
        id: tokenId,
        setId: 'tokens',
        path: `card.${type}`,
        name: `card.${type}`,
        type,
        value: { type, source },
      });
      await doc.atomic('Add card', () => page.sceneGraph.addNode(card));

      const result = await new WorkspaceActionRunner(doc).run(
        'Bind numeric width',
        (mutation) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: card.id },
            bindingTarget: { kind: 'transform', field: 'width' },
            authoredSource: `{card.${type}}`,
          }),
      );

      expect(result.ok).toBe(true);
      if (!result.ok) throw result.error.cause;
      expect(result.value.ok).toBe(true);
      expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
        32,
      );
      await doc.destroy();
    },
  );

  it('applies target ranges and percent semantics before any Workspace write', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'numeric-target-policy',
    });
    const page = doc.getPages()[0]!;
    const card = createTestNode('rect');
    card.id = 'card';
    const initialCornerRadius = card.components.cornerRadius;
    await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
    const runner = new WorkspaceActionRunner(doc);

    const opacity = await runner.run('Set opacity', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'appearance', field: 'opacity' },
        authoredSource: '40%',
      }),
    );
    const invalidRadius = await runner.run('Reject radius', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'cornerRadius', field: 'all' },
        authoredSource: '-2px',
      }),
    );

    expect(opacity.ok).toBe(true);
    expect(
      page.sceneGraph.getNode(card.id)?.components.appearance.opacity,
    ).toBe(0.4);
    expect(invalidRadius.ok && invalidRadius.value).toMatchObject({
      ok: false,
      error: { code: 'out-of-range' },
    });
    expect(page.sceneGraph.getNode(card.id)?.components.cornerRadius).toEqual(
      initialCornerRadius,
    );
    await doc.destroy();
  });
});
