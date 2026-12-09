import { describe, expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import {
  propagateAllValueSources,
  propagateValueSources,
  reconcileAllPropertySourceDiagnostics,
} from '../../src/operations/values/propagateValueSources';

describe('Property source diagnostics', () => {
  it('retains the source and last valid value with an exact missing-basis diagnostic', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'property-source-missing-basis-diagnostic',
    });
    try {
      const page = doc.getPages()[0]!;
      const card = createTestNode('rect');
      card.id = 'card';
      await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('card-size');
      const setSize = (source: string) =>
        doc.tokenStore.setToken('tokens', tokenId, {
          id: tokenId,
          setId: 'tokens',
          path: 'card.size',
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source },
        });
      setSize('40px');
      const runner = new WorkspaceActionRunner(doc);
      const address = {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
      } as const;
      await runner.run('Bind card width', (mutation) =>
        setPropertySource(doc, mutation, {
          ...address,
          authoredSource: '{card.size}',
        }),
      );

      const propagated = await runner.run(
        'Invalidate card width',
        (mutation) => {
          setSize('50%');
          return propagateValueSources(doc, mutation, new Set(['card.size']));
        },
      );

      expect(propagated.ok && propagated.value).toMatchObject([
        { ok: false, error: { code: 'missing-basis' } },
      ]);
      expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
        40,
      );
      expect(
        page.sceneGraph.getNode(card.id)?.components.valueSources?.sources[
          'transform:width'
        ],
      ).toEqual({ source: '{card.size}' });
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'missing-basis',
        target: 'geometry.width',
        consumerAddress: address,
      });

      const detached = await runner.run(
        'Detach invalid card width',
        (mutation) =>
          setPropertySource(doc, mutation, {
            ...address,
            authoredSource: null,
          }),
      );
      expect(detached.ok && detached.value.ok).toBe(true);
      expect(doc.valueSourceIndex.getSource(address)).toBeUndefined();
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();

      await doc.undo.undoAsync();
      expect(doc.valueSourceIndex.getSource(address)).toEqual({
        source: '{card.size}',
      });
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'missing-basis',
        consumerAddress: address,
      });
      await doc.undo.redoAsync();
      expect(doc.valueSourceIndex.getSource(address)).toBeUndefined();
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('replaces a diagnostic whose cause is gone by an out-of-date one when the layer keeps an older value', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'property-source-stale-diagnostic',
    });
    try {
      const page = doc.getPages()[0]!;
      const card = createTestNode('rect');
      card.id = 'card';
      await doc.atomic('Add card', () => page.sceneGraph.addNode(card));
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('card-size');
      const setSize = (source: string) =>
        doc.tokenStore.setToken('tokens', tokenId, {
          id: tokenId,
          setId: 'tokens',
          path: 'card.size',
          name: 'card.size',
          type: 'sizing',
          value: { type: 'sizing', source },
        });
      setSize('40px');
      const runner = new WorkspaceActionRunner(doc);
      const address = {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
      } as const;
      await runner.run('Bind card width', (mutation) =>
        setPropertySource(doc, mutation, {
          ...address,
          authoredSource: '{card.size}',
        }),
      );
      await runner.run('Invalidate card width', (mutation) => {
        setSize('50%');
        return propagateValueSources(doc, mutation, new Set(['card.size']));
      });
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'missing-basis',
      });

      // A write outside history (a peer's) fixes the Token without settling the layer.
      doc.writeOutsideHistory(() => setSize('60px'));
      reconcileAllPropertySourceDiagnostics(doc);

      expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
        40,
      );
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'stale-value',
        consumerAddress: address,
      });

      await runner.run('Settle card width', (mutation) =>
        propagateValueSources(doc, mutation, new Set(['card.size'])),
      );
      expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
        60,
      );
      reconcileAllPropertySourceDiagnostics(doc);
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('isolates every required invalid class while committing valid consumers in one undo action', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'property-source-invalid-class-table',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const cases = [
        {
          code: 'missing-reference',
          path: 'invalid.missing',
          type: 'sizing',
          valid: '10px',
          expected: 10,
          bindingTarget: { kind: 'transform', field: 'width' },
        },
        {
          code: 'cycle',
          path: 'invalid.cycle',
          type: 'sizing',
          valid: '11px',
          expected: 11,
          bindingTarget: { kind: 'transform', field: 'width' },
        },
        {
          code: 'incompatible-type',
          path: 'invalid.type',
          type: 'sizing',
          valid: '12px',
          expected: 12,
          bindingTarget: { kind: 'transform', field: 'width' },
        },
        {
          code: 'unsupported-unit',
          path: 'invalid.unit',
          type: 'number',
          valid: '13',
          expected: 13,
          bindingTarget: { kind: 'transform', field: 'rotation' },
        },
        {
          code: 'missing-basis',
          path: 'invalid.basis',
          type: 'sizing',
          valid: '14px',
          expected: 14,
          bindingTarget: { kind: 'transform', field: 'width' },
        },
        {
          code: 'non-finite',
          path: 'invalid.finite',
          type: 'sizing',
          valid: '15px',
          expected: 15,
          bindingTarget: { kind: 'transform', field: 'width' },
        },
        {
          code: 'out-of-range',
          path: 'invalid.range',
          type: 'opacity',
          valid: '0.5',
          expected: 0.5,
          bindingTarget: { kind: 'appearance', field: 'opacity' },
        },
      ] as const;
      const validPath = 'valid.size';
      const validId = parseTokenId('valid-size');
      const setToken = (
        id: ReturnType<typeof parseTokenId>,
        path: string,
        type: 'sizing' | 'number' | 'opacity' | 'color',
        source: string,
      ) =>
        doc.tokenStore.setToken('tokens', id, {
          id,
          setId: 'tokens',
          path,
          name: path,
          type,
          value: { type, source } as never,
        });
      const ids = new Map(
        cases.map((entry) => [entry.path, parseTokenId(entry.path)]),
      );
      for (const entry of cases) {
        setToken(ids.get(entry.path)!, entry.path, entry.type, entry.valid);
        const node = createTestNode('rect');
        node.id = `node-${entry.code}`;
        graph.addNode(node);
      }
      setToken(validId, validPath, 'sizing', '16px');
      const validNode = createTestNode('rect');
      validNode.id = 'node-valid';
      graph.addNode(validNode);
      await runner.run('Bind invalid-class fixtures', (mutation) => {
        for (const entry of cases) {
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: `node-${entry.code}` },
            bindingTarget: entry.bindingTarget,
            authoredSource: `{${entry.path}}`,
          });
        }
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: validNode.id },
          bindingTarget: { kind: 'transform', field: 'width' },
          authoredSource: `{${validPath}}`,
        });
      });
      const undoDepth = doc.undo.undoStackLength;

      const propagated = await runner.run(
        'Propagate mixed valid and invalid consumers',
        (mutation) => {
          mutation.tokens().removeToken(ids.get('invalid.missing')!);
          setToken(
            parseTokenId('cycle-peer'),
            'invalid.cycle.peer',
            'sizing',
            '{invalid.cycle}',
          );
          setToken(
            ids.get('invalid.cycle')!,
            'invalid.cycle',
            'sizing',
            '{invalid.cycle.peer}',
          );
          setToken(
            ids.get('invalid.type')!,
            'invalid.type',
            'color',
            '#ff0000ff',
          );
          setToken(ids.get('invalid.unit')!, 'invalid.unit', 'number', '2rem');
          setToken(ids.get('invalid.basis')!, 'invalid.basis', 'sizing', '50%');
          setToken(
            ids.get('invalid.finite')!,
            'invalid.finite',
            'sizing',
            '1 / 0',
          );
          setToken(ids.get('invalid.range')!, 'invalid.range', 'opacity', '2');
          setToken(validId, validPath, 'sizing', '32px');
          return propagateValueSources(
            doc,
            mutation,
            new Set([...cases.map(({ path }) => path), validPath]),
          );
        },
      );

      expect(propagated.ok).toBe(true);
      if (!propagated.ok) throw propagated.error.cause;
      expect(doc.undo.undoStackLength).toBe(undoDepth + 1);
      expect(
        propagated.value.flatMap((result) =>
          result.ok ? [] : [result.error.code],
        ),
      ).toEqual(expect.arrayContaining(cases.map(({ code }) => code)));
      expect(propagated.value.filter((result) => result.ok)).toHaveLength(1);
      expect(graph.getNode(validNode.id)?.components.transform.width).toBe(32);
      for (const entry of cases) {
        const node = graph.getNode(`node-${entry.code}`)!;
        const address = {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: node.id },
          bindingTarget: entry.bindingTarget,
        } as const;
        const materialized =
          entry.bindingTarget.field === 'opacity'
            ? node.components.appearance.opacity
            : entry.bindingTarget.field === 'rotation'
              ? node.components.transform.rotation
              : node.components.transform.width;
        expect(materialized, entry.code).toBe(entry.expected);
        expect(doc.valueSourceIndex.getSource(address), entry.code).toEqual({
          source: `{${entry.path}}`,
        });
        expect(
          doc.propertySourceDiagnostics.get(address),
          entry.code,
        ).toMatchObject({
          code: entry.code,
          consumerAddress: address,
        });
      }

      const recovered = await runner.run(
        'Recover invalid consumers',
        (mutation) => {
          for (const entry of cases) {
            setToken(ids.get(entry.path)!, entry.path, entry.type, entry.valid);
          }
          return propagateValueSources(
            doc,
            mutation,
            new Set(cases.map(({ path }) => path)),
          );
        },
      );
      expect(recovered.ok && recovered.value.every((result) => result.ok)).toBe(
        true,
      );
      expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
    } finally {
      await doc.destroy();
    }
  });

  it('recovers through Set status, Theme mode, and base-font propagation events', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'property-source-state-event-recovery',
    });
    try {
      const page = doc.getPages()[0]!;
      const card = createTestNode('rect');
      card.id = 'state-card';
      await doc.atomic('Add state card', () => page.sceneGraph.addNode(card));
      const tokenId = parseTokenId('state-size');
      doc.tokenStore.addSet({ id: 'state', name: 'State', tokens: {} });
      doc.tokenStore.setToken('state', tokenId, {
        id: tokenId,
        setId: 'state',
        path: 'state.size',
        name: 'state.size',
        type: 'sizing',
        value: { type: 'sizing', source: '2rem' },
      });
      const address = {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: card.id },
        bindingTarget: { kind: 'transform', field: 'width' },
      } as const;
      const runner = new WorkspaceActionRunner(doc);
      await runner.run('Bind state card', (mutation) =>
        setPropertySource(doc, mutation, {
          ...address,
          authoredSource: '{state.size}',
        }),
      );

      await runner.run('Change base font', (mutation) => {
        mutation.tokens().setBaseFontSize(20);
        return propagateAllValueSources(doc, mutation);
      });
      expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
        40,
      );

      doc.tokenStore.addTokenTheme({
        id: 'reference-theme',
        name: 'Reference',
        groupId: 'theme',
        sets: [{ setId: 'state', status: 'reference-only' }],
      });
      doc.tokenStore.addTokenTheme({
        id: 'enabled-theme',
        name: 'Enabled',
        groupId: 'theme',
        sets: [{ setId: 'state', status: 'enabled' }],
      });
      doc.tokenStore.addTokenThemeGroup({
        id: 'theme',
        name: 'Theme',
        themeIds: ['reference-theme', 'enabled-theme'],
      });
      const invalid = await runner.run('Select reference Theme', (mutation) => {
        mutation.tokens().setActiveTokenTheme('theme', 'reference-theme');
        return propagateAllValueSources(doc, mutation);
      });
      expect(invalid.ok && invalid.value).toMatchObject([
        { ok: false, error: { code: 'reference-only' } },
      ]);
      expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
        40,
      );
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'reference-only',
        consumerAddress: address,
      });

      const recovered = await runner.run('Select enabled Theme', (mutation) => {
        mutation.tokens().setActiveTokenTheme('theme', 'enabled-theme');
        return propagateAllValueSources(doc, mutation);
      });
      expect(recovered.ok && recovered.value).toMatchObject([{ ok: true }]);
      expect(doc.propertySourceDiagnostics.get(address)).toBeUndefined();
      expect(page.sceneGraph.getNode(card.id)?.components.transform.width).toBe(
        40,
      );
    } finally {
      await doc.destroy();
    }
  });
});
