import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
  textFragmentToPmJson,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import type { ImagePaint } from '@repo/paint';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { componentLayerId } from '@repo/engine/scene';
import { getImageDimensions, readFileAsDataURL } from '@repo/shared';
import { ClipboardHandler } from '../../src/interactions/handlers/ClipboardHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import {
  getInternalClipboard,
  setInternalClipboard,
} from '../../src/shortcuts/actions';
import { createCreationPropertiesResolver } from '../../src/types';
import {
  nodeIdsFromTargets,
  nodeSelection,
  targetSelection,
} from '../_sceneSelection';

vi.mock('@repo/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@repo/shared')>();
  return {
    ...actual,
    readFileAsDataURL: vi.fn(),
    getImageDimensions: vi.fn(),
  };
});

const mockedReadFileAsDataURL = vi.mocked(readFileAsDataURL);
const mockedGetImageDimensions = vi.mocked(getImageDimensions);

describe('ClipboardHandler reset boundary', () => {
  const handlers: ClipboardHandler[] = [];

  afterEach(() => {
    for (const handler of handlers.splice(0)) handler.destroy();
    setInternalClipboard([]);
  });

  it('does not partially copy the concrete node in a mixed exact selection', () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(node);
    const interactionTasks = new InteractionTaskScope();
    const canvas = document.createElement('canvas');
    const setData = vi.fn();
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () =>
          targetSelection([
            { kind: 'node', nodeId: node.id },
            {
              kind: 'instance-layer',
              instanceId: 'instance-a',
              layerPath: [componentLayerId('layer-a')],
            },
          ]),
      },
    } as unknown as SharedEngineContext);
    const event = new Event('copy', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', { value: { setData } });

    window.dispatchEvent(event);

    expect(getInternalClipboard()).toEqual([]);
    expect(event.defaultPrevented).toBe(false);
    expect(setData).not.toHaveBeenCalled();
  });

  it('pastes an external image into the single selected fill-capable node', async () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      fills: {
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 0.5,
            visible: true,
          },
          {
            paint: { type: 'solid', color: { r: 0, g: 0, b: 1, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    graph.addNode(rect);
    const selection = nodeSelection([rect.id]);
    const imagePaint: ImagePaint = {
      type: 'image',
      imageHash: 'pasted-image',
      scaleMode: 'fill',
    };
    const stageImagePaint = vi.fn(async () => imagePaint);
    const interactionTasks = new InteractionTaskScope();
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const commit = vi.fn(
      async (_label: string, action: (scene: typeof graph) => void) => {
        action(graph);
      },
    );
    const select = vi.fn();
    const handler = new ClipboardHandler({ stageImagePaint });
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () => selection,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        getGraph: () => graph,
        commit,
        select,
      },
    } as unknown as SharedEngineContext);

    const file = new File(['image'], 'paste.png', { type: 'image/png' });
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => file,
          },
        ],
      },
    });

    window.dispatchEvent(event);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

    expect(stageImagePaint).toHaveBeenCalledWith(file);
    expect(graph.getNode(rect.id)?.components.fills?.fills).toEqual([
      { paint: imagePaint, opacity: 1, visible: true },
    ]);
    expect(commit).toHaveBeenCalledWith(
      'Paste image as fill',
      expect.any(Function),
    );
    expect(select).not.toHaveBeenCalled();
  });

  it('does not partially replace a node fill in a mixed exact selection', async () => {
    const graph = createStandaloneSceneGraph();
    const rect = createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 80, rotation: 0 },
      fills: {
        fills: [
          {
            paint: { type: 'solid', color: { r: 1, g: 0, b: 0, a: 1 } },
            opacity: 1,
            visible: true,
          },
        ],
      },
    });
    graph.addNode(rect);
    const stageImagePaint = vi.fn(
      async (): Promise<ImagePaint> => ({
        type: 'image',
        imageHash: 'pasted-image',
        scaleMode: 'fill',
      }),
    );
    mockedReadFileAsDataURL.mockResolvedValue('data:image/png;base64,AA==');
    mockedGetImageDimensions.mockResolvedValue({ width: 40, height: 20 });
    const commit = vi.fn(async (_label: string, action: () => void) => {
      action();
    });
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const handler = new ClipboardHandler({ stageImagePaint });
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks: new InteractionTaskScope(),
      state: {
        getSelection: () =>
          targetSelection([
            { kind: 'node', nodeId: rect.id },
            {
              kind: 'instance-layer',
              instanceId: 'instance-a',
              layerPath: [componentLayerId('layer-a')],
            },
          ]),
        getGraph: () => graph,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        commit,
        select: vi.fn(),
      },
    } as unknown as SharedEngineContext);

    const file = new File(['image'], 'paste.png', { type: 'image/png' });
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'file',
            type: 'image/png',
            getAsFile: () => file,
          },
        ],
      },
    });
    window.dispatchEvent(event);

    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

    expect(stageImagePaint).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledWith('Add image', expect.any(Function));
    expect(graph.getNode(rect.id)?.components.fills?.fills[0]?.paint).toEqual({
      type: 'solid',
      color: { r: 1, g: 0, b: 0, a: 1 },
    });
    expect(graph.getAllNodes().size).toBe(2);
  });

  it('tracks delayed paste detection and refuses to commit after its generation is reset', async () => {
    const interactionTasks = new InteractionTaskScope();
    const commit = vi.fn(async () => undefined);
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () => nodeSelection(),
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        commit,
      },
    } as any);

    let provideText!: (text: string) => void;
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'string',
            type: 'text/plain',
            getAsString(callback: (text: string) => void) {
              provideText = callback;
            },
          },
        ],
      },
    });

    window.dispatchEvent(event);
    let drained = false;
    const reset = interactionTasks.beginReset().then(() => {
      drained = true;
    });

    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(drained).toBe(false);

    provideText(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" /></svg>',
    );
    await reset;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(commit).not.toHaveBeenCalled();
  });

  it('creates external plain text with explicit geometry and current creation properties', async () => {
    const graph = createStandaloneSceneGraph();
    const interactionTasks = new InteractionTaskScope();
    const selectedIds = new Set<string>();
    const properties: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontFamily: 'Roboto',
      fontWeight: 700,
      fontSize: 30,
      lineHeight: { unit: 'px', value: 36 },
      horizontalAlignment: 'right',
      verticalAlignment: 'bottom',
    };
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const commit = vi.fn(async (_label: string, action: () => void) => {
      action();
    });
    const select = vi.fn(
      (targets: Parameters<SharedEngineContext['state']['select']>[0]) => {
        selectedIds.clear();
        for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
      },
    );
    const getTextProperties = vi.fn(() => properties);
    const getCreationProperties = createCreationPropertiesResolver({
      text: getTextProperties,
    });
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () => nodeSelection(selectedIds),
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        getGraph: () => graph,
        getCreationProperties,
        commit,
        select,
      },
    } as unknown as SharedEngineContext);

    const plainText = 'Plain text wins';
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'string',
            type: 'text/html',
            getAsString(callback: (text: string) => void) {
              callback(
                '<strong style="font-size: 72px; font-family: serif">Rich source</strong>',
              );
            },
          },
          {
            kind: 'string',
            type: 'text/plain',
            getAsString(callback: (text: string) => void) {
              callback(plainText);
            },
          },
        ],
      },
    });

    window.dispatchEvent(event);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

    expect(getTextProperties).toHaveBeenCalledOnce();
    const [node] = [...graph.getAllNodes().values()];
    expect(node?.type).toBe('text');
    expect(node?.components.transform).toEqual({
      x: 400,
      y: 300,
      width: 0,
      height: 36,
      rotation: 0,
    });
    expect(node?.components.text?.autoResize).toBe('auto-both');
    expect(node?.components.text?.verticalAlign).toBe('bottom');
    expect(textFragmentToPmJson(node!.components.text!.doc)).toMatchObject({
      content: [
        {
          attrs: { textAlign: 'right' },
          content: [
            {
              text: plainText,
              marks: expect.arrayContaining([
                expect.objectContaining({
                  type: 'fontFamily',
                  attrs: expect.objectContaining({ value: 'Roboto' }),
                }),
                expect.objectContaining({
                  type: 'fontSize',
                  attrs: expect.objectContaining({ value: 30 }),
                }),
                expect.objectContaining({
                  type: 'fontWeight',
                  attrs: expect.objectContaining({ value: 700 }),
                }),
              ]),
            },
          ],
        },
      ],
    });
  });

  it('preserves copied typography for internal node paste', async () => {
    const graph = createStandaloneSceneGraph();
    const interactionTasks = new InteractionTaskScope();
    const selectedIds = new Set<string>();
    const copiedProperties: TextCreationProperties = {
      ...DEFAULT_TEXT_CREATION_PROPERTIES,
      fontFamily: 'Courier New',
      fontWeight: 600,
      fontSize: 22,
    };
    const source = createNode(
      'text',
      {
        transform: {
          x: 10,
          y: 20,
          width: 80,
          height: 30,
          rotation: 0,
        },
      },
      {
        creationProperties: copiedProperties,
        content: { textContent: 'Copied' },
      },
    );
    graph.addNode(source);
    setInternalClipboard([source.id]);
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const commit = vi.fn(async (_label: string, action: () => void) => {
      action();
    });
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () => nodeSelection(selectedIds),
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        getGraph: () => graph,
        getCreationProperties: createCreationPropertiesResolver({
          text: () => DEFAULT_TEXT_CREATION_PROPERTIES,
        }),
        commit,
        select: (
          targets: Parameters<SharedEngineContext['state']['select']>[0],
        ) => {
          selectedIds.clear();
          for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
        },
        addNode: (node: typeof source, parentId?: string | null) => {
          graph.addNode(node, parentId ?? undefined);
        },
        clearLock: () => undefined,
      },
    } as unknown as SharedEngineContext);

    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { items: [] },
    });
    window.dispatchEvent(event);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

    const pasted = [...graph.getAllNodes().values()].find(
      (node) => node.id !== source.id,
    );
    expect(pasted?.components.transform).toMatchObject({ x: 30, y: 40 });
    expect(textFragmentToPmJson(pasted!.components.text!.doc)).toEqual(
      textFragmentToPmJson(source.components.text!.doc),
    );
  });

  it('pastes and selects the survivor when a copied node was deleted', async () => {
    const graph = createStandaloneSceneGraph();
    const interactionTasks = new InteractionTaskScope();
    const survivor = createNode('rect', {
      transform: { x: 10, y: 20, width: 100, height: 100, rotation: 0 },
    });
    const doomed = createNode('rect', {
      transform: { x: 300, y: 20, width: 100, height: 100, rotation: 0 },
    });
    graph.addNode(survivor);
    graph.addNode(doomed);
    const selectedIds = new Set<string>([survivor.id, doomed.id]);
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const setData = vi.fn();
    const commit = vi.fn(
      async (_label: string, action: () => void | Promise<void>) => {
        await action();
      },
    );
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () => nodeSelection(selectedIds),
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        getGraph: () => graph,
        getCreationProperties: createCreationPropertiesResolver({
          text: () => DEFAULT_TEXT_CREATION_PROPERTIES,
        }),
        commit,
        select: (
          targets: Parameters<SharedEngineContext['state']['select']>[0],
        ) => {
          selectedIds.clear();
          for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
        },
        addNode: (node: typeof survivor, parentId?: string | null) => {
          graph.addNode(node, parentId ?? undefined);
        },
        clearLock: () => undefined,
      },
    } as unknown as SharedEngineContext);

    const copyEvent = new Event('copy', { cancelable: true });
    Object.defineProperty(copyEvent, 'clipboardData', {
      value: { setData },
    });
    window.dispatchEvent(copyEvent);
    expect(getInternalClipboard()).toEqual([survivor.id, doomed.id]);

    // Nothing prunes the clipboard when a copied node is deleted, so Cmd+V
    // arrives naming a node that is gone.
    graph.removeNode(doomed.id);
    selectedIds.clear();

    const pasteEvent = new Event('paste', { cancelable: true });
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: { items: [] },
    });
    window.dispatchEvent(pasteEvent);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

    const pasted = [...graph.getAllNodes().values()].filter(
      (node) => node.id !== survivor.id,
    );
    expect(pasted).toHaveLength(1);
    expect(pasted[0]!.components.transform).toMatchObject({ x: 30, y: 40 });
    // The user gets feedback, not silence: the copy is pasted AND selected.
    expect(selectedIds).toEqual(new Set([pasted[0]!.id]));
  });
});
