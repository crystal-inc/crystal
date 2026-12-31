/**
 * Every write that changes the source a slot renders settles the layers drawn
 * through it in the same action, at the operation that writes it: a reset of a
 * swap override, a slot bound to a swap property, a removal that repairs swaps
 * or a set's default variant. A settle also reports what it resolved to the
 * caller's propagation options, sliced or not.
 */
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { encodeSnapshot } from '@repo/document-ops';
import { createTestNode } from '@repo/engine/testing';
import { componentFieldTarget } from '@repo/engine/nodes';
import {
  componentLayerId,
  resolveSceneTarget,
  type InstancePropertyOverride,
  type SceneTarget,
} from '@repo/engine/scene';
import {
  createSwitchComponentIntent,
  type EditIntent,
} from '@repo/engine/operations';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../src/mutations';
import {
  captureValueSourceResolutions,
  propagateAllValueSources,
  propagateChangedValueSources,
  propagateConsumerValueSourcesInSlices,
} from '../../src/operations/values/propagateValueSources';
import { setPropertySource } from '../../src/operations/values/setPropertySource';
import {
  componentSetLookup,
  settleComponentSourceScope,
  writesComponentSource,
} from '../../src/operations/values/componentSourceScope';
import { reconcileValueSourcesInSlices } from '../../src/operations/values/reconcileValueSources';
import {
  planResetInstanceTargets,
  resetInstanceTargets,
} from '../../src/operations/resetInstanceTargets';
import { removeNodesPreservingComponentInstances } from '../../src/operations/removeNodesPreservingComponentInstances';
import { setComponentPropertyRef } from '../../src/operations/setComponentPropertyRef';
import { applyEditIntents } from '../../src/operations/applyEditIntents';
import { resolveSetInstancePropertyIntent } from '../../src/operations/resolveSetInstancePropertyIntent';

type Doc = Awaited<ReturnType<typeof WorkspaceTesting.open>>;

async function run<T>(
  doc: Doc,
  fn: (mutation: WorkspaceMutationContext) => T,
): Promise<T> {
  const result = await new WorkspaceActionRunner(doc).run('Act', fn);
  if (!result.ok) throw result.error.cause;
  return result.value;
}

const NESTED = componentLayerId('nested');
const LAYER = componentLayerId('x-layer');
const target: SceneTarget = {
  kind: 'instance-layer',
  instanceId: 'i',
  layerPath: [NESTED, LAYER],
};

interface Shape {
  /** The nested slot follows A's `slot` property. */
  readonly bound: boolean;
  /**
   * `i`'s own swap: a property value, an override of it on the root, or an
   * override of the nested slot's set and variant, which names `c-v` itself.
   */
  readonly swap?: 'value' | 'override' | 'slot';
  /** C's default variant is themed dark; a second, unthemed variant follows it. */
  readonly twoVariants?: boolean;
  /**
   * A does not declare the `slot` property its nested slot follows, as when the
   * layer was copied from another set and `i` then swapped to A: `i`'s value
   * still picks what the slot shows.
   */
  readonly undeclared?: boolean;
}

/**
 * A's slot shows B by default. C's layer carries a dark Theme override, B's
 * none, so `i`'s bound layer reads 0.6 through C and 0.2 through B.
 */
async function build(workspaceId: string, shape: Shape): Promise<Doc> {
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
  const swapOverride: InstancePropertyOverride = {
    layerPath: [],
    property: componentFieldTarget('componentProperties', ['values', 'slot']),
    value: { kind: 'value', value: 'c' },
  };
  const slotSwap: InstancePropertyOverride[] = [
    {
      layerPath: [NESTED],
      property: componentFieldTarget('instance', ['componentSetId']),
      value: { kind: 'value', value: 'c' },
    },
    {
      layerPath: [NESTED],
      property: componentFieldTarget('instance', ['variantId']),
      value: { kind: 'value', value: 'c-v' },
    },
  ];
  await doc.atomic('Seed', () => {
    for (const id of ['b', 'c', 'a']) {
      graph.addNode(
        Object.assign(
          createTestNode('frame', {
            componentSet: { defaultVariantId: `${id}-v`, variantAxes: [] },
            ...(id === 'a' && !shape.undeclared
              ? {
                  componentPropertyDefs: {
                    definitions: [
                      {
                        id: 'slot',
                        name: 'Slot',
                        type: 'instanceSwap',
                        defaultValue: 'b',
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
              ...(shape.bound
                ? { componentPropertyRefs: { mainComponent: 'slot' } }
                : {}),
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
    if (shape.twoVariants) {
      graph.addNode(
        Object.assign(
          createTestNode('frame', { componentVariant: { coordinates: {} } }),
          { id: 'c-v2' },
        ),
        'c',
      );
      graph.addNode(
        Object.assign(
          createTestNode('rect', { componentLayer: { id: LAYER } }),
          { id: 'c-child2' },
        ),
        'c-v2',
      );
    }
    graph.addNode(
      Object.assign(
        createTestNode('frame', {
          instance: { componentSetId: 'a', variantId: 'a-v' },
          instanceOverrides: {
            properties:
              shape.swap === 'override'
                ? [swapOverride]
                : shape.swap === 'slot'
                  ? slotSwap
                  : [],
          },
          ...(shape.swap === 'value'
            ? { componentProperties: { values: { slot: 'c' } } }
            : {}),
        }),
        { id: 'i' },
      ),
    );
  });
  await run(doc, (mutation) => {
    const result = setPropertySource(doc, mutation, {
      pageId: page.id,
      sceneTarget: target,
      bindingTarget: { kind: 'appearance', field: 'opacity' },
      authoredSource: '{size}',
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
    propagateAllValueSources(doc, mutation);
  });
  return doc;
}

function opacity(doc: Doc): number | undefined {
  const page = doc.getPages()[0]!;
  return resolveSceneTarget({
    pageId: page.id,
    graph: page.sceneGraph,
    components: doc.componentIndex,
    target,
  })?.node.components.appearance.opacity;
}

/** Runs `write` on a scoped document and, with a full propagation, on a twin. */
async function compare(
  name: string,
  shape: Shape,
  write: (doc: Doc, mutation: WorkspaceMutationContext) => void,
) {
  const scoped = await build(`owners-${name}`, shape);
  const full = await build(`owners-full-${name}`, shape);
  try {
    await run(scoped, (mutation) => write(scoped, mutation));
    await run(full, (mutation) => {
      write(full, mutation);
      propagateAllValueSources(full, mutation);
    });
    return { scoped: opacity(scoped), full: opacity(full) };
  } finally {
    await scoped.destroy();
    await full.destroy();
  }
}

describe('a write that changes what a slot renders settles it', () => {
  it('a reset of a swap override', async () => {
    const result = await compare(
      'reset',
      { bound: true, swap: 'override' },
      (doc, mutation) => {
        const page = doc.getPages()[0]!;
        const plan = planResetInstanceTargets(page.sceneGraph, {
          pageId: page.id,
          resets: [
            {
              kind: 'group',
              target: { kind: 'node', nodeId: 'i' },
              group: { kind: 'component-property', definitionId: 'slot' },
            },
          ],
        });
        expect(plan.updates).toHaveLength(1);
        resetInstanceTargets(doc, mutation, plan);
      },
    );
    expect(result.full).toBe(0.2);
    expect(result.scoped).toBe(0.2);
  });

  it('a slot bound to a swap property', async () => {
    const result = await compare(
      'ref',
      { bound: false, swap: 'value' },
      (doc, mutation) => {
        setComponentPropertyRef(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeId: 'nested',
          field: 'mainComponent',
          defId: 'slot',
        });
      },
    );
    expect(result.full).toBe(0.6);
    expect(result.scoped).toBe(0.6);
  });

  it('a slot unbound from its swap property', async () => {
    const result = await compare(
      'unref',
      { bound: true, swap: 'value' },
      (doc, mutation) => {
        setComponentPropertyRef(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeId: 'nested',
          field: 'mainComponent',
          defId: null,
        });
      },
    );
    expect(result.full).toBe(0.2);
    expect(result.scoped).toBe(0.2);
  });

  it('a removal that drops a swap to the removed set', async () => {
    const result = await compare(
      'remove-set',
      { bound: true, swap: 'override' },
      (doc, mutation) => {
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeIds: ['c'],
        });
      },
    );
    expect(result.full).toBe(0.2);
    expect(result.scoped).toBe(0.2);
  });

  it.each(['value', 'override'] as const)(
    'a removal of a set only an undeclared swap %s names',
    async (swap) => {
      const result = await compare(
        `remove-undeclared-${swap}`,
        { bound: true, undeclared: true, swap },
        (doc, mutation) => {
          removeNodesPreservingComponentInstances(doc, mutation, {
            pageId: doc.getPages()[0]!.id,
            nodeIds: ['c'],
          });
        },
      );
      expect(result.full).toBe(0.2);
      expect(result.scoped).toBe(0.2);
    },
  );

  it('a removal after the slot moved to another set and the instance was swapped to it', async () => {
    const doc = await build('owners-moved-slot', { bound: true });
    try {
      const page = doc.getPages()[0]!;
      const graph = page.sceneGraph;
      const edit = (intent: EditIntent) =>
        run(doc, (mutation) => {
          applyEditIntents(doc, mutation, {
            pageId: page.id,
            intents: [intent],
          });
        });
      await edit(
        resolveSetInstancePropertyIntent(
          graph,
          doc.componentRegistry,
          page.id,
          { instanceId: 'i', defId: 'slot', value: 'c' },
        ),
      );
      await doc.atomic('Move the slot to D', () => {
        graph.addNode(
          Object.assign(
            createTestNode('frame', {
              componentSet: { defaultVariantId: 'd-v', variantAxes: [] },
            }),
            { id: 'd' },
          ),
        );
        graph.addNode(
          Object.assign(
            createTestNode('frame', { componentVariant: { coordinates: {} } }),
            { id: 'd-v' },
          ),
          'd',
        );
        graph.moveNode('nested', 'd-v');
      });
      await edit(
        createSwitchComponentIntent(
          { kind: 'node', nodeId: 'i' },
          { pageId: page.id, componentSetId: 'd', variantId: 'd-v' },
        ),
      );
      expect(opacity(doc)).toBe(0.6);
      await run(doc, (mutation) =>
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId: page.id,
          nodeIds: ['c'],
        }),
      );
      expect(opacity(doc)).toBe(0.2);
    } finally {
      await doc.destroy();
    }
  });

  it('undoes and redoes that removal with the value it settled', async () => {
    const doc = await build('owners-undeclared-undo', {
      bound: true,
      undeclared: true,
      swap: 'value',
    });
    try {
      expect(opacity(doc)).toBe(0.6);
      await run(doc, (mutation) =>
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeIds: ['c'],
        }),
      );
      expect(opacity(doc)).toBe(0.2);
      await doc.undo.undo();
      expect(opacity(doc)).toBe(0.6);
      await doc.undo.redo();
      expect(opacity(doc)).toBe(0.2);
    } finally {
      await doc.destroy();
    }
  });

  it("a removal of the swapped set's default variant", async () => {
    const result = await compare(
      'remove-default',
      { bound: true, swap: 'value', twoVariants: true },
      (doc, mutation) => {
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeIds: ['c-v'],
        });
      },
    );
    expect(result.full).toBe(0.2);
    expect(result.scoped).toBe(0.2);
  });
});

describe('a settle reports what it resolved to the propagation options', () => {
  it('settleComponentSourceScope', async () => {
    const doc = await build('owners-options', { bound: true });
    try {
      const onConsumersResolved = vi.fn();
      await run(doc, (mutation) => {
        const pageId = doc.getPages()[0]!.id;
        mutation.scene(pageId).updateComponent('i', 'componentProperties', {
          values: { slot: 'c' },
        });
        settleComponentSourceScope(doc, mutation, [{ pageId, nodeId: 'i' }], {
          onConsumersResolved,
        });
      });
      expect(opacity(doc)).toBe(0.6);
      expect(onConsumersResolved).toHaveBeenCalledTimes(1);
    } finally {
      await doc.destroy();
    }
  });

  it('a sliced reconcile', async () => {
    const doc = await build('owners-sliced-options', {
      bound: true,
      swap: 'value',
    });
    try {
      const onConsumersResolved = vi.fn();
      await run(doc, async (mutation) => {
        // A Token the reconcile has to carry to the bound layer.
        const tokenId = parseTokenId('dark-set-size');
        mutation.tokens().setToken('dark-set', tokenId, {
          id: tokenId,
          setId: 'dark-set',
          path: 'size',
          name: 'size',
          type: 'number',
          value: { type: 'number', source: '0.7' },
        });
        await reconcileValueSourcesInSlices(
          doc,
          { kind: 'environment' },
          { budgetMs: 1000, yield: async () => {} },
          { onConsumersResolved },
        );
      });
      expect(onConsumersResolved).toHaveBeenCalledTimes(1);
      expect(opacity(doc)).toBe(0.7);
    } finally {
      await doc.destroy();
    }
  });
});

describe('a binding a removal leaves unwritable', () => {
  // `i`'s slot override names the variant `c-v` the removal takes.
  const shape: Shape = { bound: false, swap: 'slot', twoVariants: true };

  it('is diagnosed by the removal, not refused', async () => {
    const doc = await build('owners-unwritable-removal', shape);
    try {
      expect(opacity(doc)).toBe(0.6);
      await run(doc, (mutation) => {
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeIds: ['c-v'],
        });
      });
      expect(doc.getPages()[0]!.sceneGraph.getNode('c-v')).toBeUndefined();
      expect(
        doc.propertySourceDiagnostics
          .getAll()
          .map(({ consumerAddress }) => consumerAddress.sceneTarget),
      ).toEqual([target]);
    } finally {
      await doc.destroy();
    }
  });

  it('keeps it diagnosed through a Token change that reaches it, which lands', async () => {
    const doc = await build('owners-unwritable-token', shape);
    try {
      await run(doc, (mutation) => {
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeIds: ['c-v'],
        });
      });
      const tokenId = parseTokenId('dark-set-size');
      const result = await new WorkspaceActionRunner(doc).run(
        'Token',
        (mutation) => {
          const before = captureValueSourceResolutions(doc);
          mutation.tokens().setToken('dark-set', tokenId, {
            id: tokenId,
            setId: 'dark-set',
            path: 'size',
            name: 'size',
            type: 'number',
            value: { type: 'number', source: '0.7' },
          });
          propagateChangedValueSources(doc, mutation, before);
        },
      );
      expect(result.ok).toBe(true);
      expect(doc.tokenStore.getToken(tokenId)?.value).toEqual({
        type: 'number',
        source: '0.7',
      });
      expect(
        doc.propertySourceDiagnostics
          .getAll()
          .map(({ consumerAddress }) => consumerAddress.sceneTarget),
      ).toEqual([target]);
    } finally {
      await doc.destroy();
    }
  });

  it('keeps it diagnosed through an undo of an unrelated edit', async () => {
    const doc = await build('owners-unwritable-undo', shape);
    try {
      await run(doc, (mutation) => {
        removeNodesPreservingComponentInstances(doc, mutation, {
          pageId: doc.getPages()[0]!.id,
          nodeIds: ['c-v'],
        });
      });
      await doc.atomic('Rename', () =>
        doc.getPages()[0]!.sceneGraph.updateNode('a', { name: 'Renamed' }),
      );
      doc.undo.undo();
      expect(doc.getPages()[0]!.sceneGraph.getNode('a')?.name).not.toBe(
        'Renamed',
      );
      expect(
        doc.propertySourceDiagnostics
          .getAll()
          .map(({ consumerAddress }) => consumerAddress.sceneTarget),
      ).toEqual([target]);
    } finally {
      await doc.destroy();
    }
  });
});

describe('nested edit application', () => {
  it("leaves its source roots to the outermost call, settled with that call's options", async () => {
    const doc = await build('owners-nested-apply', { bound: true });
    try {
      const pageId = doc.getPages()[0]!.id;
      const slotTo = (value: string) =>
        resolveSetInstancePropertyIntent(
          doc.getPages()[0]!.sceneGraph,
          doc.componentRegistry,
          pageId,
          { instanceId: 'i', defId: 'slot', value },
        );
      let nested = false;
      const onConsumersResolved = vi.fn();
      await run(doc, (mutation) => {
        applyEditIntents(doc, mutation, {
          pageId,
          intents: [slotTo('c')],
          propagation: {
            onConsumersResolved: (...args) => {
              onConsumersResolved(...args);
              if (nested) return;
              nested = true;
              // A write the settle itself makes, with no options of its own.
              applyEditIntents(doc, mutation, {
                pageId,
                intents: [slotTo('b')],
              });
            },
          },
        });
      });
      expect(opacity(doc)).toBe(0.2);
      expect(onConsumersResolved).toHaveBeenCalledTimes(2);
    } finally {
      await doc.destroy();
    }
  });
});

describe("a set's own component", () => {
  const set = (defaultVariantId: string, axes: number) =>
    ({
      componentSet: {
        defaultVariantId,
        variantAxes: Array.from({ length: axes }, (_, index) => ({
          id: `axis-${index}`,
          name: `Axis ${index}`,
          values: [],
        })),
      },
    }) as never;
  const writes = (component: string, before: never, after: never) =>
    writesComponentSource(
      { getPage: () => undefined, getPages: () => [] },
      { pageId: 'p', nodeId: 'n', component, before, after },
    );
  it('reads a swap to a set the same write removed as a swap', () => {
    const view = { getPage: () => undefined, getPages: () => [] };
    const write = {
      pageId: 'p',
      nodeId: 'n',
      component: 'componentProperties',
      before: { componentProperties: { values: { slot: 'gone' } } } as never,
      after: {} as never,
    };
    expect(writesComponentSource(view, write)).toBe(false);
    expect(
      writesComponentSource(
        view,
        write,
        componentSetLookup(view, new Set(['gone'])),
      ),
    ).toBe(true);
  });
  it('does not open a cold page to rule out ordinary text as a swap', async () => {
    const workspaceId = 'source-lookup-cold-page';
    const seed = await WorkspaceTesting.openCompact({ workspaceId });
    const firstPageId = seed.getPages()[0]!.id;
    const coldPageId = seed.addPage('Cold');
    await seed.atomic('Add cold layer', () =>
      seed.getPage(coldPageId)!.sceneGraph.addNode(createTestNode('rect')),
    );
    const snapshot = encodeSnapshot(seed.compactDocument!.committed, {
      clocks: true,
    });
    await seed.destroy();
    const doc = await WorkspaceTesting.openCompact({
      workspaceId,
      compact: { snapshot, eagerPages: false, firstPageId },
    });
    try {
      const coldPage = doc.getPage(coldPageId)!;
      expect(coldPage.isSceneGraphLoaded).toBe(false);
      expect(
        writesComponentSource(doc, {
          pageId: firstPageId,
          nodeId: 'instance',
          component: 'componentProperties',
          before: {
            componentProperties: { values: { label: 'Old text' } },
          } as never,
          after: {
            componentProperties: { values: { label: 'New text' } },
          } as never,
        }),
      ).toBe(false);
      expect(coldPage.isSceneGraphLoaded).toBe(false);
    } finally {
      await doc.destroy();
    }
  });
  it('changes a source only through its default variant', () => {
    expect(writes('componentSet', set('v', 0), set('v', 1))).toBe(false);
    expect(writes('componentSet', set('v', 0), set('v2', 0))).toBe(true);
    expect(writes('fills', set('v', 0), set('v', 0))).toBe(false);
  });
});

describe('sliced propagation', () => {
  it('neither writes nor reports a page a peer removed between its slices', async () => {
    const doc = await build('owners-removed-page', {
      bound: true,
      swap: 'value',
    });
    try {
      const other = doc.getPage(doc.addPage('Other'))!;
      const graph = other.sceneGraph;
      await doc.atomic('Seed other', () => {
        for (let index = 0; index < 4; index++) {
          graph.addNode(
            Object.assign(
              createTestNode('rect', {
                valueSources: {
                  sources: { 'appearance:opacity': { source: '{size}' } },
                },
              }),
              { id: `r${index}` },
            ),
          );
        }
      });
      const consumers = doc.valueSourceIndex
        .getAllConsumers()
        .filter(({ pageId }) => pageId === other.id);
      expect(consumers).toHaveLength(4);
      let removed = false;
      const onConsumersResolved = vi.fn();
      let results: readonly unknown[] = [];
      await run(doc, async (mutation) => {
        results = await propagateConsumerValueSourcesInSlices(
          doc,
          mutation,
          consumers,
          {
            budgetMs: 0,
            yield: async () => {
              if (removed) return;
              removed = true;
              const peer = await WorkspaceTesting.openFromUpdate(
                { workspaceId: 'owners-removed-page-peer' },
                Y.encodeStateAsUpdate(doc.ydoc),
              );
              const vector = Y.encodeStateVector(peer.ydoc);
              peer.removePage(other.id);
              Y.applyUpdate(
                doc.ydoc,
                Y.encodeStateAsUpdate(peer.ydoc, vector),
                'remote',
              );
              await peer.destroy();
            },
          },
          { onConsumersResolved },
        );
      });
      expect(removed).toBe(true);
      // The first slice wrote r0 before the removal; nothing after it.
      expect(results).toHaveLength(1);
      expect(onConsumersResolved).not.toHaveBeenCalled();
      expect(doc.getPage(other.id)).toBeUndefined();
    } finally {
      await doc.destroy();
    }
  });
});
