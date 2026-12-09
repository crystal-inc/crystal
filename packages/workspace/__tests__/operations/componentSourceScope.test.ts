/**
 * Swapping the source a slot renders moves the Token Theme chain of the layers
 * drawn through it: their bound overrides resolve again, as after a full
 * propagation, without the whole document.
 */
import { describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import {
  createSwitchComponentIntent,
  type EditIntent,
} from '@repo/engine/operations';
import {
  componentLayerId,
  resolveSceneTarget,
  type SceneTarget,
} from '@repo/engine/scene';
import { parseTokenId } from '@repo/engine/tokens';
import { WorkspaceTesting } from '../../src/testing';
import { WorkspaceActionRunner } from '../../src/mutations/WorkspaceActionRunner';
import type { WorkspaceMutationContext } from '../../src/mutations';
import { applyEditIntents } from '../../src/operations/applyEditIntents';
import { resolveSetInstancePropertyIntent } from '../../src/operations/resolveSetInstancePropertyIntent';
import { propagateAllValueSources } from '../../src/operations/values/propagateValueSources';
import { setPropertySource } from '../../src/operations/values/setPropertySource';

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

/** A's slot shows B by default; C's layer carries a dark Theme override, B's none. */
async function build(
  workspaceId: string,
  backend: 'yjs' | 'compact',
  bound: boolean,
): Promise<Doc> {
  const doc =
    backend === 'compact'
      ? await WorkspaceTesting.openCompact({ workspaceId })
      : await WorkspaceTesting.open({ workspaceId });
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
    for (const id of ['b', 'c', 'd', 'a']) {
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
                      {
                        id: 'shown',
                        name: 'Shown',
                        type: 'boolean',
                        defaultValue: true,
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
              ...(bound
                ? { componentPropertyRefs: { mainComponent: 'slot' } }
                : {}),
            }),
            { id: 'nested' },
          ),
          'a-v',
        );
      } else {
        // D draws no layer at the bound layer's path.
        graph.addNode(
          Object.assign(
            createTestNode('rect', {
              componentLayer: {
                id: id === 'd' ? componentLayerId('other-layer') : LAYER,
              },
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
  await run(doc, (mutation) => {
    const result = setPropertySource(doc, mutation, {
      pageId: page.id,
      sceneTarget: target,
      bindingTarget: { kind: 'appearance', field: 'opacity' },
      authoredSource: '{size}',
    });
    if (!result.ok) throw new Error(JSON.stringify(result));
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

const swaps: Record<string, (doc: Doc) => EditIntent> = {
  property: (doc) =>
    resolveSetInstancePropertyIntent(
      doc.getPages()[0]!.sceneGraph,
      doc.componentRegistry,
      doc.getPages()[0]!.id,
      { instanceId: 'i', defId: 'slot', value: 'c' },
    ),
  switch: (doc) =>
    createSwitchComponentIntent(
      { kind: 'instance-layer', instanceId: 'i', layerPath: [NESTED] },
      { pageId: doc.getPages()[0]!.id, componentSetId: 'c', variantId: 'c-v' },
    ),
};

describe('a swap re-resolves the layers drawn through the slot', () => {
  for (const backend of ['yjs', 'compact'] as const) {
    for (const [name, swap] of Object.entries(swaps)) {
      it(`${name} swap, ${backend}`, async () => {
        // A slot bound to a property follows the property, not a source override.
        const bound = name === 'property';
        const doc = await build(
          `source-scope-${name}-${backend}`,
          backend,
          bound,
        );
        const full = await build(
          `source-scope-full-${name}-${backend}`,
          backend,
          bound,
        );
        try {
          expect(opacity(doc)).toBe(0.2);
          await run(doc, (mutation) => {
            const pageId = doc.getPages()[0]!.id;
            applyEditIntents(doc, mutation, { pageId, intents: [swap(doc)] });
          });
          await run(full, (mutation) => {
            applyEditIntents(full, mutation, {
              pageId: full.getPages()[0]!.id,
              intents: [swap(full)],
            });
            propagateAllValueSources(full, mutation);
          });
          expect(opacity(full)).toBe(0.6);
          expect(opacity(doc)).toBe(0.6);
        } finally {
          await doc.destroy();
          await full.destroy();
        }
      });
    }
  }
});

describe('a write that cannot move a source', () => {
  for (const backend of ['yjs', 'compact'] as const) {
    it(`settles nothing: text and boolean property values, ${backend}`, async () => {
      const doc = await build(`source-scope-inert-${backend}`, backend, true);
      try {
        const pageId = doc.getPages()[0]!.id;
        const set = (defId: string, value: string | boolean) =>
          resolveSetInstancePropertyIntent(
            doc.getPages()[0]!.sceneGraph,
            doc.componentRegistry,
            pageId,
            { instanceId: 'i', defId, value },
          );
        const walk = vi.spyOn(doc.valueSourceIndex, 'getConsumersForNode');
        await run(doc, (mutation) =>
          applyEditIntents(doc, mutation, {
            pageId,
            intents: [set('label', 'Buy now'), set('shown', false)],
          }),
        );
        expect(
          JSON.stringify(
            doc.getPages()[0]!.sceneGraph.getNode('i')?.components,
          ),
        ).toContain('Buy now');
        expect(walk).not.toHaveBeenCalled();
        // A swap in the same kind of write still settles.
        await run(doc, (mutation) =>
          applyEditIntents(doc, mutation, {
            pageId,
            intents: [set('slot', 'c')],
          }),
        );
        expect(walk).toHaveBeenCalled();
        expect(opacity(doc)).toBe(0.6);
      } finally {
        await doc.destroy();
      }
    });
  }
});

describe('a swap through locked source layers', () => {
  for (const backend of ['yjs', 'compact'] as const) {
    it(`re-resolves the bound layer with no diagnostic, ${backend}`, async () => {
      const doc = await build(`source-scope-locked-${backend}`, backend, true);
      try {
        await doc.atomic('Lock', () => {
          for (const id of ['b-child', 'c-child'])
            doc
              .getPages()[0]!
              .sceneGraph.updateComponent(id, 'appearance', { locked: true });
        });
        const pageId = doc.getPages()[0]!.id;
        await run(doc, (mutation) =>
          applyEditIntents(doc, mutation, {
            pageId,
            intents: [
              resolveSetInstancePropertyIntent(
                doc.getPages()[0]!.sceneGraph,
                doc.componentRegistry,
                pageId,
                { instanceId: 'i', defId: 'slot', value: 'c' },
              ),
            ],
          }),
        );
        expect(opacity(doc)).toBe(0.6);
        expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
      } finally {
        await doc.destroy();
      }
    });
  }
});

describe('a binding the new source no longer draws', () => {
  for (const backend of ['yjs', 'compact'] as const) {
    it(`is diagnosed, and the swap lands, ${backend}`, async () => {
      const doc = await build(`source-scope-stale-${backend}`, backend, true);
      try {
        const pageId = doc.getPages()[0]!.id;
        const slotTo = (value: string) =>
          resolveSetInstancePropertyIntent(
            doc.getPages()[0]!.sceneGraph,
            doc.componentRegistry,
            pageId,
            { instanceId: 'i', defId: 'slot', value },
          );
        await run(doc, (mutation) =>
          applyEditIntents(doc, mutation, { pageId, intents: [slotTo('d')] }),
        );
        expect(
          JSON.stringify(
            doc.getPages()[0]!.sceneGraph.getNode('i')?.components,
          ),
        ).toContain('"value":"d"');
        expect(
          doc.propertySourceDiagnostics
            .getAll()
            .map(({ consumerAddress }) => consumerAddress.sceneTarget),
        ).toEqual([target]);
        // Undo restores the drawn layer and its value; redo takes them away again.
        doc.undo.undo();
        expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
        doc.undo.redo();
        expect(
          doc.propertySourceDiagnostics
            .getAll()
            .map(({ consumerAddress }) => consumerAddress.sceneTarget),
        ).toEqual([target]);
        // Swapping back makes the binding resolve again.
        await run(doc, (mutation) =>
          applyEditIntents(doc, mutation, { pageId, intents: [slotTo('c')] }),
        );
        expect(opacity(doc)).toBe(0.6);
        expect(doc.propertySourceDiagnostics.getAll()).toEqual([]);
      } finally {
        await doc.destroy();
      }
    });
  }
});
