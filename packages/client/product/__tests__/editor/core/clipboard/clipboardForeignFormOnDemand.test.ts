import { afterEach, expect, it, vi } from 'vitest';
import {
  createNode,
  createInstanceNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { deepCloneSubtree, componentLayerId } from '@repo/engine/scene';
import { WorkspaceDoc } from '@repo/workspace';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';

const materialized = vi.hoisted(() => ({ calls: 0 }));
vi.mock(
  '@/features/editor/core/clipboard/materializeClipboardComponents',
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import('@/features/editor/core/clipboard/materializeClipboardComponents')
      >();
    return {
      materializeClipboardComponents: (
        ...args: Parameters<typeof original.materializeClipboardComponents>
      ) => {
        materialized.calls += 1;
        return original.materializeClipboardComponents(...args);
      },
    };
  },
);

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
  materialized.calls = 0;
});

async function documentState(workspaceId: string) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => page,
    getGraph: () => page.sceneGraph,
  });
  return {
    doc,
    page,
    state,
    clipboard: createWorkspaceClipboardTransfer(() => doc),
  };
}

it('derives the form another file receives only when another file pastes it', async () => {
  const source = await documentState('lazy-foreign-source');
  const variant = createNode('frame', {
    transform: { x: 0, y: 0, width: 40, height: 30, rotation: 0 },
  });
  const set = wrapVariantInComponentSet(variant);
  const instances = Array.from({ length: 20 }, (_, index) =>
    createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { x: index * 50, y: 100, width: 40, height: 30, rotation: 0 },
    }),
  );
  await source.doc.atomic('Fixture', () => {
    source.page.sceneGraph.addNode(set);
    source.page.sceneGraph.addNode(variant, set.id);
    for (const instance of instances) source.page.sceneGraph.addNode(instance);
  });
  const sourceNodeIds = new Map<string, string>();
  const items = instances.map((instance) => {
    const nodes = deepCloneSubtree(
      source.page.sceneGraph,
      instance.id,
      'independent',
    );
    sourceNodeIds.set(nodes[0]!.id, instance.id);
    return {
      kind: 'subtree' as const,
      destinationParentId: null,
      rootId: nodes[0]!.id,
      nodes,
    };
  });

  const snapshot = source.clipboard.capture(source.state, items, sourceNodeIds);
  // A copy pays for none of it, however many instances it holds.
  expect(materialized.calls).toBe(0);
  // A paste into its own file uses the copy as it is.
  const own = await source.clipboard.preparePaste(source.state, snapshot);
  expect(own.items).toBe(items);
  expect(materialized.calls).toBe(0);

  // The source changes and closes; another file still receives the copy as it
  // was, its instances frozen into local components.
  await source.doc.atomic('Edit after copy', () =>
    source.page.sceneGraph.updateComponent(variant.id, 'transform', {
      width: 90,
    }),
  );
  await source.doc.destroy();
  const target = await documentState('lazy-foreign-target');
  const [foreign, concurrent] = await Promise.all([
    target.clipboard.preparePaste(target.state, snapshot),
    target.clipboard.preparePaste(target.state, snapshot),
  ]);
  expect(concurrent.items).toEqual(foreign.items);
  expect(materialized.calls).toBe(1);
  const roots = foreign.items.flatMap((item) =>
    item.kind === 'subtree' ? [item.nodes[0]!] : [],
  );
  expect(roots).toHaveLength(20);
  for (const root of roots) {
    expect(root.components.componentSet).toBeDefined();
    expect(root.components.instance).toBeUndefined();
  }
  const variants = foreign.items.flatMap((item) =>
    item.kind === 'subtree' ? item.nodes.slice(1, 2) : [],
  );
  for (const local of variants)
    expect(local.components.transform.width).toBe(40);
  // Derived once, then reused.
  await target.clipboard.preparePaste(target.state, snapshot);
  expect(materialized.calls).toBe(1);
});

it('pastes a component occurrence after source close without importing assets of an unused variant', async () => {
  const source = await documentState('component-assets-source');
  const target = await documentState('component-assets-target');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const otherVariant = createNode('frame', {
    componentVariant: variant.components.componentVariant,
    fills: {
      fills: [
        {
          paint: {
            type: 'image',
            imageHash: 'other-variant-image',
            scaleMode: 'fill',
          },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  await source.doc.atomic('Fixture', () => {
    const graph = source.page.sceneGraph;
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(otherVariant, set.id);
    graph.addNode(instance);
  });
  const nodes = deepCloneSubtree(
    source.page.sceneGraph,
    instance.id,
    'independent',
  );
  const rootId = nodes[0]!.id;
  const snapshot = source.clipboard.capture(
    source.state,
    [{ kind: 'subtree', destinationParentId: null, rootId, nodes }],
    new Map([[rootId, instance.id]]),
  );
  await source.doc.destroy();
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  expect(result.items).toHaveLength(1);
  expect(target.doc.hasImage('other-variant-image')).toBe(false);
});

it('preserves source-measured auto-sized text without retaining its renderer for foreign paste', async () => {
  const source = await documentState('instance-text-source');
  const target = await documentState('instance-text-target');
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const label = createNode(
    'text',
    { componentLayer: { id: componentLayerId('label') } },
    {
      content: { textContent: 'Source text' },
      creationProperties: DEFAULT_TEXT_CREATION_PROPERTIES,
    },
  );
  label.components.text!.autoResize = 'auto-both';
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  const graph = source.page.sceneGraph;
  await source.doc.atomic('Fixture', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    graph.addNode(instance);
  });
  const measure = vi.fn(({ revision }: { revision: number }) => ({
    revision,
    logicalSize: { width: 213, height: 31 },
    firstLine: { blockSize: 31, baselineFromTop: 20 },
  }));
  const transfer = createWorkspaceClipboardTransfer(
    () => source.doc,
    () => ({ internFont: () => 1, measureText: measure }),
  );
  const nodes = deepCloneSubtree(graph, instance.id, 'independent');
  const rootId = nodes[0]!.id;
  const snapshot = transfer.capture(
    source.state,
    [{ kind: 'subtree', destinationParentId: null, rootId, nodes }],
    new Map([[rootId, instance.id]]),
  );
  expect(measure).toHaveBeenCalled();
  expect(materialized.calls).toBe(0);
  await source.doc.destroy();
  measure.mockImplementation(() => {
    throw Error('Source renderer closed');
  });
  const result = await target.clipboard.preparePaste(target.state, snapshot);
  const labelCopy = result.items
    .flatMap((item) => (item.kind === 'subtree' ? item.nodes : []))
    .find((node) => node.components.text);
  expect(labelCopy?.components.transform).toMatchObject({
    width: 213,
    height: 31,
  });
});
