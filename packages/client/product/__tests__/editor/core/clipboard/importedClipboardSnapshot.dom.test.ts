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

async function editorFor(
  workspaceId: string,
  isCurrent = () => true,
) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const state = createStateProvider({
    document: doc,
    state: mainCanvasViewState,
    signal: new AbortController().signal,
    isCurrent,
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

it('publishes a browser capture without writing the clipboard and pastes its exact assets into two workspaces', async () => {
  const ir = await convertWebLayersToSourceIR(capturedCard);
  expect(ir.assets.size).toBe(2);
  const failures = vi.spyOn(console, 'error');
  let active: 'first' | 'second' = 'first';
  const first = await editorFor('browser-copy-first', () => active === 'first');
  const second = await editorFor(
    'browser-copy-second',
    () => active === 'second',
  );
  const sourceIds = new Set(ir.pages[0]!.nodes.map((node) => node.id));

  copyCapturedLayers(ir);
  await pasteFromKeyboard(first.interactionTasks);
  await second.interactionTasks.awaitCurrentTasks();
  expect(second.graph.getAllNodes().size).toBe(0);
  for (const hash of ir.assets.keys())
    expect(second.doc.getImage(hash)).toBeNull();
  expect(writeText).not.toHaveBeenCalled();

  function checkAssets({ doc, graph }: Awaited<ReturnType<typeof editorFor>>) {
    expect(graph.getRootIds()).toHaveLength(1);
    const [rootId] = graph.getRootIds();
    expect(sourceIds.has(rootId!)).toBe(false);
    const root = graph.getNode(rootId!)!;
    expect(root.name).toBe('Card');
    const fill = root.components.fills?.fills[0]?.paint;
    expect(fill?.type).toBe('image');
    const [photo] = graph.getChildren(rootId!);
    expect(photo?.name).toBe('Photo');
    const backgroundHash = fill?.type === 'image' ? fill.imageHash : undefined;
    const photoHash = photo!.components.image!.src;
    expect(new Set([backgroundHash, photoHash])).toEqual(
      new Set(ir.assets.keys()),
    );
    for (const [hash, bytes] of ir.assets)
      expect(doc.getImage(hash)).toEqual(bytes);
    return root.id;
  }

  const firstRoot = checkAssets(first);
  handlers.shift()!.destroy();

  active = 'second';
  await pasteFromKeyboard(second.interactionTasks);
  expect(checkAssets(second)).not.toBe(firstRoot);
  expect(checkAssets(first)).toBe(firstRoot);
  expect(failures).not.toHaveBeenCalled();
  expect(writeText).not.toHaveBeenCalled();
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
    });
    // An import creates no behavior, so the scene does not switch variants.
    expect(instance.components.instance!.interactiveVariants).toBeUndefined();
    expect(family.components.componentSet!.defaultVariantId).toBe(
      variants[0]!.id,
    );
    expect(variants).toHaveLength(2);
    expect(website.components.transform).toMatchObject({
      width: 900,
      // The scene's pinned scroll distance (1200) is taken out of the page.
      height: 1800,
    });
    // The set stands 160 beside the website; its first scene sits inside its inset.
    expect(
      family.components.transform.x +
        variants[0]!.components.transform.x -
        website.components.transform.x,
    ).toBe(1080);
    const sourceIds = new Set(ir.pages[0]!.nodes.map((node) => node.id));
    const pastedNodes = roots.flatMap((root) => [
      root,
      ...target.graph.getDescendants(root.id),
    ]);
    expect(pastedNodes.every((node) => !sourceIds.has(node.id))).toBe(true);
    expect(pastedNodes.every((node) => !node.components.behavior)).toBe(true);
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
    // Only the instance's own variant is exported: an import makes no variant switch.
    expect(exported.html).not.toContain('Edited second scene');
    expect([...target.state.getSelection().targets.values()]).toEqual([
      nodeSceneTarget(website.id),
    ]);
  },
);

it('clears the system clipboard within the gesture and reports synchronous refusal or missing clipboard', async () => {
  const cleared = beginClipboardCopy();

  // No await yet: the write must be requested inside the user's gesture.
  expect(writeText).toHaveBeenCalledExactlyOnceWith('');
  await expect(cleared).resolves.toBeUndefined();

  writeText.mockClear();
  writeText.mockImplementationOnce(() => {
    throw new Error('NotAllowedError');
  });
  let refused: Promise<void> | undefined;
  expect(() => {
    refused = beginClipboardCopy();
  }).not.toThrow();
  expect(writeText).toHaveBeenCalledExactlyOnceWith('');
  await expect(refused).rejects.toThrow('NotAllowedError');

  writeText.mockClear();
  Reflect.deleteProperty(navigator, 'clipboard');
  await expect(beginClipboardCopy()).rejects.toThrow(
    'The system clipboard is unavailable',
  );
  expect(writeText).not.toHaveBeenCalled();
});
