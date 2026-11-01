import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
import { serializeNodesToHtml } from '@repo/engine/html-export';
import {
  encodeNativeSceneSnapshot,
  parseNativeSceneSnapshot,
} from '@repo/engine/serialization';
import { createTestComponentIndex } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import {
  ClipboardHandler,
  InteractionTaskScope,
  setInternalClipboard,
  type SharedEngineContext,
} from '@repo/renderer';
import { WorkspaceDoc } from '@repo/workspace';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { SAMPLE_ASSET_DATA_URL } from '@repo/workspace/web-import/testing';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { createWorkspaceClipboardTransfer } from '@/features/editor/core/clipboard/createWorkspaceClipboardTransfer';
import {
  beginClipboardCopy,
  copyCapturedLayers,
} from '@/features/editor/core/clipboard/importedClipboardSnapshot';

/** A second, distinct payload so the background and the photo are two assets. */
const BACKGROUND_DATA_URL = 'data:image/png;base64,AAECAwQFBgc=';

/** A captured card: a background-image frame holding one photo element. */
const capturedCard: WebImportLayerTree = {
  root: {
    kind: 'frame',
    name: 'Card',
    rect: { x: 0, y: 0, width: 300, height: 200 },
    opacity: 1,
    fills: [{ type: 'image', assetId: 'bg' }],
    cornerRadius: 0,
    children: [
      {
        kind: 'image',
        name: 'Photo',
        rect: { x: 20, y: 20, width: 120, height: 80 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        assetId: 'photo',
      },
    ],
  },
  assets: [
    { id: 'bg', dataUrl: BACKGROUND_DATA_URL },
    { id: 'photo', dataUrl: SAMPLE_ASSET_DATA_URL },
  ],
};

const documents: WorkspaceDoc[] = [];
const handlers: ClipboardHandler[] = [];
const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  writeText.mockReset().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
});

afterEach(async () => {
  for (const handler of handlers.splice(0)) handler.destroy();
  for (const doc of documents.splice(0)) await doc.destroy();
  setInternalClipboard([]);
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.restoreAllMocks();
});

async function editorFor(workspaceId: string) {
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
  const interactionTasks = new InteractionTaskScope();
  const handler = new ClipboardHandler({
    clipboardTransfer: createWorkspaceClipboardTransfer(() => doc),
  });
  handlers.push(handler);
  const canvas = document.createElement('canvas');
  handler.init({
    canvas,
    interactionTasks,
    state,
  } as unknown as SharedEngineContext);
  return { doc, graph: page.sceneGraph, interactionTasks, canvas, state };
}

/** ⌘V with nothing external on the OS clipboard, as after a canvas copy. */
async function pasteFromKeyboard(tasks: InteractionTaskScope) {
  const event = new Event('paste', { cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: { items: [] as unknown as DataTransferItemList },
  });
  window.dispatchEvent(event);
  await tasks.awaitCurrentTasks();
}

it('pastes a copied browser capture with every image it references', async () => {
  const ir = await convertWebLayersToSourceIR(capturedCard);
  expect(ir.assets.size).toBe(2);
  const failures = vi.spyOn(console, 'error');
  const target = await editorFor('browser-copy-target');

  copyCapturedLayers(ir);
  await pasteFromKeyboard(target.interactionTasks);

  expect(failures).not.toHaveBeenCalled();
  for (const hash of ir.assets.keys())
    expect(target.doc.getImage(hash)).toEqual(ir.assets.get(hash));
  const [rootId] = target.graph.getRootIds();
  expect(target.graph.getRootIds()).toHaveLength(1);
  const root = target.graph.getNode(rootId!)!;
  expect(root.name).toBe('Card');
  const fill = root.components.fills?.fills[0]?.paint;
  expect(
    fill?.type === 'image' && target.doc.getImage(fill.imageHash),
  ).toBeTruthy();
  const [photo] = target.graph.getChildren(rootId!);
  expect(photo?.name).toBe('Photo');
  expect(target.doc.getImage(photo!.components.image!.src)).toBeTruthy();
});

it('pastes the same capture into two workspaces as independent copies', async () => {
  const ir = await convertWebLayersToSourceIR(capturedCard);
  const first = await editorFor('browser-copy-first');
  const second = await editorFor('browser-copy-second');

  copyCapturedLayers(ir);
  await pasteFromKeyboard(first.interactionTasks);
  handlers.shift()!.destroy();
  await pasteFromKeyboard(second.interactionTasks);

  const [firstRoot] = first.graph.getRootIds();
  const [secondRoot] = second.graph.getRootIds();
  expect(firstRoot).toBeDefined();
  expect(secondRoot).toBeDefined();
  expect(firstRoot).not.toBe(secondRoot);
  const sourceIds = new Set(ir.pages[0]!.nodes.map((node) => node.id));
  expect(sourceIds.has(firstRoot!)).toBe(false);
  expect(sourceIds.has(secondRoot!)).toBe(false);
});

it.each([false, true])(
  'pastes an imported interactive scene with its editable sibling definitions (visible viewport: %s)',
  async (visibleViewport) => {
    const captured: WebImportLayerTree = {
      root: {
        kind: 'frame',
        name: 'Website',
        rect: { x: 0, y: 0, width: 900, height: 3000 },
        opacity: 1,
        fills: [],
        cornerRadius: 0,
        children: [
          {
            kind: 'frame',
            name: 'Product tour',
            rect: { x: 0, y: 0, width: 900, height: 600 },
            opacity: 1,
            fills: [],
            cornerRadius: 0,
            interaction: {
              sourceKey: 1,
              scrollScene: {
                start: 0,
                activeEnd: 1200,
                end: 1800,
                top: 0,
                initialIndex: 0,
                states: [
                  { sourceKey: 2, from: 0 },
                  { sourceKey: 4, from: 600 },
                ],
                controls: [
                  { sourceKey: 22, action: 'next' },
                  { sourceKey: 24, action: 'previous' },
                ],
              },
            },
            children: [2, 4].map((sourceKey, index) => ({
              kind: 'frame',
              name: `Scene ${index + 1}`,
              rect: { x: 0, y: 0, width: 900, height: 600 },
              opacity: 1,
              fills: [],
              cornerRadius: 0,
              interaction: { sourceKey },
              children: [
                {
                  kind: 'rect',
                  name: `Editable scene content ${index + 1}`,
                  rect: { x: 20, y: 20, width: 100, height: 100 },
                  opacity: 1,
                  fills: [],
                  cornerRadius: 0,
                  interaction: {
                    sourceKey: sourceKey + 1,
                    originSourceKey: 10,
                  },
                },
                {
                  kind: 'rect',
                  name: `Scene control ${index + 1}`,
                  rect: { x: 140, y: 20, width: 40, height: 40 },
                  opacity: 1,
                  fills: [],
                  cornerRadius: 0,
                  interaction: { sourceKey: sourceKey + 20 },
                },
              ],
            })),
          },
        ],
      },
      assets: [],
    };
    const ir = await convertWebLayersToSourceIR(captured, {
      inferAutoLayout: false,
    });
    const target = await editorFor('browser-scene-copy');
    target.state.select([]);
    if (visibleViewport) {
      vi.spyOn(target.canvas, 'getBoundingClientRect').mockReturnValue(
        DOMRect.fromRect({ width: 800, height: 600 }),
      );
    }
    const failures = vi.spyOn(console, 'error');
    copyCapturedLayers(ir);

    await pasteFromKeyboard(target.interactionTasks);

    expect(failures).not.toHaveBeenCalled();
    const roots = target.graph
      .getRootIds()
      .map((id) => target.graph.getNode(id)!);
    const website = roots.find((node) => node.name === 'Website')!;
    const family = roots.find((node) => node.components.componentSet)!;
    const instance = target.graph.getChildren(website.id)[0]!;
    const variants = target.graph.getChildren(family.id);
    expect(instance.components.instance).toMatchObject({
      componentSetId: family.id,
      variantId: variants[0]!.id,
      interactiveVariants: true,
    });
    expect(family.components.componentSet!.defaultVariantId).toBe(
      variants[0]!.id,
    );
    expect(variants).toHaveLength(2);
    expect(website.components.transform).toMatchObject({
      width: 900,
      height: 3000,
    });
    // Component-set chrome derives an outer inset during placement. The first
    // editable scene keeps its captured world offset beside the website.
    expect(
      family.components.transform.x +
        variants[0]!.components.transform.x -
        website.components.transform.x,
    ).toBe(1060);
    const sourceIds = new Set(ir.pages[0]!.nodes.map((node) => node.id));
    const pastedNodes = roots.flatMap((root) => [
      root,
      ...target.graph.getDescendants(root.id),
    ]);
    expect(pastedNodes.every((node) => !sourceIds.has(node.id))).toBe(true);
    const sceneBehavior = instance.components.behavior!.entries.find(
      (entry) => entry.title === 'Imported scroll scene',
    )!;
    const originalBehavior = ir.pages[0]!.nodes.find(
      (node) => node.components.instance,
    )!.components.behavior!.entries.find(
      (entry) => entry.title === 'Imported scroll scene',
    )!;
    expect(sceneBehavior.js).toBe(originalBehavior.js);
    expect(sceneBehavior.nodeRefs).toMatchObject({
      variant0: variants[0]!.id,
      variant1: variants[1]!.id,
      control0: target.graph.getChildren(variants[0]!.id)[1]!.id,
      control1: target.graph.getChildren(variants[1]!.id)[1]!.id,
    });
    for (const node of pastedNodes)
      for (const behavior of node.components.behavior?.entries ?? [])
        for (const referencedId of Object.values(behavior.nodeRefs ?? {})) {
          expect(target.graph.getNode(referencedId)).toBeDefined();
          expect(sourceIds.has(referencedId)).toBe(false);
        }
    expect(() =>
      parseNativeSceneSnapshot(
        encodeNativeSceneSnapshot(target.graph, target.graph.getRootIds()),
      ),
    ).not.toThrow();
    const secondContent = target.graph.getChildren(variants[1]!.id)[0]!;
    target.graph.updateNode(secondContent.id, { name: 'Edited second scene' });
    const exported = serializeNodesToHtml(target.graph, [website.id], {
      scene: {
        pageId: 'page',
        components: createTestComponentIndex(target.graph),
      },
      behavior: { host: 'standalone' },
    });
    expect(exported.ok).toBe(true);
    if (!exported.ok) throw new Error(exported.error.kind);
    expect(exported.html).toContain('Editable scene content 1');
    expect(exported.html).toContain('Edited second scene');
    expect([...target.state.getSelection().targets.values()]).toEqual([
      nodeSceneTarget(website.id),
    ]);
  },
);

it('publishes the capture without touching the system clipboard', async () => {
  const ir = await convertWebLayersToSourceIR(capturedCard);
  const target = await editorFor('browser-copy-publish-only');

  copyCapturedLayers(ir);
  await pasteFromKeyboard(target.interactionTasks);

  expect(writeText).not.toHaveBeenCalled();
  expect(target.graph.getRootIds()).toHaveLength(1);
});

it('clears the system clipboard synchronously when a copy begins', async () => {
  const cleared = beginClipboardCopy();

  // No await yet: the write must be requested inside the user's gesture.
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(writeText).toHaveBeenCalledWith('');
  await expect(cleared).resolves.toBeUndefined();
});

it('rejects a copy begun where the system clipboard is unavailable', async () => {
  Reflect.deleteProperty(navigator, 'clipboard');

  await expect(beginClipboardCopy()).rejects.toThrow(
    'The system clipboard is unavailable',
  );
});

it('turns a synchronously throwing clipboard write into a rejection', async () => {
  writeText.mockImplementationOnce(() => {
    throw new Error('NotAllowedError');
  });

  let cleared: Promise<void> | undefined;
  expect(() => {
    cleared = beginClipboardCopy();
  }).not.toThrow();
  await expect(cleared).rejects.toThrow('NotAllowedError');
});
