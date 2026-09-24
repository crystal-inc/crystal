import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { setPlainTextOnYFragment } from '@repo/engine/nodes';
import { parseTokenId } from '@repo/engine/tokens';
import { uniformValue } from '@repo/shared';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../src/mutations';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';

describe('setPropertySource composite lifecycle', () => {
  it('applies and propagates every Box Shadow with stable identity and one-step undo', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'composite-shadows',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const rect = createTestNode('rect', {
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
      rect.id = 'card';
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const tokenId = parseTokenId('shadow-token');
      const shadow = (blur: string, secondX: string) => ({
        id: tokenId,
        setId: 'tokens',
        path: 'shadow.card',
        name: 'shadow.card',
        type: 'shadow' as const,
        value: {
          type: 'shadow' as const,
          parts: [
            {
              type: 'innerShadow' as const,
              color: '#ff000080',
              x: '1',
              y: '2',
              blur,
              spread: '-1',
              blendMode: 'multiply',
            },
            {
              type: 'dropShadow' as const,
              color: '#0000ffff',
              x: secondX,
              y: '5',
              blur: '6',
              spread: '0',
            },
          ],
        },
      });
      doc.tokenStore.setToken('tokens', tokenId, shadow('3', '4'));
      await doc.atomic('Add card', () => graph.addNode(rect));

      const applied = await runner.run('Apply shadows', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: rect.id },
          bindingTarget: {
            kind: 'composite',
            property: 'effect.boxShadow',
          },
          authoredSource: '{shadow.card}',
        }),
      );
      expect(applied.ok && applied.value.ok).toBe(true);
      const afterApply = graph.getNode(rect.id)!.components.effects!.effects;
      expect(afterApply).toHaveLength(2);
      expect(afterApply.map(({ referenceId }) => referenceId)).toEqual([
        'shadow-a',
        expect.any(String),
      ]);
      const secondId = afterApply[1]!.referenceId;
      expect(afterApply[0]).toMatchObject({
        type: 'innerShadow',
        radius: 3,
        blendMode: 'multiply',
      });
      const getAllConsumers = vi.spyOn(doc.valueSourceIndex, 'getAllConsumers');

      const updated = await runner.run('Update shadows', (mutation) => {
        mutation.tokens().setToken('tokens', tokenId, shadow('9', '12'));
        return propagateValueSources(doc, mutation, new Set(['shadow.card']));
      });
      expect(updated.ok).toBe(true);
      expect(getAllConsumers).not.toHaveBeenCalled();
      expect(graph.getNode(rect.id)!.components.effects!.effects).toMatchObject(
        [
          { referenceId: 'shadow-a', radius: 9 },
          { referenceId: secondId, offset: { x: 12, y: 5 } },
        ],
      );
      expect(
        doc.valueSourceIndex.getConsumersForToken('shadow.card'),
      ).toHaveLength(13);

      const reduced = await runner.run('Reduce shadows', (mutation) => {
        mutation.tokens().setToken('tokens', tokenId, {
          ...shadow('9', '12'),
          value: {
            type: 'shadow',
            parts: [
              {
                type: 'dropShadow',
                color: '#00ff00ff',
                x: '7',
                y: '8',
                blur: '10',
                spread: '1',
              },
            ],
          },
        });
        return propagateValueSources(doc, mutation, new Set(['shadow.card']));
      });
      expect(reduced.ok).toBe(true);
      if (reduced.ok) expect(reduced.value).not.toEqual([]);
      expect(graph.getNode(rect.id)!.components.effects!.effects).toMatchObject(
        [{ referenceId: 'shadow-a', radius: 10, offset: { x: 7, y: 8 } }],
      );
      const reducedSources = graph.getNode(rect.id)!.components.valueSources!
        .sources;
      expect(reducedSources['effect:shadow-a:blendMode']).toBeUndefined();
      expect(reducedSources[`effect:${secondId}:color`]).toBeUndefined();

      await doc.undo.undoAsync();
      expect(graph.getNode(rect.id)!.components.effects!.effects).toMatchObject(
        [
          { referenceId: 'shadow-a', radius: 9 },
          { referenceId: secondId, offset: { x: 12, y: 5 } },
        ],
      );
      await doc.undo.undoAsync();
      expect(graph.getNode(rect.id)!.components.effects!.effects).toMatchObject(
        [
          { referenceId: 'shadow-a', radius: 3 },
          { referenceId: secondId, offset: { x: 4, y: 5 } },
        ],
      );
    } finally {
      await doc.destroy();
    }
  });

  it('retains a composite binding and reports missing-reference when its Token is deleted', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'composite-deleted-token-diagnostic',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const rect = createTestNode('rect', {
        strokes: {
          strokes: [
            {
              referenceId: 'outline',
              paint: {
                type: 'solid',
                color: { r: 0, g: 0, b: 0, a: 1 },
              },
              weight: uniformValue(1),
              opacity: 1,
              position: 'center',
              visible: true,
              dashPattern: [],
              dashCap: 'butt',
            },
          ],
        },
      });
      rect.id = 'card';
      const tokenId = parseTokenId('border-deleted');
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenStore.setToken('tokens', tokenId, {
        id: tokenId,
        setId: 'tokens',
        path: 'border.deleted',
        name: 'border.deleted',
        type: 'stroke',
        value: {
          type: 'stroke',
          parts: { color: '#ff0000ff', width: '3', style: 'solid' },
        },
      });
      await doc.atomic('Add card', () => graph.addNode(rect));
      const materializedTargets: string[] = [];
      await runner.run('Bind border', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: rect.id },
          bindingTarget: { kind: 'composite', property: 'border.all' },
          authoredSource: '{border.deleted}',
        }, {
          onConsumersResolved: (_pageId, _graph, consumers) => {
            materializedTargets.push(
              ...consumers.map(({ bindingTarget }) =>
                bindingTarget.kind === 'stroke'
                  ? bindingTarget.field
                  : bindingTarget.kind,
              ),
            );
          },
        }),
      );
      expect(materializedTargets).toEqual(['paint', 'width', 'style']);

      const result = await runner.run('Delete border Token', (mutation) => {
        mutation.tokens().removeToken(tokenId);
        return propagateValueSources(
          doc,
          mutation,
          new Set(['border.deleted']),
        );
      });
      expect(result.ok && result.value).toMatchObject([
        { ok: false, error: { code: 'missing-reference' } },
      ]);
      expect(
        graph.getNode(rect.id)!.components.strokes!.strokes[0]!.weight,
      ).toEqual(uniformValue(3));
      const address = {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: rect.id },
        bindingTarget: {
          kind: 'stroke',
          strokeKey: 'outline',
          field: 'width',
        },
      } as const;
      expect(doc.valueSourceIndex.getSource(address)).toMatchObject({
        source: '{border.deleted}',
        subField: 'width',
      });
      expect(doc.propertySourceDiagnostics.get(address)).toMatchObject({
        code: 'missing-reference',
        consumerAddress: address,
      });
    } finally {
      await doc.destroy();
    }
  });

  it('applies Typography authored optionals only and Border style in complete plans', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'composite-text-border',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const text = createTestNode('text');
      text.id = 'headline';
      setPlainTextOnYFragment(text.components.text!.doc, 'Headline');
      const rect = createTestNode('rect', {
        strokes: {
          strokes: [
            {
              referenceId: 'outline',
              paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
              weight: uniformValue(1),
              opacity: 1,
              position: 'center',
              visible: true,
              dashPattern: [8, 4],
              dashCap: 'butt',
            },
          ],
        },
      });
      rect.id = 'card';
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const typographyId = parseTokenId('type-token');
      doc.tokenStore.setToken('tokens', typographyId, {
        id: typographyId,
        setId: 'tokens',
        path: 'type.heading',
        name: 'type.heading',
        type: 'typography',
        value: {
          type: 'typography',
          parts: {
            fontFamily: 'Inter',
            fontSize: '1rem',
            fontWeight: '700',
            lineHeight: '125%',
            letterSpacing: '0.05em',
            paragraphIndent: '-0.5rem',
          },
        },
      });
      const borderId = parseTokenId('border-token');
      doc.tokenStore.setToken('tokens', borderId, {
        id: borderId,
        setId: 'tokens',
        path: 'border.card',
        name: 'border.card',
        type: 'stroke',
        value: {
          type: 'stroke',
          parts: { color: '#ff0000ff', width: '3', style: 'solid' },
        },
      });
      await doc.atomic('Add targets', () => {
        graph.addNode(text);
        graph.addNode(rect);
      });

      const result = await runner.run('Apply composites', (mutation) => ({
        typography: setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: text.id },
          bindingTarget: { kind: 'composite', property: 'text.typography' },
          authoredSource: '{type.heading}',
        }),
        border: setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: rect.id },
          bindingTarget: { kind: 'composite', property: 'border.all' },
          authoredSource: '{border.card}',
        }),
      }));
      if (!result.ok) throw result.error.cause;
      expect(result).toMatchObject({
        ok: true,
        value: { typography: { ok: true }, border: { ok: true } },
      });
      const textSources = graph.getNode(text.id)!.components.valueSources!
        .sources;
      expect(Object.keys(textSources).sort()).toEqual(
        [
          'text:fontFamily',
          'text:fontSize',
          'text:fontWeight',
          'text:letterSpacing',
          'text:lineHeight',
          'text:paragraphIndent',
        ].sort(),
      );
      expect(textSources['text:paragraphSpacing']).toBeUndefined();
      expect(
        graph.getNode(rect.id)!.components.strokes!.strokes[0],
      ).toMatchObject({
        paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
        weight: uniformValue(3),
        dashPattern: [],
        dashCap: 'butt',
      });
      expect(
        graph.getNode(rect.id)!.components.valueSources!.sources[
          'stroke:outline:style'
        ],
      ).toEqual({ source: '{border.card}', subField: 'style' });

      const updatedTypography = await runner.run(
        'Remove optional Typography part',
        (mutation) => {
          mutation.tokens().setToken('tokens', typographyId, {
            id: typographyId,
            setId: 'tokens',
            path: 'type.heading',
            name: 'type.heading',
            type: 'typography',
            value: {
              type: 'typography',
              parts: {
                fontFamily: 'Inter',
                fontSize: '1rem',
                fontWeight: '700',
                lineHeight: '125%',
                letterSpacing: '0.05em',
              },
            },
          });
          return propagateValueSources(
            doc,
            mutation,
            new Set(['type.heading']),
          );
        },
      );
      expect(updatedTypography.ok).toBe(true);
      expect(
        graph.getNode(text.id)!.components.valueSources!.sources[
          'text:paragraphIndent'
        ],
      ).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });

  it('writes nothing and creates no undo entry when one required composite part is invalid', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'composite-invalid',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const rect = createTestNode('rect', {
        strokes: {
          strokes: [
            {
              referenceId: 'outline',
              paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
              weight: uniformValue(1),
              opacity: 1,
              position: 'center',
              visible: true,
            },
          ],
        },
      });
      rect.id = 'card';
      await doc.atomic('Add card', () => graph.addNode(rect));
      const before = structuredClone(graph.getNode(rect.id));
      const undoDepth = doc.undo.undoStackLength;

      const result = await new WorkspaceActionRunner(doc).run(
        'Reject border',
        (mutation) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: rect.id },
            bindingTarget: { kind: 'composite', property: 'border.all' },
            authoredSource: '{border.invalid}',
            tokenSnapshot: {
              values: new Map([
                [
                  'border.invalid',
                  {
                    type: 'stroke',
                    parts: {
                      color: '{missing.color}',
                      width: '8',
                      style: 'dashed',
                    },
                  },
                ],
              ]),
              enabledPaths: new Set(['border.invalid']),
            },
          }),
      );

      expect(result.ok && result.value).toMatchObject({
        ok: false,
        error: { code: 'missing-reference', propertyTarget: 'border.all' },
      });
      expect(graph.getNode(rect.id)).toEqual(before);
      expect(doc.undo.undoStackLength).toBe(undoDepth);
    } finally {
      await doc.destroy();
    }
  });

  it('keeps reference-only composite and Color modifier results identical after propagation', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'composite-parity',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const shadowNode = (id: string, shadowId: string) => {
        const node = createTestNode('rect', {
          effects: {
            effects: [
              {
                referenceId: shadowId,
                type: 'dropShadow',
                color: { r: 0, g: 0, b: 0, a: 1 },
                offset: { x: 0, y: 0 },
                radius: 0,
                spread: 0,
                visible: true,
              },
            ],
          },
        });
        node.id = id;
        return node;
      };
      const existing = shadowNode('existing', 'existing-shadow');
      const fresh = shadowNode('fresh', 'fresh-shadow');
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      const colorId = parseTokenId('shadow-color');
      const shadowId = parseTokenId('shadow-base');
      const aliasId = parseTokenId('shadow-alias');
      doc.tokenStore.setToken('tokens', colorId, {
        id: colorId,
        setId: 'tokens',
        path: 'shadow.color',
        name: 'shadow.color',
        type: 'color',
        value: {
          type: 'color',
          source: '#336699ff',
          modifier: { type: 'alpha', value: '0.5', space: 'srgb' },
        },
      });
      doc.tokenStore.setToken('tokens', shadowId, {
        id: shadowId,
        setId: 'tokens',
        path: 'shadow.base',
        name: 'shadow.base',
        type: 'shadow',
        value: {
          type: 'shadow',
          parts: {
            type: 'dropShadow',
            color: '{shadow.color}',
            x: '1',
            y: '2',
            blur: '3',
            spread: '0',
          },
        },
      });
      doc.tokenStore.setToken('tokens', aliasId, {
        id: aliasId,
        setId: 'tokens',
        path: 'shadow.alias',
        name: 'shadow.alias',
        type: 'shadow',
        value: { type: 'shadow', source: '{shadow.base}' },
      });
      await doc.atomic('Add parity targets', () => {
        graph.addNode(existing);
        graph.addNode(fresh);
      });
      const modifier = {
        type: 'alpha' as const,
        value: '0.4',
        space: 'srgb' as const,
      };
      const applyTo = (mutation: WorkspaceMutationContext, nodeId: string) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId },
          bindingTarget: { kind: 'composite', property: 'effect.boxShadow' },
          authoredSource: '{shadow.alias}',
          modifier,
        });

      const initial = await runner.run('Apply alias shadow', (mutation) =>
        applyTo(mutation, existing.id),
      );
      expect(initial.ok && initial.value.ok).toBe(true);
      expect(
        graph.getNode(existing.id)!.components.effects!.effects[0]!.color!.a,
      ).toBeCloseTo(0.4);

      const propagated = await runner.run('Update nested Color', (mutation) => {
        mutation.tokens().setToken('tokens', colorId, {
          id: colorId,
          setId: 'tokens',
          path: 'shadow.color',
          name: 'shadow.color',
          type: 'color',
          value: {
            type: 'color',
            source: '#ff0000ff',
            modifier: { type: 'alpha', value: '0.75', space: 'srgb' },
          },
        });
        return propagateValueSources(doc, mutation, new Set(['shadow.color']));
      });
      expect(propagated.ok).toBe(true);
      const freshApply = await runner.run(
        'Fresh apply after update',
        (mutation) => applyTo(mutation, fresh.id),
      );
      expect(freshApply.ok && freshApply.value.ok).toBe(true);

      const withoutId = <T extends { readonly referenceId?: string }>({
        referenceId: _referenceId,
        ...effect
      }: T) => effect;
      expect(
        graph.getNode(existing.id)!.components.effects!.effects.map(withoutId),
      ).toEqual(
        graph.getNode(fresh.id)!.components.effects!.effects.map(withoutId),
      );
      expect(
        graph.getNode(existing.id)!.components.valueSources!.sources[
          'effect:existing-shadow:color'
        ],
      ).toMatchObject({ source: '{shadow.alias}', modifier });
    } finally {
      await doc.destroy();
    }
  });

  it('clears orphan composite bindings after their shadow target is removed', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'composite-orphan-clear',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const runner = new WorkspaceActionRunner(doc);
      const rect = createTestNode('rect', {
        effects: {
          effects: [
            {
              referenceId: 'orphan-shadow',
              type: 'dropShadow',
              color: { r: 0, g: 0, b: 0, a: 1 },
              offset: { x: 0, y: 1 },
              radius: 2,
              spread: 0,
              visible: true,
            },
          ],
        },
      });
      rect.id = 'orphan-card';
      await doc.atomic('Add orphan target', () => graph.addNode(rect));

      const applied = await runner.run('Apply orphan shadow', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: rect.id },
          bindingTarget: {
            kind: 'composite',
            property: 'effect.boxShadow',
          },
          authoredSource: '{shadow.orphan}',
          tokenSnapshot: {
            values: new Map([
              [
                'shadow.orphan',
                {
                  type: 'shadow',
                  parts: {
                    type: 'dropShadow',
                    color: '#000000ff',
                    x: '0',
                    y: '1',
                    blur: '2',
                    spread: '0',
                  },
                },
              ],
            ]),
            enabledPaths: new Set(['shadow.orphan']),
          },
        }),
      );
      expect(applied.ok && applied.value.ok).toBe(true);

      await doc.atomic('Remove bound shadow target', () =>
        graph.replaceCollectionItems(rect.id, 'effects', []),
      );
      expect(
        graph.getNode(rect.id)!.components.valueSources?.sources[
          'effect:orphan-shadow:color'
        ],
      ).toBeDefined();

      const cleared = await runner.run('Clear orphan shadow', (mutation) =>
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: rect.id },
          bindingTarget: {
            kind: 'composite',
            property: 'effect.boxShadow',
          },
          authoredSource: null,
        }),
      );
      expect(cleared.ok && cleared.value.ok).toBe(true);
      expect(graph.getNode(rect.id)!.components.valueSources).toBeUndefined();
      expect(
        doc.valueSourceIndex.getConsumersForToken('shadow.orphan'),
      ).toEqual([]);

      await doc.undo.undoAsync();
      expect(
        graph.getNode(rect.id)!.components.valueSources?.sources[
          'effect:orphan-shadow:color'
        ],
      ).toBeDefined();
    } finally {
      await doc.destroy();
    }
  });
});
