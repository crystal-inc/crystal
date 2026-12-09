/**
 * A Token store change re-resolves the consumers whose inputs it can move, and
 * the work to find them follows those consumers rather than the document.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { componentLayerId, resolveSceneTarget } from '@repo/engine/scene';
import {
  parseTokenId,
  type SerializedTokenStoreV1,
  type TokenSet,
} from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../src/mutations';
import {
  captureValueSourceResolutions,
  propagateAllValueSources,
  propagateChangedValueSources,
} from '../../src/operations/values/propagateValueSources';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import { importTokenStore } from '../../src/operations/tokens';
import {
  selectTokenTheme,
  setNodeTokenThemeOverride,
} from '../../src/operations/tokenThemes';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

const BULK = 200;
const EXTRA = 5;

function numberSet(id: string, count: number, offset: number): TokenSet {
  return {
    id,
    name: id,
    tokens: Object.fromEntries(
      Array.from({ length: count }, (_, index) => {
        const tokenId = parseTokenId(`${id}-${index}`);
        return [
          tokenId,
          {
            id: tokenId,
            setId: id,
            path: `${id}.${index}`,
            name: `${index}`,
            type: 'number',
            value: { type: 'number', source: String(index + offset) },
          },
        ];
      }),
    ),
  } as TokenSet;
}

async function run<T>(
  doc: Doc,
  fn: (mutation: WorkspaceMutationContext) => T,
): Promise<T> {
  const result = await new WorkspaceActionRunner(doc).run('Act', fn);
  if (!result.ok) throw result.error.cause;
  return result.value;
}

/** `BULK` consumers read `space.*`; `EXTRA` read `extra.0`. */
async function boundDoc(workspaceId: string, withExtra = true): Promise<Doc> {
  const doc = await WorkspaceTesting.open({ workspaceId });
  doc.tokenStore.addSet(numberSet('space', 20, 1));
  if (withExtra) doc.tokenStore.addSet(numberSet('extra', 1, 100));
  const graph = doc.getPages()[0]!.sceneGraph;
  graph.batchUpdate(() => {
    for (let index = 0; index < BULK + EXTRA; index++) {
      const node = createTestNode('rect', {
        valueSources: {
          sources: {
            'transform:width': {
              source: index < EXTRA ? '{extra.0}' : `{space.${index % 20}}`,
            },
          },
        },
      });
      node.id = `n${index}`;
      graph.addNode(node);
    }
  });
  await run(doc, (mutation) => propagateAllValueSources(doc, mutation));
  return doc;
}

function countSnapshotReads(doc: Doc) {
  return vi.spyOn(doc.tokenStore, 'getResolutionSnapshot');
}

describe('scoped Token propagation', () => {
  it('re-resolves only the consumers of a Set whose status changed', async () => {
    const doc = await boundDoc('scoped-status');
    try {
      const reads = countSnapshotReads(doc);
      const results = await run(doc, (mutation) => {
        const before = captureValueSourceResolutions(doc);
        mutation.tokens().setTokenSetStatus('extra', 'disabled');
        mutation.tokens().setTokenSetStatus('extra', 'enabled');
        return propagateChangedValueSources(doc, mutation, before);
      });
      // No status moved, so nothing resolves and nothing is read per consumer.
      expect(results).toHaveLength(0);
      expect(reads.mock.calls.length).toBe(0);

      reads.mockClear();
      const disabled = await run(doc, (mutation) => {
        const before = captureValueSourceResolutions(doc);
        mutation.tokens().setTokenSetStatus('extra', 'reference-only');
        return propagateChangedValueSources(doc, mutation, before);
      });
      expect(disabled).toHaveLength(EXTRA);
      expect(reads.mock.calls.length).toBeLessThanOrEqual(EXTRA * 2);
    } finally {
      await doc.destroy();
    }
  });

  it('re-resolves nothing when Sets that share no path change order', async () => {
    const doc = await boundDoc('scoped-reorder');
    try {
      const reads = countSnapshotReads(doc);
      const results = await run(doc, (mutation) => {
        const before = captureValueSourceResolutions(doc);
        mutation.tokens().reorderSets(['extra', 'space']);
        return propagateChangedValueSources(doc, mutation, before);
      });
      expect(results).toHaveLength(0);
      expect(reads.mock.calls.length).toBe(0);
    } finally {
      await doc.destroy();
    }
  });

  it('re-resolves every consumer when the base font size changes', async () => {
    const doc = await boundDoc('scoped-base-font');
    try {
      const results = await run(doc, (mutation) => {
        const before = captureValueSourceResolutions(doc);
        mutation.tokens().setBaseFontSize(20);
        return propagateChangedValueSources(doc, mutation, before);
      });
      expect(results).toHaveLength(BULK + EXTRA);
    } finally {
      await doc.destroy();
    }
  });

  it('re-resolves only the nodes naming an inactive Theme whose validity changed', async () => {
    const build = async (workspaceId: string) => {
      const doc = await boundDoc(workspaceId);
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      doc.tokenThemeStore.createTokenTheme({
        id: 'light',
        name: 'Light',
        groupId: 'scheme',
        sets: [
          { setId: 'space', status: 'enabled' },
          { setId: 'extra', status: 'enabled' },
        ],
      });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
      // n0 names a Theme its Group does not hold yet.
      await run(doc, (mutation) => {
        mutation
          .scene(doc.getPages()[0]!.id)
          .updateComponent('n0', 'themeOverrides', {
            overrides: { scheme: 'blue' },
          });
        propagateAllValueSources(doc, mutation);
      });
      return doc;
    };
    const blueJoins = (mutation: WorkspaceMutationContext) => {
      const store = mutation.tokens();
      store.addTokenTheme({
        id: 'blue',
        name: 'Blue',
        groupId: 'scheme',
        sets: [{ setId: 'space', status: 'enabled' }],
      });
      store.updateTokenThemeGroup('scheme', { themeIds: ['light', 'blue'] });
    };
    const width = (doc: Doc) =>
      doc.getPages()[0]!.sceneGraph.getNode('n0')?.components.transform.width;
    const scoped = await build('scoped-theme-validity');
    const full = await build('scoped-theme-validity-full');
    try {
      // The nodes naming it come from the component index, not a walk of the page.
      const walk = vi.spyOn(scoped.getPages()[0]!.sceneGraph, 'getAllNodes');
      const results = await run(scoped, (mutation) => {
        const before = captureValueSourceResolutions(scoped);
        blueJoins(mutation);
        return propagateChangedValueSources(scoped, mutation, before);
      });
      await run(full, (mutation) => {
        blueJoins(mutation);
        propagateAllValueSources(full, mutation);
      });
      expect(width(scoped)).toBe(width(full));
      expect(results).toHaveLength(1);
      expect(walk).not.toHaveBeenCalled();
    } finally {
      await scoped.destroy();
      await full.destroy();
    }
  });

  it('a Token import re-resolves only the consumers of the paths it brings', async () => {
    const doc = await boundDoc('scoped-import', false);
    try {
      const input: SerializedTokenStoreV1 = {
        kind: 'crystal-token-store',
        schemaVersion: 1,
        tokens: {
          'extra-0': {
            id: 'extra-0',
            tokenSetId: 'extra',
            path: 'extra.0',
            type: 'number',
            value: { type: 'number', source: '7' },
          },
        },
        tokenSets: { extra: { id: 'extra', name: 'extra' } },
        themes: {},
        themeGroups: {},
        activeThemes: {},
        tokenSetOrder: ['extra'],
        tokenSetStatuses: { extra: 'enabled' },
      };
      const result = await importTokenStore(doc, {
        format: 'native',
        mode: 'append',
        input,
      });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      expect(result.propertySourceResults).toHaveLength(EXTRA);
      expect(
        doc.getPages()[0]!.sceneGraph.getNode('n0')?.components.transform.width,
      ).toBe(7);
    } finally {
      await doc.destroy();
    }
  });

  it('a component layer override re-resolves the instance layers that inherit it, and nothing else', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'scoped-variant-override',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layerId = componentLayerId('card-layer');
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      const child = createTestNode('rect', { componentLayer: { id: layerId } });
      child.id = 'component-child';
      const instance = createTestNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: { properties: [] },
      });
      instance.id = 'instance';
      const unrelated = createTestNode('rect');
      unrelated.id = 'unrelated';
      await doc.atomic('Seed', () => {
        graph.addNode(set);
        graph.addNode(variant, set.id);
        graph.addNode(child, variant.id);
        graph.addNode(instance);
        graph.addNode(unrelated);
      });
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
      const opacity = { kind: 'appearance', field: 'opacity' } as const;
      await run(doc, (mutation) => {
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: {
            kind: 'instance-layer',
            instanceId: instance.id,
            layerPath: [layerId],
          },
          bindingTarget: opacity,
          authoredSource: '{size}',
        });
        setPropertySource(doc, mutation, {
          pageId: page.id,
          sceneTarget: { kind: 'node', nodeId: unrelated.id },
          bindingTarget: opacity,
          authoredSource: '{size}',
        });
      });
      const resolved: string[] = [];
      const result = await run(doc, (mutation) =>
        setNodeTokenThemeOverride(
          doc,
          mutation,
          {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: child.id },
            groupId: 'scheme',
            themeId: 'dark',
          },
          {
            onConsumersResolved: (_pageId, _graph, consumers) => {
              resolved.push(
                ...consumers.map(({ sceneTarget }) =>
                  sceneTarget.kind === 'node'
                    ? sceneTarget.nodeId
                    : sceneTarget.instanceId,
                ),
              );
            },
          },
        ),
      );
      expect(result.ok).toBe(true);
      const layerOpacity = () =>
        resolveSceneTarget({
          pageId: page.id,
          graph,
          components: doc.componentIndex,
          target: {
            kind: 'instance-layer',
            instanceId: instance.id,
            layerPath: [layerId],
          },
        })?.node.components.appearance.opacity;
      expect(layerOpacity()).toBe(0.6);
      expect(resolved).toEqual([instance.id]);
      expect(graph.getNode(unrelated.id)?.components.appearance.opacity).toBe(
        0.2,
      );
    } finally {
      await doc.destroy();
    }
  });
});

describe('propagation writes only values that changed', () => {
  it('a Theme switch writes only the consumers whose resolved value moved', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'propagation-equal-values',
    });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const layerId = componentLayerId('layer');
      const set = createTestNode('frame', {
        componentSet: { defaultVariantId: 'variant', variantAxes: [] },
      });
      set.id = 'set';
      const variant = createTestNode('frame', {
        componentVariant: { coordinates: {} },
      });
      variant.id = 'variant';
      const layer = createTestNode('rect', { componentLayer: { id: layerId } });
      layer.id = 'layer';
      const nodes = ['same-0', 'same-1', 'same-2', 'same-3', 'moved'].map(
        (id) => {
          const node = createTestNode('rect');
          node.id = id;
          return node;
        },
      );
      const instances = ['instance-same', 'instance-moved'].map((id) => {
        const node = createTestNode('frame', {
          instance: { componentSetId: set.id, variantId: variant.id },
          instanceOverrides: { properties: [] },
        });
        node.id = id;
        return node;
      });
      await doc.atomic('Seed', () => {
        graph.addNode(set);
        graph.addNode(variant, set.id);
        graph.addNode(layer, variant.id);
        for (const node of [...nodes, ...instances]) graph.addNode(node);
      });
      for (const [setId, moved] of [
        ['light-set', '0.2'],
        ['dark-set', '0.6'],
      ] as const) {
        doc.tokenStore.addSet({ id: setId, name: setId, tokens: {} });
        for (const [path, source] of [
          ['same', '0.5'],
          ['moved', moved],
        ] as const) {
          const tokenId = parseTokenId(`${setId}-${path}`);
          doc.tokenStore.setToken(setId, tokenId, {
            id: tokenId,
            setId,
            path,
            name: path,
            type: 'number',
            value: { type: 'number', source },
          });
        }
      }
      doc.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
      for (const [id, enabled, disabled] of [
        ['light', 'light-set', 'dark-set'],
        ['dark', 'dark-set', 'light-set'],
      ] as const)
        doc.tokenThemeStore.createTokenTheme({
          id,
          name: id,
          groupId: 'scheme',
          sets: [
            { setId: enabled, status: 'enabled' },
            { setId: disabled, status: 'disabled' },
          ],
        });
      doc.tokenThemeStore.selectTokenTheme('scheme', 'light');
      const opacity = { kind: 'appearance', field: 'opacity' } as const;
      await run(doc, (mutation) => {
        for (const node of nodes)
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: node.id },
            bindingTarget: opacity,
            authoredSource: node.id === 'moved' ? '{moved}' : '{same}',
          });
        for (const instance of instances)
          setPropertySource(doc, mutation, {
            pageId: page.id,
            sceneTarget: {
              kind: 'instance-layer',
              instanceId: instance.id,
              layerPath: [layerId],
            },
            bindingTarget: opacity,
            authoredSource:
              instance.id === 'instance-moved' ? '{moved}' : '{same}',
          });
      });

      const changes = graph.createChangeReader();
      try {
        await run(doc, (mutation) =>
          selectTokenTheme(doc, mutation, 'scheme', 'dark'),
        );
        expect([...changes.read().keys()].sort()).toEqual([
          'instance-moved',
          'moved',
        ]);
      } finally {
        changes.dispose();
      }
      expect(graph.getNode('moved')?.components.appearance.opacity).toBe(0.6);
    } finally {
      await doc.destroy();
    }
  });
});
