import { describe, expect, it } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { createTestNode } from '@repo/engine/testing';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import {
  parseTokenId,
  bindingTargetKey,
  parseBindingTargetKey,
} from '@repo/engine/tokens';
import fc from 'fast-check';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { propagateValueSources } from '../../src/operations/values/propagateValueSources';
import { applyEditIntents } from '../../src/operations/applyEditIntents';

type GradientPaint = Extract<
  NonNullable<BaseNode['components']['fills']>['fills'][number]['paint'],
  { type: 'linear-gradient' }
>;

describe('gradient stop color sources', () => {
  it('round-trips stop identities containing delimiters and unicode', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1 }), (stopId) => {
        const target = {
          kind: 'fill',
          fillKey: 'paint',
          field: 'paint',
          stopId,
        } as const;
        expect(parseBindingTargetKey(bindingTargetKey(target))).toEqual(target);
      }),
    );
  });

  it.each(['node', 'instance-layer'] as const)(
    'propagates one aliased %s stop and cleans up changed or removed stops while preserving geometry edits',
    async (kind) => {
      const doc = await WorkspaceTesting.open({
        workspaceId: 'gradient-stop-source',
      });
      try {
        const page = doc.getPages()[0]!;
        const graph = page.sceneGraph;
        const paint: GradientPaint = {
          type: 'linear-gradient',
          angle: 20,
          stops: [
            { id: 'red', position: 0, color: { r: 1, g: 0, b: 0, a: 0.4 } },
            { id: 'blue', position: 1, color: { r: 0, g: 0, b: 1, a: 1 } },
          ],
        };
        const node = createTestNode('rect', {
          fills: {
            fills: [
              { referenceId: 'paint', paint, opacity: 0.6, visible: true },
            ],
          },
        });
        const layerId = componentLayerId('gradient-layer');
        const set = createTestNode('frame', {
          componentSet: { defaultVariantId: 'variant', variantAxes: [] },
        });
        set.id = 'set';
        const variant = createTestNode('frame', {
          componentVariant: { coordinates: {} },
        });
        variant.id = 'variant';
        const instance = createTestNode('frame', {
          instance: { componentSetId: set.id, variantId: variant.id },
          instanceOverrides: { properties: [] },
        });
        node.components.componentLayer = { id: layerId };
        await doc.atomic('Seed', () => {
          if (kind === 'node') graph.addNode(node);
          else {
            graph.addNode(set);
            graph.addNode(variant, set.id);
            graph.addNode(node, variant.id);
            graph.addNode(instance);
          }
        });
        doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
        const baseId = parseTokenId('base');
        const aliasId = parseTokenId('alias');
        const setBase = (source: string) =>
          doc.tokenStore.setToken('tokens', baseId, {
            id: baseId,
            setId: 'tokens',
            path: 'brand.base',
            name: 'brand.base',
            type: 'color',
            value: { type: 'color', source },
          });
        setBase('#00ff00');
        doc.tokenStore.setToken('tokens', aliasId, {
          id: aliasId,
          setId: 'tokens',
          path: 'brand.alias',
          name: 'brand.alias',
          type: 'color',
          value: { type: 'color', source: '{brand.base}' },
        });
        const runner = new WorkspaceActionRunner(doc);
        const target =
          kind === 'node'
            ? ({ kind: 'node', nodeId: node.id } as const)
            : ({
                kind: 'instance-layer',
                instanceId: instance.id,
                layerPath: [layerId],
              } as const);
        const bindingTarget = {
          kind: 'fill',
          fillKey: 'paint',
          field: 'paint',
          stopId: 'red',
        } as const;
        const read = () =>
          resolveSceneTarget({
            pageId: page.id,
            graph,
            components: doc.componentIndex,
            target,
          })!.node.components.fills!.fills[0]!.paint as GradientPaint;
        const bind = () =>
          runner.run('Bind stop', (mutation) =>
            setPropertySource(doc, mutation, {
              pageId: page.id,
              sceneTarget: target,
              bindingTarget,
              authoredSource: '{brand.alias}',
              modifier: { type: 'alpha', value: '0.4', space: 'srgb' },
            }),
          );
        const result = await bind();
        expect(result.ok && result.value.ok).toBe(true);
        expect(read()).toEqual({
          ...paint,
          stops: [
            { ...paint.stops[0]!, color: { r: 0, g: 1, b: 0, a: 0.4 } },
            paint.stops[1]!,
          ],
        });
        const raw = async (next: GradientPaint) => {
          const result = await runner.run('Edit gradient', (mutation) =>
            applyEditIntents(doc, mutation, {
              pageId: page.id,
              intents: [
                {
                  kind: 'update-collection-item',
                  target,
                  collection: 'fills',
                  itemId: 'paint',
                  changes: { paint: next },
                },
              ],
            }),
          );
          expect(result).toMatchObject({ ok: true });
          return result;
        };
        await raw({
          ...read(),
          angle: 90,
          stops: read().stops.map((stop) => ({
            ...stop,
            position: stop.position * 0.8,
          })),
        });
        expect(
          doc.valueSourceIndex.getConsumersForToken('brand.alias'),
        ).toHaveLength(1);
        await runner.run('Propagate', (mutation) => {
          setBase('#ffff00');
          return propagateValueSources(doc, mutation, new Set(['brand.base']));
        });
        expect(read().angle).toBe(90);
        expect(read().stops[0]!.color).toEqual({ r: 1, g: 1, b: 0, a: 0.4 });
        expect(read().stops[1]!.color).toEqual(paint.stops[1]!.color);
        await raw({
          ...read(),
          stops: [
            { ...read().stops[0]!, color: { r: 1, g: 0, b: 1, a: 0.4 } },
            read().stops[1]!,
          ],
        });
        expect(
          doc.valueSourceIndex.getConsumersForToken('brand.alias'),
        ).toHaveLength(0);
        await bind();
        await raw({ ...read(), stops: [read().stops[1]!] });
        expect(
          doc.valueSourceIndex.getConsumersForToken('brand.alias'),
        ).toHaveLength(0);
      } finally {
        await doc.destroy();
      }
    },
  );
});
