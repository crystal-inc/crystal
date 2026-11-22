import { afterEach, expect, it, vi } from 'vitest';
import {
  createInstanceNode,
  createNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
} from '@repo/engine/nodes';
import { componentLayerId, deepCloneSubtree } from '@repo/engine/scene';
import { WorkspaceDoc } from '@repo/workspace';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';

const work = vi.hoisted(() => ({ resolutions: 0, conversions: 0 }));
vi.mock('@repo/engine/scene', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/engine/scene')>();
  return {
    ...actual,
    resolveInstanceTreeResult: (
      ...args: Parameters<typeof actual.resolveInstanceTreeResult>
    ) => {
      work.resolutions += 1;
      return actual.resolveInstanceTreeResult(...args);
    },
  };
});
vi.mock('y-prosemirror', async (importOriginal) => {
  const actual = await importOriginal<typeof import('y-prosemirror')>();
  return {
    ...actual,
    yXmlFragmentToProsemirrorJSON: (
      ...args: Parameters<typeof actual.yXmlFragmentToProsemirrorJSON>
    ) => {
      work.conversions += 1;
      return actual.yXmlFragmentToProsemirrorJSON(...args);
    },
  };
});

const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
});

async function fixture(copies: number) {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: `copy-work-${copies}`,
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const variant = createNode('frame');
  const set = wrapVariantInComponentSet(variant);
  const label = createNode(
    'text',
    { componentLayer: { id: componentLayerId('label') } },
    {
      content: { textContent: 'Label' },
      creationProperties: DEFAULT_TEXT_CREATION_PROPERTIES,
    },
  );
  label.components.text!.autoResize = 'auto-both';
  const plain = Array.from({ length: copies }, (_, index) => {
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: variant.components.transform,
    });
    instance.components.transform.x = index * 200;
    return instance;
  });
  const texts = Array.from({ length: copies }, (_, index) =>
    createNode('text', {}, { content: { textContent: `Text ${index}` } }),
  );
  await doc.atomic('Fixture', () => {
    graph.addNode(set);
    graph.addNode(variant, set.id);
    graph.addNode(label, variant.id);
    for (const node of [...plain, ...texts]) graph.addNode(node);
  });
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent: () => true,
    getPage: () => page,
    getGraph: () => graph,
  });
  const measureText = vi.fn(({ revision }: { revision: number }) => ({
    revision,
    logicalSize: { width: 120, height: 16 },
    firstLine: { blockSize: 16, baselineFromTop: 12 },
  }));
  const transfer = createWorkspaceClipboardTransfer(
    () => doc,
    () => ({ internFont: () => 1, measureText }),
  );
  const sources = new Map<string, string>();
  const items = [...plain, ...texts].map((source) => {
    const nodes = deepCloneSubtree(graph, source.id, 'independent');
    sources.set(nodes[0]!.id, source.id);
    return {
      kind: 'subtree' as const,
      destinationParentId: null,
      rootId: nodes[0]!.id,
      nodes,
    };
  });
  return {
    copy: () => transfer.capture(state, items, sources),
    measureText,
  };
}

it('copies occurrences without resolving or measuring them, reading each text body once', async () => {
  const counts = [];
  for (const copies of [4, 64]) {
    const { copy, measureText } = await fixture(copies);
    work.resolutions = 0;
    work.conversions = 0;
    copy();
    counts.push({
      resolutions: work.resolutions,
      measurements: measureText.mock.calls.length,
      conversions: work.conversions,
    });
  }
  const [small, large] = counts;
  // The foreign form resolves and measures on the pasting canvas.
  expect(small!.resolutions).toBe(0);
  expect(large!.resolutions).toBe(0);
  expect(small!.measurements + large!.measurements).toBe(0);
  // One ProseMirror reading per body answers its fonts, images and Tokens.
  expect(large!.conversions - small!.conversions).toBe(64 - 4);
});
