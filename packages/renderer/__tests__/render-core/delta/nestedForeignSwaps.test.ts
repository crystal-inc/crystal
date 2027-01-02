import { describe, expect, it, onTestFinished } from 'vitest';
import type { BaseNode } from '@repo/engine/nodes';
import { componentLayerId, LocalScene } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { DeltaSerializerV2 } from '../../../src/render-core/delta/DeltaSerializerV2';
import { INSTANCE_OVERRIDE_CORE_FLAGS } from '../../../src/render-core/generated/deltaLayoutV2';
import { libraryDesign } from '../engine/invariants/_componentSourceEngines';
import { applyDeltaV2ToPool, DecodedPoolV2 } from './_deltaDecodeV2';

type Swap = 'direct' | 'property';
type Location = 'page' | 'definition';

async function fixture(
  swap: Swap,
  location: Location,
  initial: 'cold' | 'plain' | 'shared',
) {
  const doc = await WorkspaceTesting.open({
    workspaceId: `nested-swap-${Math.random()}`,
    backend: 'yjs',
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const library = doc.getPage(doc.addPage('Library'))!.sceneGraph;
  const controls = doc.getPage(doc.addPage('Controls'))!.sceneGraph;
  const icons = doc.getPage(doc.addPage('Icons'))!.sceneGraph;
  const wrapper = libraryDesign('wrapper');
  const shell = libraryDesign('shell');
  const card = libraryDesign('card');
  const slot = libraryDesign('slot');
  const target = libraryDesign('replacement');
  const owner = location === 'page' ? graph : library;
  const cardId = componentLayerId(card.instance.id);
  const slotId = componentLayerId(slot.instance.id);
  card.instance.components.componentLayer = { id: cardId };
  slot.instance.components.componentLayer = { id: slotId };
  const { componentSetId, variantId } = target.instance.components.instance!;
  if (swap === 'property') {
    card.nodes[0]![0].components.componentPropertyDefs = {
      definitions: [
        {
          id: 'choice',
          name: 'Choice',
          type: 'instanceSwap',
          defaultValue: slot.instance.components.instance!.componentSetId,
        },
      ],
    };
    slot.instance.components.componentPropertyRefs = {
      mainComponent: 'choice',
    };
  }
  const overrides: NonNullable<BaseNode['components']['instanceOverrides']> = {
    properties:
      swap === 'property'
        ? [
            {
              layerPath: [cardId],
              property: {
                kind: 'component-field',
                component: 'componentProperties',
                path: ['values', 'choice'],
              },
              value: { kind: 'value', value: componentSetId },
            },
          ]
        : [
            {
              layerPath: [cardId, slotId],
              property: {
                kind: 'component-field',
                component: 'instance',
                path: ['componentSetId'],
              },
              value: { kind: 'value', value: componentSetId },
            },
            {
              layerPath: [cardId, slotId],
              property: {
                kind: 'component-field',
                component: 'instance',
                path: ['variantId'],
              },
              value: { kind: 'value', value: variantId },
            },
          ],
  };
  if (initial !== 'plain')
    shell.instance.components.instanceOverrides = overrides;
  await doc.atomic('Create components', () => {
    for (const [node, parent] of shell.nodes) library.addNode(node, parent);
    for (const [node, parent] of [...card.nodes, ...slot.nodes])
      controls.addNode(node, parent);
    library.addNode(
      card.instance,
      shell.instance.components.instance!.variantId,
    );
    controls.addNode(
      slot.instance,
      card.instance.components.instance!.variantId,
    );
    for (const [node, parent] of target.nodes) icons.addNode(node, parent);
    if (location === 'definition') {
      for (const [node, parent] of wrapper.nodes) library.addNode(node, parent);
      shell.instance.components.componentLayer = {
        id: componentLayerId(shell.instance.id),
      };
      library.addNode(
        shell.instance,
        wrapper.instance.components.instance!.variantId,
      );
      graph.addNode(wrapper.instance);
    } else graph.addNode(shell.instance);
    if (initial === 'shared') graph.addNode(target.instance);
  });
  const wire = new DeltaSerializerV2(graph, new LocalScene(graph), {
    pageId: page.id,
    components: doc.componentIndex,
  });
  onTestFinished(async () => {
    wire.dispose();
    await doc.destroy();
  });
  const pool = new DecodedPoolV2();
  const frame = () => applyDeltaV2ToPool(pool, wire.serializeIncremental());
  applyDeltaV2ToPool(pool, wire.serializeBulk());
  if (initial === 'shared') {
    await doc.atomic('Remove other use', () =>
      graph.removeNode(target.instance.id),
    );
    frame();
  }
  const originalRef = wire.internedId(variantId);
  const installed = () => {
    const ref = wire.internedId(variantId);
    expect(pool.get(ref!)).toBeDefined();
    const records = pool.get(wire.internedId(shell.instance.id)!)
      ?.instanceOverrides?.records;
    expect(
      records?.some((record) =>
        swap === 'direct'
          ? (record.coreMask &
              INSTANCE_OVERRIDE_CORE_FLAGS.INSTANCE_VARIANT) !==
              0 && record.instanceVariant === ref
          : record.componentProps?.some(
              ({ value }) => 'ref' in value && value.ref === ref,
            ),
      ),
    ).toBe(true);
  };
  return {
    installed,
    retired: () => {
      expect(wire.internedId(variantId)).toBeUndefined();
      if (originalRef !== undefined)
        expect(pool.get(originalRef)).toBeUndefined();
    },
    swap: async (enabled: boolean) => {
      await doc.atomic('Change swap', () =>
        owner.updateComponent(
          shell.instance.id,
          'instanceOverrides',
          enabled ? overrides : { properties: [] },
        ),
      );
      frame();
    },
    remove: async () => {
      await doc.atomic('Delete replacement', () =>
        icons.removeNode(componentSetId),
      );
      frame();
    },
    undo: async () => {
      await doc.undo.undoAsync();
      frame();
    },
  };
}

describe.each(['page', 'definition'] as const)(
  'nested swap on an instance in a %s',
  (location) => {
    describe.each(['direct', 'property'] as const)('%s swap', (swap) => {
      it('installs the target on cold load', async () => {
        (await fixture(swap, location, 'cold')).installed();
      });
      it('installs the target when the swap is added', async () => {
        const f = await fixture(swap, location, 'plain');
        f.retired();
        await f.swap(true);
        f.installed();
      });
      it('retires the last use on reset and restores it on undo', async () => {
        const f = await fixture(swap, location, 'shared');
        f.installed();
        await f.swap(false);
        f.retired();
        await f.undo();
        f.installed();
      });
      it('restores a deleted target when its set returns', async () => {
        const f = await fixture(swap, location, 'shared');
        f.installed();
        await f.remove();
        f.retired();
        await f.undo();
        f.installed();
      });
    });
  },
);
