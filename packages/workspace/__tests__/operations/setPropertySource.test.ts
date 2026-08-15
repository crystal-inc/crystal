import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { readPlainText, setPlainTextOnYFragment } from '@repo/engine/nodes';
import { parseVariableId } from '@repo/engine/variables';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import {
  propagateAllValueSources,
  propagateValueSources,
} from '../../src/operations/values/propagateValueSources';

describe('setPropertySource', () => {
  it('fails closed when persisted node data points a Theme Group at another Group Theme', async () => {
    const doc = await WorkspaceTesting.open({ workspaceId: 'cross-group-theme-override' });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect', {
        variableModeOverrides: { overrides: { scheme: 'compact' } },
      });
      node.id = 'card';
      const initialWidth = node.components.transform.width;
      page.sceneGraph.addNode(node);
      doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
      const tokenId = parseVariableId('cross-group-size');
      doc.variableStore.setVariable('tokens', tokenId, {
        id: tokenId, setId: 'tokens', path: 'card.size', name: 'card.size',
        type: 'sizing', value: { type: 'sizing', source: '32px' },
      });
      doc.themeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.themeStore.createGroup({ id: 'density', name: 'Density' });
      doc.themeStore.createTheme({
        id: 'light', name: 'Light', groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'disabled' }],
      });
      doc.themeStore.createTheme({
        id: 'compact', name: 'Compact', groupId: 'density',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      doc.themeStore.selectTheme('scheme', 'light');
      const runner = new WorkspaceActionRunner(doc);

      const result = await runner.run('Reject corrupt override', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '{card.size}',
        }),
      );

      expect(result.ok && result.value).toMatchObject({
        ok: false,
        error: { code: 'missing-reference' },
      });
      expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(initialWidth);
    } finally {
      await doc.destroy();
    }
  });

  it('uses the same nearest node Theme snapshot for initial binding and propagation', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'node-theme-initial-propagation-parity',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const frame = createTestNode('frame', {
        variableModeOverrides: { overrides: { scheme: 'dark' } },
      });
      frame.id = 'frame';
      const card = createTestNode('rect');
      card.id = 'card';

      doc.variableStore.addSet({ id: 'light-set', name: 'Light', variables: {} });
      doc.variableStore.addSet({ id: 'dark-set', name: 'Dark', variables: {} });
      const lightId = parseVariableId('light-size');
      const darkId = parseVariableId('dark-size');
      doc.variableStore.setVariable('light-set', lightId, {
        id: lightId,
        setId: 'light-set',
        path: 'card.size',
        name: 'card.size',
        type: 'sizing',
        value: { type: 'sizing', source: '10px' },
      });
      doc.variableStore.setVariable('dark-set', darkId, {
        id: darkId,
        setId: 'dark-set',
        path: 'card.size',
        name: 'card.size',
        type: 'sizing',
        value: { type: 'sizing', source: '20px' },
      });
      doc.themeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.themeStore.createTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [
          { setId: 'light-set', status: 'enabled' },
          { setId: 'dark-set', status: 'disabled' },
        ],
      });
      doc.themeStore.createTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [
          { setId: 'light-set', status: 'disabled' },
          { setId: 'dark-set', status: 'enabled' },
        ],
      });
      doc.themeStore.selectTheme('scheme', 'light');
      await doc.atomic('Add themed card', () => {
        graph.addNode(frame);
        graph.addNode(card, frame.id);
      });

      const initial = await runner.run('Bind themed card', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: card.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '{card.size}',
        }),
      );

      expect(initial.ok && initial.value.ok).toBe(true);
      expect(graph.getNode(card.id)?.components.transform.width).toBe(20);

      const propagated = await runner.run('Reapply themed card', (mutation) =>
        propagateAllValueSources(doc, mutation),
      );

      expect(propagated.ok && propagated.value).toMatchObject([
        { ok: false, error: { code: 'no-op' } },
      ]);
      expect(graph.getNode(card.id)?.components.transform.width).toBe(20);
    } finally {
      await doc.destroy();
    }
  });

  it('rejects direct binding from a Reference-only Set and recovers when enabled', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'reference-only-initial-property-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const card = createTestNode('rect');
      card.id = 'card';
      const initialWidth = card.components.transform.width;
      doc.variableStore.addSet({
        id: 'primitives',
        name: 'Primitives',
        variables: {},
      });
      const tokenId = parseVariableId('primitive-size');
      doc.variableStore.setVariable('primitives', tokenId, {
        id: tokenId,
        setId: 'primitives',
        path: 'primitive.size',
        name: 'primitive.size',
        type: 'sizing',
        value: { type: 'sizing', source: '32px' },
      });
      doc.variableStore.setTokenSetStatus('primitives', 'reference-only');
      await doc.atomic('Add card', () => graph.addNode(card));

      const rejected = await runner.run(
        'Bind Reference-only size',
        (mutation) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: card.id },
            bindingTarget: { kind: 'transform', field: 'width' },
            authoredSource: '{primitive.size}',
          }),
      );

      expect(rejected.ok && rejected.value).toMatchObject({
        ok: false,
        error: { code: 'reference-only' },
      });
      expect(graph.getNode(card.id)?.components.transform.width).toBe(
        initialWidth,
      );
      expect(
        graph.getNode(card.id)?.components.valueSources?.sources[
          'transform:width'
        ],
      ).toEqual({ source: '{primitive.size}' });

      const recovered = await runner.run('Enable primitives', (mutation) => {
        mutation.variables().setTokenSetStatus('primitives', 'enabled');
        return propagateAllValueSources(doc, mutation);
      });

      expect(recovered.ok && recovered.value).toMatchObject([{ ok: true }]);
      expect(graph.getNode(card.id)?.components.transform.width).toBe(32);
    } finally {
      await doc.destroy();
    }
  });

  it('keeps Color initial apply and propagation identical with Token and Property modifiers', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'atomic-color-modifier-propagation',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const first = createTestNode('rect');
      first.id = 'first';
      const second = createTestNode('rect');
      second.id = 'second';
      doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
      const tokenId = parseVariableId('brand-token');
      const token = (source: string) => ({
        id: tokenId,
        setId: 'tokens',
        path: 'brand.value',
        name: 'brand.value',
        type: 'color' as const,
        value: {
          type: 'color' as const,
          source,
          modifier: {
            type: 'alpha' as const,
            value: '0.4',
            space: 'srgb' as const,
          },
        },
      });
      const propertyModifier = {
        type: 'lighten' as const,
        value: '0.1',
        space: 'lch' as const,
      };
      doc.variableStore.setVariable('tokens', tokenId, token('#ff0000ff'));
      await doc.atomic('Add color targets', () => {
        graph.addNode(first);
        graph.addNode(second);
      });

      await runner.run('Bind first color', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: first.id },
          bindingTarget: {
            kind: 'fill',
            fillKey: 'fill-1',
            field: 'paint',
            itemIndex: 0,
          },
          authoredSource: '{brand.value}',
          modifier: propertyModifier,
        }),
      );
      const propagated = await runner.run('Update brand color', (mutation) => {
        mutation.variables().setVariable('tokens', tokenId, token('#0000ffff'));
        return propagateValueSources(doc, mutation, new Set(['brand.value']));
      });
      const fresh = await runner.run('Bind second color', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: second.id },
          bindingTarget: {
            kind: 'fill',
            fillKey: 'fill-1',
            field: 'paint',
            itemIndex: 0,
          },
          authoredSource: '{brand.value}',
          modifier: propertyModifier,
        }),
      );

      expect(propagated.ok && propagated.value).toMatchObject([{ ok: true }]);
      expect(fresh.ok && fresh.value.ok).toBe(true);
      expect(
        graph.getNode(first.id)?.components.fills?.fills[0]?.paint,
      ).toEqual(graph.getNode(second.id)?.components.fills?.fills[0]?.paint);
      expect(
        graph.getNode(first.id)?.components.valueSources?.sources[
          'fill:fill-1:paint'
        ],
      ).toEqual({ source: '{brand.value}', modifier: propertyModifier });
    } finally {
      await doc.destroy();
    }
  });

  it('owns direct text content through bind, propagation, detach, undo, and redo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'atomic-string-content-lifecycle',
    });
    const page = doc.getPages()[0]!;
    const graph = page.sceneGraph;
    const runner = new WorkspaceActionRunner(doc);
    const text = createTestNode('text');
    text.id = 'copy';
    setPlainTextOnYFragment(text.components.text!.doc, 'Before');
    doc.variableStore.addSet({ id: 'tokens', name: 'Tokens', variables: {} });
    const tokenId = parseVariableId('copy-token');
    doc.variableStore.setVariable('tokens', tokenId, {
      id: tokenId,
      setId: 'tokens',
      path: 'copy.value',
      name: 'copy.value',
      type: 'string',
      value: { type: 'string', source: 'First' },
    });
    await doc.atomic('Add text', () => graph.addNode(text));

    const bind = await runner.run('Bind copy', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: text.id },
        bindingTarget: { kind: 'text', field: 'content' },
        authoredSource: '{copy.value}',
      }),
    );
    expect(bind.ok && bind.value.ok).toBe(true);
    expect(readPlainText(graph.getNode(text.id)?.components.text?.doc)).toBe(
      'First',
    );
    expect(
      graph.getNode(text.id)?.components.valueSources?.sources['text:content'],
    ).toEqual({
      source: '{copy.value}',
    });

    const update = await runner.run('Update copy', (mutation) => {
      mutation.variables().setVariable('tokens', tokenId, {
        id: tokenId,
        setId: 'tokens',
        path: 'copy.value',
        name: 'copy.value',
        type: 'string',
        value: { type: 'string', source: 'Second' },
      });
      return propagateValueSources(doc, mutation, new Set(['copy.value']));
    });
    expect(update.ok && update.value).toMatchObject([{ ok: true }]);
    expect(readPlainText(graph.getNode(text.id)?.components.text?.doc)).toBe(
      'Second',
    );

    const detach = await runner.run('Detach copy', (mutation) =>
      setPropertySource(doc, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: text.id },
        bindingTarget: { kind: 'text', field: 'content' },
        authoredSource: null,
      }),
    );
    expect(detach.ok && detach.value.ok).toBe(true);
    expect(graph.getNode(text.id)?.components.valueSources).toBeUndefined();
    await doc.undo.undoAsync();
    expect(
      graph.getNode(text.id)?.components.valueSources?.sources['text:content'],
    ).toEqual({
      source: '{copy.value}',
    });
    await doc.undo.redoAsync();
    expect(graph.getNode(text.id)?.components.valueSources).toBeUndefined();
    await doc.destroy();
  });

  it('returns a structured no-op failure without creating an undo entry', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'property-source-no-op',
    });
    try {
      const page = doc.getPages()[0]!;
      const card = createTestNode('rect');
      card.id = 'card';
      await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Set visibility', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: card.id },
          bindingTarget: { kind: 'appearance-visibility' },
          authoredSource: 'false',
        }),
      );
      const undoDepth = doc.undo.undoStackLength;

      const repeated = await runner.run('Repeat visibility', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: card.id },
          bindingTarget: { kind: 'appearance-visibility' },
          authoredSource: 'false',
        }),
      );

      expect(repeated.ok && repeated.value).toMatchObject({
        ok: false,
        error: { code: 'no-op' },
      });
      expect(doc.undo.undoStackLength).toBe(undoDepth);
    } finally {
      await doc.destroy();
    }
  });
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

  it('retains an invalid raw-percent binding without changing its materialized value', async () => {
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
      error: { code: 'missing-basis' },
    });
    expect(graph.getNode(card.id)?.components.transform.width).toBe(100);
    expect(graph.getNode(card.id)?.components.valueSources?.sources).toEqual({
      'transform:width': { source: '50%' },
    });
    expect(
      doc.propertySourceDiagnostics.get({
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
      }),
    ).toMatchObject({ code: 'missing-basis' });
    expect(doc.undo.undoStackLength).toBe(undoDepth + 1);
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
    expect(doc.valueSourceIndex.getConsumersForVariable('card.size')).toEqual([
      {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
      },
    ]);

    const missing = await runner.run('Remove card size', (mutation) => {
      mutation.variables().removeVariable(tokenId);
      expect(
        doc.valueSourceIndex.getConsumersForVariable('card.size'),
      ).toHaveLength(1);
      return propagateValueSources(doc, mutation, new Set(['card.size']));
    });

    expect(missing.ok).toBe(true);
    if (!missing.ok) throw missing.error.cause;
    expect(missing.value).toMatchObject([
      { ok: false, error: { code: 'missing-reference' } },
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
