import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebImportLayerTree } from '@repo/api-contracts';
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
  handler.init({
    canvas: document.createElement('canvas'),
    interactionTasks,
    state,
  } as unknown as SharedEngineContext);
  return { doc, graph: page.sceneGraph, interactionTasks };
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
