/**
 * A Token Theme scope reaches every instance that RENDERS a component set,
 * including one that renders it through a swapped nested instance, and the
 * walk visits each instance and set once however many roots lead to it.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { componentFieldTarget } from '@repo/engine/nodes';
import {
  componentLayerId,
  resolveSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../src/mutations';
import {
  consumersInTokenThemeScope,
  propagateAllValueSources,
} from '../../src/operations/values/propagateValueSources';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { setNodeTokenThemeOverride } from '../../src/operations/tokenThemes';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

async function run<T>(
  doc: Doc,
  fn: (mutation: WorkspaceMutationContext) => T,
): Promise<T> {
  const result = await new WorkspaceActionRunner(doc).run('Act', fn);
  if (!result.ok) throw result.error.cause;
  return result.value;
}

const NESTED = componentLayerId('nested-layer');
const C_LAYER = componentLayerId('c-layer');
const opacity = { kind: 'appearance', field: 'opacity' } as const;

function addThemes(doc: Doc): void {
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
  for (const [id, enabled, disabled] of [
    ['light', 'light-set', 'dark-set'],
    ['dark', 'dark-set', 'light-set'],
  ] as const) {
    doc.tokenThemeStore.createTokenTheme({
      id,
      name: id,
      groupId: 'scheme',
      sets: [
        { setId: enabled, status: 'enabled' },
        { setId: disabled, status: 'disabled' },
      ],
    });
  }
  doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
}

function componentSet(id: string, layer: string, defs?: unknown) {
  const set = createTestNode('frame', {
    componentSet: { defaultVariantId: `${id}-variant`, variantAxes: [] },
    ...(defs ? { componentPropertyDefs: { definitions: defs } } : {}),
  } as never);
  set.id = id;
  const variant = createTestNode('frame', {
    componentVariant: { coordinates: {} },
  });
  variant.id = `${id}-variant`;
  const child = createTestNode('rect', {
    componentLayer: { id: componentLayerId(layer) },
  });
  child.id = `${id}-child`;
  return [set, variant, child] as const;
}

type Swap = 'override' | 'property';

/** A holds a nested instance of B; instance `i` of A shows C in that slot. */
async function swappedDoc(workspaceId: string, swap: Swap): Promise<Doc> {
  const doc = await WorkspaceTesting.open({ workspaceId });
  const graph = doc.getPages()[0]!.sceneGraph;
  const [setC, variantC, childC] = componentSet('set-c', 'c-layer');
  const [setB, variantB, childB] = componentSet('set-b', 'b-layer');
  const [setA, variantA] = componentSet(
    'set-a',
    'a-layer',
    swap === 'property'
      ? [
          {
            id: 'slot',
            name: 'Slot',
            type: 'instanceSwap',
            defaultValue: 'set-b',
          },
        ]
      : undefined,
  );
  const nested = createTestNode('frame', {
    componentLayer: { id: NESTED },
    instance: { componentSetId: 'set-b', variantId: 'set-b-variant' },
    ...(swap === 'property'
      ? { componentPropertyRefs: { mainComponent: 'slot' } }
      : {}),
  });
  nested.id = 'nested';
  const instance = createTestNode('frame', {
    instance: { componentSetId: 'set-a', variantId: 'set-a-variant' },
    instanceOverrides: {
      properties:
        swap === 'override'
          ? [
              {
                layerPath: [NESTED],
                property: componentFieldTarget('instance', ['componentSetId']),
                value: { kind: 'value', value: 'set-c' },
              },
              {
                layerPath: [NESTED],
                property: componentFieldTarget('instance', ['variantId']),
                value: { kind: 'value', value: 'set-c-variant' },
              },
            ]
          : [],
    },
    ...(swap === 'property'
      ? { componentProperties: { values: { slot: 'set-c' } } }
      : {}),
  } as never);
  instance.id = 'i';
  await doc.atomic('Seed', () => {
    for (const [set, variant, child] of [
      [setC, variantC, childC],
      [setB, variantB, childB],
    ] as const) {
      graph.addNode(set);
      graph.addNode(variant, set.id);
      graph.addNode(child, variant.id);
    }
    graph.addNode(setA);
    graph.addNode(variantA, setA.id);
    graph.addNode(nested, variantA.id);
    graph.addNode(instance);
  });
  addThemes(doc);
  return doc;
}

const swappedLayer: SceneTarget = {
  kind: 'instance-layer',
  instanceId: 'i',
  layerPath: [NESTED, C_LAYER],
};

describe('Token Theme scope through swapped nested instances', () => {
  for (const swap of ['override', 'property'] as const) {
    for (const root of ['set-c-child', 'set-c-variant'] as const) {
      it(`a Theme override on ${root} resolves an instance that shows C through a ${swap} swap as a full propagation does`, async () => {
        const scoped = await swappedDoc(`swap-${swap}-${root}`, swap);
        const full = await swappedDoc(`swap-full-${swap}-${root}`, swap);
        try {
          const layerOpacity = (doc: Doc) => {
            const page = doc.getPages()[0]!;
            const layer = resolveSceneTarget({
              pageId: page.id,
              graph: page.sceneGraph,
              components: doc.componentIndex,
              target: swappedLayer,
            });
            expect(layer?.sourceNode.id).toBe('set-c-child');
            return layer?.node.components.appearance.opacity;
          };
          for (const doc of [scoped, full]) {
            await run(doc, (mutation) => {
              const result = setPropertySource(doc, mutation, {
                pageId: doc.getPages()[0]!.id,
                sceneTarget: swappedLayer,
                bindingTarget: opacity,
                authoredSource: '{size}',
              });
              if (!result.ok) throw new Error(JSON.stringify(result));
            });
            expect(layerOpacity(doc)).toBe(0.2);
          }
          await run(scoped, (mutation) => {
            const result = setNodeTokenThemeOverride(scoped, mutation, {
              pageId: scoped.getPages()[0]!.id,
              sceneTarget: { kind: 'node', nodeId: root },
              groupId: 'scheme',
              themeId: 'dark',
            });
            if (!result.ok) throw new Error(JSON.stringify(result));
          });
          await run(full, (mutation) => {
            mutation
              .scene(full.getPages()[0]!.id)
              .updateComponent(root, 'themeOverrides', {
                overrides: { scheme: 'dark' },
              });
            propagateAllValueSources(full, mutation);
          });
          expect(layerOpacity(scoped)).toBe(layerOpacity(full));
          // The swapped-in layer's own override is in its chain; the variant root
          // of a nested source is not (only a top-level instance reads its root).
          if (root === 'set-c-child') expect(layerOpacity(scoped)).toBe(0.6);
        } finally {
          await scoped.destroy();
          await full.destroy();
        }
      });
    }
  }
});

describe('Token Theme scope follows the live swap', () => {
  for (const swap of ['override', 'property'] as const) {
    it(`reaches an instance whose ${swap} swap was added after indexing, and drops one removed`, async () => {
      const doc = await swappedDoc(`swap-live-${swap}`, swap);
      try {
        const page = doc.getPages()[0]!;
        const graph = page.sceneGraph;
        const fromC = () =>
          consumersInTokenThemeScope(doc, [
            { pageId: page.id, nodeId: 'set-c-child' },
          ]).map(({ sceneTarget }) => sceneTarget);
        await run(doc, (mutation) =>
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: swappedLayer,
            bindingTarget: opacity,
            authoredSource: '{size}',
          }),
        );
        expect(fromC()).toContainEqual(swappedLayer);
        const swapped = graph.getNode('i')!.components;
        await doc.atomic('Unswap', () => {
          graph.updateComponent('i', 'instanceOverrides', {
            properties: swapped.instanceOverrides!.properties.filter(
              ({ property }) =>
                !(
                  property.kind === 'component-field' &&
                  property.component === 'instance'
                ),
            ),
          });
          if (graph.getNode('i')!.components.componentProperties)
            graph.removeComponent('i', 'componentProperties');
        });
        expect(
          resolveSceneTarget({
            pageId: page.id,
            graph,
            components: doc.componentIndex,
            target: swappedLayer,
          })?.sourceNode.id,
        ).not.toBe('set-c-child');
        expect(fromC()).not.toContainEqual(swappedLayer);
        await doc.atomic('Swap', () => {
          graph.updateComponent(
            'i',
            'instanceOverrides',
            swapped.instanceOverrides!,
          );
          graph.updateComponent(
            'i',
            'componentProperties',
            swapped.componentProperties ?? { values: {} },
          );
        });
        expect(fromC()).toContainEqual(swappedLayer);
      } finally {
        await doc.destroy();
      }
    });
  }
});

describe('Token Theme scope work', () => {
  it('visits each instance once however many scope roots lead to its set', async () => {
    const LAYERS = 60;
    const INSTANCES = 60;
    const doc = await WorkspaceTesting.open({ workspaceId: 'scope-work' });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      await doc.atomic('Seed', () => {
        graph.addNode(set);
        graph.addNode(variant, set.id);
        for (let index = 0; index < LAYERS; index++) {
          const child = createTestNode('rect', {
            componentLayer: { id: componentLayerId(`layer-${index}`) },
          });
          child.id = `layer-${index}`;
          graph.addNode(child, variant.id);
        }
        for (let index = 0; index < INSTANCES; index++) {
          const instance = createTestNode('frame', {
            instance: { componentSetId: set.id, variantId: variant.id },
            instanceOverrides: { properties: [] },
          });
          instance.id = `instance-${index}`;
          graph.addNode(instance);
        }
      });
      const instanceReads = vi.spyOn(doc.componentIndex, 'getInstances');
      const nodeReads = vi.spyOn(doc.valueSourceIndex, 'getConsumersForNode');
      const roots = Array.from({ length: LAYERS }, (_, index) => ({
        pageId: page.id,
        nodeId: `layer-${index}`,
      }));
      consumersInTokenThemeScope(doc, roots);
      // One set reached from every root: its instances are read and visited once.
      expect(instanceReads.mock.calls.length).toBe(1);
      const visits = nodeReads.mock.calls.map(([, nodeId]) => nodeId);
      expect(new Set(visits).size).toBe(visits.length);
      expect(visits.length).toBe(LAYERS + INSTANCES);
    } finally {
      await doc.destroy();
    }
  });
});
