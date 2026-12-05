import { expect, it } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createNode, createInstanceNode } from '@repo/engine/nodes';
import { componentLayerId, deepCloneSubtree } from '@repo/engine/scene';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';

async function copy(backend: 'yjs' | 'compact') {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'lifetime-' + backend,
    backend,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const text = createNode(
    'text',
    { componentLayer: { id: componentLayerId('label') } },
    { content: { textContent: 'Label' } },
  );
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: variant.components.transform,
  });
  await doc.atomic('Seed', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(text, variant.id);
    graph.addNode(instance);
  });
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => page,
    getGraph: () => graph,
  });
  const transfer = createWorkspaceClipboardTransfer(
    () => doc,
    () => ({
      internFont: () => 1,
      measureText: ({ revision }) => ({
        revision,
        logicalSize: { width: 123, height: 15 },
        firstLine: { blockSize: 15, baselineFromTop: 10 },
      }),
    }),
  );
  const nodes = deepCloneSubtree(graph, instance.id, 'independent');
  const rootId = nodes[0]!.id;
  const snapshot = transfer.capture(
    state,
    [{ kind: 'subtree', destinationParentId: null, rootId, nodes }],
    new Map([[rootId, instance.id]]),
  );
  const sources = [new WeakRef(doc), new WeakRef(doc.ydoc), new WeakRef(graph)];
  await doc.destroy();
  return { snapshot, sources };
}

it.each(['yjs', 'compact'] as const)(
  'releases the closed %s source while its clipboard snapshot remains available',
  async (backend) => {
    const { snapshot, sources } = await copy(backend);
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise<void>((resolve) => setImmediate(resolve));
      global.gc!();
      if (sources.every((source) => !source.deref())) break;
    }
    expect(sources.map((source) => Boolean(source.deref()))).toEqual([
      false,
      false,
      false,
    ]);
    expect(snapshot).toBeDefined();
  },
);
