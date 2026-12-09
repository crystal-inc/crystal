import type { BuiltinEffect } from '@repo/paint';
import { expect, it } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  resolveInstanceTree,
  resolveSceneTarget,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import { setPropertySource } from '../../src/operations/values/setPropertySource';

it.each([false, true])(
  'edits the displayed nested component source across pages (swapped=%s)',
  async (swapped) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `nested-effect-${swapped}`,
    });
    try {
      const source = doc.getPages()[0]!;
      const page = doc.getPage(doc.addPage('Canvas'))!;
      const layerId = componentLayerId('nested');
      function component(id: string, effectKey: string, radius: number) {
        return {
          set: {
            ...createTestNode('frame', {
              componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
            }),
            id,
          },
          variant: {
            ...createTestNode('frame', {
              componentVariant: { coordinates: {} },
              effects: {
                effects: [
                  {
                    referenceId: `sibling-${effectKey}`,
                    type: 'blur',
                    radius: 1,
                    visible: true,
                  },
                  {
                    referenceId: effectKey,
                    type: 'blur',
                    radius,
                    visible: true,
                  },
                ],
              },
              valueSources: {
                sources: {
                  [`effect:sibling-${effectKey}:radius`]: { source: '1' },
                },
              },
            }),
            id: `${id}-v`,
          },
        };
      }
      const original = component('original', 'original-effect', 2);
      const replacement = component('replacement', 'shown-effect', 4);
      const collision = component('original', 'wrong-page-effect', 99);
      const outer = component('outer', 'outer-effect', 1);
      const nested = {
        ...createTestNode('frame', {
          componentLayer: { id: layerId },
          instance: {
            componentSetId: original.set.id,
            variantId: original.variant.id,
          },
          ...(swapped
            ? { componentPropertyRefs: { mainComponent: 'swap' } }
            : {}),
        }),
        id: 'nested-source',
      };
      delete nested.components.effects;
      const instance = {
        ...createTestNode('frame', {
          instance: {
            componentSetId: outer.set.id,
            variantId: outer.variant.id,
          },
        }),
        id: 'instance',
      };
      await doc.atomic('Seed nested component', () => {
        for (const value of [original, replacement, outer]) {
          source.sceneGraph.addNode(value.set);
          source.sceneGraph.addNode(value.variant, value.set.id);
        }
        source.sceneGraph.updateComponent(
          outer.set.id,
          'componentPropertyDefs',
          {
            definitions: [
              {
                id: 'swap',
                name: 'Nested source',
                type: 'instanceSwap',
                defaultValue: replacement.set.id,
              },
            ],
          },
        );
        source.sceneGraph.addNode(nested, outer.variant.id);
        page.sceneGraph.addNode(collision.set);
        page.sceneGraph.addNode(collision.variant, collision.set.id);
        page.sceneGraph.addNode(instance);
        page.sceneGraph.addNode({ ...instance, id: 'peer' });
      });
      doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
      doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
      doc.tokenStore.setToken('tokens', parseTokenId('nested-effect'), {
        name: 'effects.selected',
        path: 'effects.selected',
        type: 'effect',
        value: {
          type: 'effect',
          parts: { type: 'backgroundBlur', radius: '9' },
        },
      });
      doc.undo.stopCapturing();
      const context = {
        pageId: page.id,
        graph: page.sceneGraph,
        components: doc.componentIndex,
      };
      const target = {
        kind: 'instance-layer' as const,
        instanceId: instance.id,
        layerPath: [layerId],
      };
      const selected = resolveInstanceTree({
        ...context,
        instanceId: instance.id,
      })!.layers.find((layer) => layer.layerPath.length === 1)!;
      expect(selected.activeVariant?.id).toBe(
        swapped ? replacement.variant.id : original.variant.id,
      );
      const runner = new WorkspaceActionRunner(doc);
      const result = await runner.run(
        'Bind displayed nested effect',
        (mutation) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: target,
            bindingTarget: {
              kind: 'composite',
              property: 'effect.all',
              effectKey: swapped ? 'shown-effect' : 'original-effect',
            },
            authoredSource: '{effects.selected}',
          }),
      );
      expect(result.ok && result.value.ok, JSON.stringify(result)).toBe(true);
      const edited = resolveSceneTarget({ ...context, target })!.node;
      expect(
        edited.components.valueSources!.sources[
          `effect:sibling-${swapped ? 'shown-effect' : 'original-effect'}:radius`
        ],
      ).toEqual({ source: '1' });
      expect(edited.components.effects!.effects).toEqual([
        {
          referenceId: `sibling-${swapped ? 'shown-effect' : 'original-effect'}`,
          type: 'blur',
          radius: 1,
          visible: true,
        },
        {
          referenceId: swapped ? 'shown-effect' : 'original-effect',
          type: 'backgroundBlur',
          radius: 9,
          visible: true,
        },
      ]);
      expect(
        (
          source.sceneGraph.getNode(original.variant.id)!.components.effects!
            .effects[1]! as BuiltinEffect
        ).radius,
      ).toBe(2);
      expect(
        (
          source.sceneGraph.getNode(replacement.variant.id)!.components.effects!
            .effects[1]! as BuiltinEffect
        ).radius,
      ).toBe(4);
      expect(
        (
          page.sceneGraph.getNode(collision.variant.id)!.components.effects!
            .effects[1]! as BuiltinEffect
        ).radius,
      ).toBe(99);
      expect(
        page.sceneGraph.getNode('peer')!.components.instanceOverrides
          ?.properties ?? [],
      ).toEqual([]);
      await doc.undo.undoAsync();
      expect(
        page.sceneGraph.getNode(instance.id)!.components.instanceOverrides
          ?.properties ?? [],
      ).toEqual([]);
    } finally {
      await doc.destroy();
    }
  },
);
