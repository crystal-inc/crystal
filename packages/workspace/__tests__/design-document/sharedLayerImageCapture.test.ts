import { expect, it } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { componentLayerId, resolveInstanceTree } from '@repo/engine/scene';
import { computeImageHash } from '@repo/shared';
import { WorkspaceDoc } from '../../src';

it.each(['yjs', 'compact'] as const)(
  'captures the paint used by any shared nested layer on %s',
  async (backend) => {
    const bytes = new Uint8Array([1, 2, 3]);
    const hash = computeImageHash(bytes);
    const stored = new Map<string, Uint8Array>();
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'shared-layer',
      backend,
      imageStore: {
        put: (key, body) => {
          stored.set(key, body);
        },
        peek: (key) => stored.get(key) ?? null,
        load: async (key) => stored.get(key) ?? null,
      },
    });
    let restored: WorkspaceDoc | undefined;
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      function family() {
        const variant = createNode('frame', {
          componentVariant: { coordinates: {} },
        });
        const set = createNode('frame', {
          componentSet: { defaultVariantId: variant.id, variantAxes: [] },
        });
        graph.addNode(set);
        graph.addNode(variant, set.id);
        return { componentSetId: set.id, variantId: variant.id };
      }
      const outer = family(),
        painted = family(),
        empty = family();
      const shared = componentLayerId('shared'),
        leaf = componentLayerId('leaf');
      const image = createNode('rect', { componentLayer: { id: leaf } });
      graph.addNode(image, painted.variantId);
      for (const source of [painted, empty])
        graph.addNode(
          createNode('frame', {
            componentLayer: { id: shared },
            instance: source,
          }),
          outer.variantId,
        );
      const layerPath = [shared, leaf];
      const instance = createNode('frame', {
        instance: outer,
        instanceOverrides: {
          properties: [
            {
              layerPath,
              property: {
                kind: 'component-field',
                component: 'fills',
                path: ['fills'],
              },
              value: {
                kind: 'value',
                value: [
                  {
                    paint: {
                      type: 'image',
                      imageHash: hash,
                      scaleMode: 'fill',
                    },
                    opacity: 1,
                    visible: true,
                  },
                ],
              },
            },
          ],
        },
      });
      graph.addNode(instance);
      const tree = resolveInstanceTree({
        graph,
        components: doc.componentIndex,
        pageId: page.id,
        instanceId: instance.id,
      });
      expect(
        tree?.hierarchy.find({
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath,
        })?.node.components.fills?.fills[0]?.paint,
      ).toMatchObject({ imageHash: hash });
      await expect(doc.captureEmbeddedSnapshot()).rejects.toThrow(hash);
      await expect(doc.captureRecoverySnapshot()).rejects.toThrow(hash);
      doc.addImage(hash, bytes);
      const recovery = await doc.captureRecoverySnapshot();
      expect(recovery.missingOverrideImages).toEqual([]);
      restored = await WorkspaceDoc.createEphemeralFromSnapshot(
        recovery.snapshot,
        { imageStore: null },
      );
      expect(await restored.loadImage(hash)).toEqual(bytes);
      stored.clear();
      graph.removeNode(image.id);
      expect(
        (await doc.captureRecoverySnapshot()).missingOverrideImages,
      ).toEqual([]);
    } finally {
      await restored?.destroy();
      await doc.destroy();
    }
  },
);
