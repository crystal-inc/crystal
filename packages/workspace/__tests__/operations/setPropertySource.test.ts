import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { areValueSourcesMaterialized } from '../../src/operations/values/areValueSourcesMaterialized';
import {
  propagateAllValueSources,
  propagateValueSources,
} from '../../src/operations/values/propagateValueSources';

describe('setPropertySource', () => {
  it('fails closed when persisted node data points a Theme Group at another Group Theme', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'cross-group-theme-override',
    });
    try {
      const page = doc.getPages()[0]!;
      const node = createTestNode('rect', {
        themeOverrides: { overrides: { scheme: 'compact' } },
      });
      node.id = 'card';
      const initialWidth = node.components.transform.width;
      page.sceneGraph.addNode(node);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('cross-group-size');
      doc.tokenStore.setToken('tokens', tokenId, {
        id: tokenId,
        setId: 'tokens',
        path: 'card.size',
        name: 'card.size',
        type: 'sizing',
        value: { type: 'sizing', source: '32px' },
      });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createGroup({ id: 'density', name: 'Density' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [{ setId: 'tokens', status: 'disabled' }],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'compact',
        name: 'Compact',
        groupId: 'density',
        sets: [{ setId: 'tokens', status: 'enabled' }],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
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
      expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
        initialWidth,
      );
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
        themeOverrides: { overrides: { scheme: 'dark' } },
      });
      frame.id = 'frame';
      const card = createTestNode('rect');
      card.id = 'card';

      doc.tokenStore.addSet({ id: 'light-set', name: 'Light', tokens: {} });
      doc.tokenStore.addSet({ id: 'dark-set', name: 'Dark', tokens: {} });
      const lightId = parseTokenId('light-size');
      const darkId = parseTokenId('dark-size');
      doc.tokenStore.setToken('light-set', lightId, {
        id: lightId,
        setId: 'light-set',
        path: 'card.size',
        name: 'card.size',
        type: 'sizing',
        value: { type: 'sizing', source: '10px' },
      });
      doc.tokenStore.setToken('dark-set', darkId, {
        id: darkId,
        setId: 'dark-set',
        path: 'card.size',
        name: 'card.size',
        type: 'sizing',
        value: { type: 'sizing', source: '20px' },
      });
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [
          { setId: 'light-set', status: 'enabled' },
          { setId: 'dark-set', status: 'disabled' },
        ],
      });
      doc.tokenThemeStore.createTokenTheme({
        id: 'dark',
        name: 'Dark',
        groupId: 'scheme',
        sets: [
          { setId: 'light-set', status: 'disabled' },
          { setId: 'dark-set', status: 'enabled' },
        ],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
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

      const stored = graph.getNode(card.id)!;
      const bound = [{ node: stored, pageId: page.id }];
      expect(areValueSourcesMaterialized(doc, bound)).toBe(true);
      graph.updateComponent(frame.id, 'themeOverrides', {
        overrides: { scheme: 'light' },
      });
      // Only the ancestor changed. A live geometry read must recheck the
      // child's 20px against its new 10px theme before propagation runs.
      expect(graph.getNode(card.id)).toBe(stored);
      expect(areValueSourcesMaterialized(doc, bound)).toBe(false);
    } finally {
      await doc.destroy();
    }
  });

  /**
   * A Set whose status keeps its Tokens off layers refuses the WHOLE act, not
   * half of it.
   *
   * The half that used to happen is the bug this pins: the value write was
   * refused and the source was recorded anyway, so the Property ended up naming
   * a Token that — by its Set's own status — could drive nothing, and said so
   * in the panel while the paint stayed where it was. A refusal that leaves a
   * trace is worse than either clean answer, because the trace is a claim the
   * document cannot honour.
   *
   * Both statuses are covered here, because from the planner they do not look
   * alike: `reference-only` is refused by name, while a disabled Set is simply
   * absent from the resolution context and comes back as `missing-reference` —
   * the very code a DELETED Token produces, which must still be retained. Only
   * the document can tell those two absences apart.
   */
  it('refuses a direct binding from a Set that withholds its Tokens, writing neither half', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'withheld-set-initial-property-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const cases = [
        {
          setId: 'primitives',
          setName: 'Primitives',
          status: 'reference-only',
          code: 'reference-only',
          path: 'primitive.size',
          nodeId: 'reference-only-card',
        },
        {
          setId: 'retired',
          setName: 'Retired',
          status: 'disabled',
          code: 'missing-reference',
          path: 'retired.size',
          nodeId: 'disabled-card',
        },
      ] as const;

      for (const entry of cases) {
        doc.tokenStore.addSet({
          id: entry.setId,
          name: entry.setName,
          tokens: {},
        });
        const tokenId = parseTokenId(`${entry.setId}-size`);
        doc.tokenStore.setToken(entry.setId, tokenId, {
          id: tokenId,
          setId: entry.setId,
          path: entry.path,
          name: entry.path,
          type: 'sizing',
          value: { type: 'sizing', source: '32px' },
        });
        doc.tokenStore.setTokenSetStatus(entry.setId, entry.status);
        const card = createTestNode('rect');
        card.id = entry.nodeId;
        await doc.atomic('Add card', () => graph.addNode(card));
      }
      const initialWidth = graph.getNode(cases[0].nodeId)!.components.transform
        .width;
      const undoDepth = doc.undo.undoStackLength;

      for (const entry of cases) {
        const address = {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: entry.nodeId },
          bindingTarget: { kind: 'transform', field: 'width' },
        } as const;

        const refused = await runner.run('Bind withheld size', (mutation) =>
          setPropertySource(doc, mutation, {
            ...address,
            authoredSource: `{${entry.path}}`,
          }),
        );

        expect(refused.ok && refused.value, entry.status).toMatchObject({
          ok: false,
          error: {
            code: entry.code,
            // The designer is told which Set, and what its status is. The
            // engine's own wording for the disabled case is "does not exist",
            // which is false where it matters: the chip is in the panel.
            message: `Token '${entry.path}' belongs to '${entry.setName}', a ${entry.status} Set`,
          },
        });
        expect(
          graph.getNode(entry.nodeId)?.components.transform.width,
          entry.status,
        ).toBe(initialWidth);
        expect(
          graph.getNode(entry.nodeId)?.components.valueSources?.sources[
            'transform:width'
          ],
          entry.status,
        ).toBeUndefined();
        // Nothing to diagnose either: a diagnostic addresses a consumer, and
        // the refusal left none.
        expect(
          doc.propertySourceDiagnostics.get(address),
          entry.status,
        ).toBeUndefined();
      }

      // A refused act is not an act: no document write means no undo entry to
      // step back over.
      expect(doc.undo.undoStackLength).toBe(undoDepth);

      // Enabling the Set does not resurrect a binding that was never made —
      // there is nothing indexed to propagate to. The Token is simply
      // applicable now.
      const enabled = await runner.run('Enable primitives', (mutation) => {
        mutation.tokens().setTokenSetStatus('primitives', 'enabled');
        return propagateAllValueSources(doc, mutation);
      });
      expect(enabled.ok && enabled.value).toEqual([]);
      expect(
        graph.getNode('reference-only-card')?.components.transform.width,
      ).toBe(initialWidth);

      const applied = await runner.run('Bind enabled size', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: 'reference-only-card' },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: '{primitive.size}',
        }),
      );
      expect(applied.ok && applied.value.ok).toBe(true);
      expect(
        graph.getNode('reference-only-card')?.components.transform.width,
      ).toBe(32);
    } finally {
      await doc.destroy();
    }
  });

  /**
   * The other side of the same rule: a binding that WAS legal when it was made
   * keeps both halves when its Set is turned off underneath it. Nothing is
   * rewritten — the source is already what a rewrite would have written — and
   * the diagnostic makes the Set's decision queryable rather than silent.
   *
   * Then, pointing that Property at a withheld Token must not disturb it: a
   * refused act cannot replace a working declaration with a broken one, which
   * is the same half-write seen from a Property that already has a source.
   */
  it('keeps a binding whose Set is withheld afterwards, and refuses to overwrite it', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'withheld-set-existing-property-source',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const card = createTestNode('rect');
      card.id = 'card';
      doc.tokenStore.addSet({ id: 'core', name: 'Core', tokens: {} });
      doc.tokenStore.addSet({ id: 'retired', name: 'Retired', tokens: {} });
      const coreId = parseTokenId('core-size');
      doc.tokenStore.setToken('core', coreId, {
        id: coreId,
        setId: 'core',
        path: 'core.size',
        name: 'core.size',
        type: 'sizing',
        value: { type: 'sizing', source: '24px' },
      });
      const retiredId = parseTokenId('retired-size');
      doc.tokenStore.setToken('retired', retiredId, {
        id: retiredId,
        setId: 'retired',
        path: 'retired.size',
        name: 'retired.size',
        type: 'sizing',
        value: { type: 'sizing', source: '48px' },
      });
      doc.tokenStore.setTokenSetStatus('retired', 'disabled');
      await doc.atomic('Add card', () => graph.addNode(card));
      const address = {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
      } as const;

      await runner.run('Bind core size', (mutation) =>
        setPropertySource(doc, mutation, {
          ...address,
          authoredSource: '{core.size}',
        }),
      );
      expect(graph.getNode(card.id)?.components.transform.width).toBe(24);

      const overwritten = await runner.run('Bind retired size', (mutation) =>
        setPropertySource(doc, mutation, {
          ...address,
          authoredSource: '{retired.size}',
        }),
      );

      expect(overwritten.ok && overwritten.value).toMatchObject({
        ok: false,
        error: { code: 'missing-reference' },
      });
      expect(graph.getNode(card.id)?.components.transform.width).toBe(24);
      expect(
        graph.getNode(card.id)?.components.valueSources?.sources[
          'transform:width'
        ],
      ).toEqual({ source: '{core.size}' });
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();

      const withheld = await runner.run('Withhold core', (mutation) => {
        mutation.tokens().setTokenSetStatus('core', 'reference-only');
        return propagateAllValueSources(doc, mutation);
      });

      expect(withheld.ok && withheld.value).toMatchObject([
        { ok: false, error: { code: 'reference-only' } },
      ]);
      expect(graph.getNode(card.id)?.components.transform.width).toBe(24);
      expect(
        graph.getNode(card.id)?.components.valueSources?.sources[
          'transform:width'
        ],
      ).toEqual({ source: '{core.size}' });
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'reference-only',
        consumerAddress: address,
      });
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
      // Both fills carry the same item id, so the two bindings share a key.
      for (const node of [first, second]) {
        node.components.fills = {
          fills: [
            { ...node.components.fills!.fills[0]!, referenceId: 'fill-1' },
          ],
        };
      }
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('brand-token');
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
      doc.tokenStore.setToken('tokens', tokenId, token('#ff0000ff'));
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
        mutation.tokens().setToken('tokens', tokenId, token('#0000ffff'));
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
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    const tokenId = parseTokenId('card-size');
    doc.tokenStore.setToken('tokens', tokenId, {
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
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    const tokenId = parseTokenId('card-size');
    const writeToken = (source: string) =>
      doc.tokenStore.setToken('tokens', tokenId, {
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
      mutation.tokens().setToken('tokens', tokenId, {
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
    expect(doc.tokenStore.resolve('card.size')).toMatchObject({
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
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    const tokenId = parseTokenId('card-size');
    doc.tokenStore.setToken('tokens', tokenId, {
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
    expect(doc.valueSourceIndex.getConsumersForToken('card.size')).toEqual([
      {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
      },
    ]);

    const missing = await runner.run('Remove card size', (mutation) => {
      mutation.tokens().removeToken(tokenId);
      expect(
        doc.valueSourceIndex.getConsumersForToken('card.size'),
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
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId(`card-${type}`);
      doc.tokenStore.setToken('tokens', tokenId, {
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
