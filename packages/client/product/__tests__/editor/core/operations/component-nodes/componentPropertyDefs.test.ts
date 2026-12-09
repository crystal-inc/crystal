/**
 * Editing a set's property definitions settles the layers its slots draw only
 * when the edit changes what a slot renders (a swap default, a removed swap
 * property); a text or boolean definition never walks the set's instances.
 */
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  setPropertySource,
  WorkspaceActionRunner,
  type WorkspaceDoc,
} from '@repo/workspace';
import { createTestNode } from '@repo/engine/testing';
import {
  componentLayerId,
  resolveSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import {
  deleteComponentProperty,
  editComponentProperty,
} from '@/features/editor/core/operations/component-nodes/componentPropertyDefs';

const NESTED = componentLayerId('nested');
const LAYER = componentLayerId('x-layer');
const target: SceneTarget = {
  kind: 'instance-layer',
  instanceId: 'i',
  layerPath: [NESTED, LAYER],
};

/** `i`'s slot follows A's `slot` default, B (0.2); C's layer is themed dark (0.6). */
async function build(workspaceId: string): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId });
  for (const [setId, source] of [
    ['light-set', '0.2'],
    ['dark-set', '0.6'],
  ] as const) {
    doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
    const tokenId = parseTokenId(`${setId}-size`);
    doc.tokenStore.setToken(setId, tokenId, {
      id: tokenId,
      setId,
      path: 'size',
      name: 'size',
      type: 'number',
      value: { type: 'number', source },
    });
  }
  doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
  for (const [id, on, off] of [
    ['light', 'light-set', 'dark-set'],
    ['dark', 'dark-set', 'light-set'],
  ] as const)
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: on, status: 'enabled' },
        { setId: off, status: 'disabled' },
      ],
    });
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  await doc.atomic('Seed', () => {
    for (const id of ['b', 'c', 'a']) {
      graph.addNode(
        Object.assign(
          createTestNode('frame', {
            componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
            ...(id === 'a'
              ? {
                  componentPropertyDefs: {
                    definitions: [
                      {
                        id: 'slot',
                        name: 'Slot',
                        type: 'instanceSwap',
                        defaultValue: 'b',
                      },
                      {
                        id: 'label',
                        name: 'Label',
                        type: 'text',
                        defaultValue: 'Label',
                      },
                    ],
                  },
                }
              : {}),
          }),
          { id },
        ),
      );
      graph.addNode(
        Object.assign(
          createTestNode('frame', { componentVariant: { coordinates: {} } }),
          { id: `${id}-v` },
        ),
        id,
      );
      if (id === 'a') {
        graph.addNode(
          Object.assign(
            createTestNode('frame', {
              componentLayer: { id: NESTED },
              instance: { componentSetId: 'b', variantId: 'b-v' },
              componentPropertyRefs: { mainComponent: 'slot' },
            }),
            { id: 'nested' },
          ),
          'a-v',
        );
      } else {
        graph.addNode(
          Object.assign(
            createTestNode('rect', {
              componentLayer: { id: LAYER },
              ...(id === 'c'
                ? { themeOverrides: { overrides: { scheme: 'dark' } } }
                : {}),
            }),
            { id: `${id}-child` },
          ),
          `${id}-v`,
        );
      }
    }
    graph.addNode(
      Object.assign(
        createTestNode('frame', {
          instance: { componentSetId: 'a', variantId: 'a-v' },
          instanceOverrides: { properties: [] },
        }),
        { id: 'i' },
      ),
    );
  });
  const bound = await new WorkspaceActionRunner(doc).run('Bind', (mutation) => {
    setPropertySource(doc, mutation, {
      pageId: page.id,
      sceneTarget: target,
      bindingTarget: { kind: 'appearance', field: 'opacity' },
      authoredSource: '{size}',
    });
  });
  if (!bound.ok) throw bound.error.cause;
  return doc;
}

function opacity(doc: WorkspaceDoc): number | undefined {
  const page = doc.getPages()[0]!;
  return resolveSceneTarget({
    pageId: page.id,
    graph: page.sceneGraph,
    components: doc.componentIndex,
    target,
  })?.node.components.appearance.opacity;
}

describe('component property definitions', () => {
  it('settle a swap default and leave text definitions alone', async () => {
    const doc = await build(`property-defs-${crypto.randomUUID()}`);
    try {
      const page = doc.getPages()[0]!;
      const context = { doc, page, graph: page.sceneGraph } as const;
      expect(opacity(doc)).toBe(0.2);
      const walk = vi.spyOn(doc.valueSourceIndex, 'getConsumersForNode');

      expect(
        (
          await editComponentProperty(
            { setId: 'a', defId: 'label', patch: { defaultValue: 'Buy' } },
            context,
          )
        ).ok,
      ).toBe(true);
      expect(
        (
          await editComponentProperty(
            { setId: 'a', defId: 'slot', patch: { name: 'Icon' } },
            context,
          )
        ).ok,
      ).toBe(true);
      expect(
        (await deleteComponentProperty({ setId: 'a', defId: 'label' }, context))
          .ok,
      ).toBe(true);
      expect(walk).not.toHaveBeenCalled();

      expect(
        (
          await editComponentProperty(
            { setId: 'a', defId: 'slot', patch: { defaultValue: 'c' } },
            context,
          )
        ).ok,
      ).toBe(true);
      expect(walk).toHaveBeenCalled();
      expect(opacity(doc)).toBe(0.6);
    } finally {
      await doc.destroy();
    }
  });
});
