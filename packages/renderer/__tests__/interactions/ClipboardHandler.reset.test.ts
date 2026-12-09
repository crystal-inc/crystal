import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
  textFragmentToPmJson,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import type { ImagePaint } from '@repo/paint';
import {
  createStandaloneSceneGraph,
  createTestComponentIndex,
  createTestSceneGraphsByPage,
} from '@repo/engine/testing';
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

  it('imports the readable images from a mixed drop in one edit, sized as they were kept', async () => {
    const graph = createStandaloneSceneGraph();
    const canvas = document.createElement('canvas');
    const commits: string[] = [];
    const stored: string[] = [];
    const damaged = new Error('Cannot decode image');
    const onExternalError = vi.fn();
    const handler = new ClipboardHandler({
      // The staged size wins: the browser could not read these files itself.
      stageImage: async (file) => {
        if (file.name === 'damaged.heic') throw damaged;
        stored.push(file.name);
        return { key: file.name, width: 200, height: 100 };
      },
      onExternalError,
    });
    handlers.push(handler);
    mockedGetImageDimensions.mockRejectedValue(new Error('not read here'));
    handler.init({
      canvas,
      interactionTasks: new InteractionTaskScope(),
      state: {
        isEditable: () => true,
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        getGraph: () => graph,
        select: () => undefined,
        commit: async (label: string, write: () => void) => {
          commits.push(label);
          write();
        },
      },
    } as unknown as SharedEngineContext);

    const files = ['first.heic', 'damaged.heic', 'second.heic'].map(
      (name) => async () => new File(['image'], name, { type: 'image/heic' }),
    );
    await handler.dropFiles(files, { clientX: 60, clientY: 80 });

    expect(stored).toEqual(['first.heic', 'second.heic']);
    expect(commits).toEqual(['Add images']);
    expect(onExternalError.mock.calls).toEqual([[damaged, 'drop']]);
    for (const id of graph.getRootIds()) {
      const { width, height } = graph.getNode(id)!.components.transform;
      expect(width / height).toBe(2);
    }
    const positions = graph.getRootIds().map((id) => {
      const { x, y } = graph.getNode(id)!.components.transform;
      return [x, y];
    });
    expect(positions).toEqual([
      [60, 80],
      [84, 104],
    ]);
  });

  it('leaves copy, cut and paste already handled by another surface alone', () => {
    const captureOperationState = vi.fn(() => null);
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas: document.createElement('canvas'),
      interactionTasks: new InteractionTaskScope(),
      state: { captureOperationState },
    } as unknown as SharedEngineContext);

    for (const type of ['copy', 'cut', 'paste']) {
      const event = new Event(type, { cancelable: true });
      event.preventDefault();
      window.dispatchEvent(event);
      expect(captureOperationState, type).not.toHaveBeenCalled();
    }
  });

  it('leaves clipboard events with the editing surface when a transaction removes the target', () => {
    const captureOperationState = vi.fn(() => null);
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas: document.createElement('canvas'),
      interactionTasks: new InteractionTaskScope(),
      state: { captureOperationState },
    } as unknown as SharedEngineContext);
    const editor = document.createElement('div');
    editor.contentEditable = 'true';
    editor.setAttribute('contenteditable', 'true');
    document.body.append(editor);

    try {
      for (const type of ['copy', 'cut', 'paste']) {
        const target = editor.appendChild(document.createElement('p'));
        target.addEventListener(type, () => target.remove());
        target.dispatchEvent(
          new Event(type, { bubbles: true, cancelable: true }),
        );
        expect(captureOperationState, type).not.toHaveBeenCalled();
      }
    } finally {
      editor.remove();
    }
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

  it.each(['editable', 'locked', 'read-only'] as const)(
    'cuts only an editable selection (%s) and preserves clipboard otherwise',
    async (permission) => {
      const graph = createStandaloneSceneGraph();
      const node = createNode('rect', {
        transform: { x: 10, y: 20, width: 30, height: 40, rotation: 0 },
        appearance: { locked: permission === 'locked' },
      });
      graph.addNode(node);
      const stored = graph.getNode(node.id);
      const selectedIds = new Set([node.id]);
      const clearLock = vi.fn();
      const commitLabels: string[] = [];
      const interactionTasks = new InteractionTaskScope();
      const handler = new ClipboardHandler();
      handlers.push(handler);
      handler.init({
        canvas: document.createElement('canvas'),
        interactionTasks,
        state: {
          isEditable: () => permission !== 'read-only',
          getSelection: () => nodeSelection(selectedIds),
          getGraph: () => graph,
          getActivePageId: () => 'page',
          getComponentIndex: () => createTestComponentIndex(graph),
          commit: async (
            label: string,
            action: (
              scene: typeof graph,
              scenes: ReturnType<typeof createTestSceneGraphsByPage>,
            ) => void | Promise<void>,
          ) => {
            commitLabels.push(label);
            await action(graph, createTestSceneGraphsByPage(graph));
          },
          clearLock,
          select: (
            targets: Parameters<SharedEngineContext['state']['select']>[0],
          ) => {
            selectedIds.clear();
            for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
          },
        },
      } as unknown as SharedEngineContext);
      const setData = vi.fn();
      const event = new Event('cut', { cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { setData } });

      window.dispatchEvent(event);
      await interactionTasks.awaitCurrentTasks();
      if (permission !== 'editable') {
        expect(graph.getNode(node.id)).toEqual(stored);
        expect(selectedIds).toEqual(new Set([node.id]));
        expect(commitLabels).toEqual([]);
        expect(clearLock).not.toHaveBeenCalled();
        expect(getInternalClipboard()).toEqual([]);
        expect(setData).not.toHaveBeenCalled();
        expect(event.defaultPrevented).toBe(false);
        return;
      }
      expect(graph.getNode(node.id)).toBeUndefined();
      expect(selectedIds.size).toBe(0);
      expect(clearLock).toHaveBeenCalledExactlyOnceWith(node.id);

      expect(event.defaultPrevented).toBe(true);
      expect(setData).toHaveBeenCalledWith('text/plain', '');
      expect(commitLabels).toEqual(['Delete']);
      expect(getInternalClipboard()).toHaveLength(1);
    },
  );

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
    expect(graph.getNode(rect.id)?.components.fills?.fills).toMatchObject([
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

  it('cancels a pending image insertion and still places a later image', async () => {
    const graph = createStandaloneSceneGraph();
    const interactionTasks = new InteractionTaskScope();
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    let enteredRead!: () => void;
    const reading = new Promise<void>((resolve) => {
      enteredRead = resolve;
    });
    let releaseRead!: () => void;
    const staged = (file: File) => ({ key: file.name, width: 40, height: 20 });
    const stageImage = vi
      .fn(async (file: File) => staged(file))
      .mockImplementationOnce(
        (file) =>
          new Promise((resolve) => {
            releaseRead = () => resolve(staged(file));
            enteredRead();
          }),
      );
    const commit = vi.fn(async (_label: string, write: () => void) => write());
    const handler = new ClipboardHandler({ stageImage });
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks,
      state: {
        getSelection: () => nodeSelection(),
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        getGraph: () => graph,
        select: () => {},
        commit,
      },
    } as unknown as SharedEngineContext);

    const pasteImage = (name: string) => {
      const file = new File(['image'], name, { type: 'image/png' });
      const event = new Event('paste', { cancelable: true });
      Object.defineProperty(event, 'clipboardData', {
        value: {
          items: [{ kind: 'file', type: file.type, getAsFile: () => file }],
        },
      });
      window.dispatchEvent(event);
    };
    pasteImage('cancelled.png');
    await reading;
    try {
      handler.cancelPendingImagePastes();
      pasteImage('next.png');
      expect(graph.getRootIds()).toEqual([]);
    } finally {
      releaseRead();
    }
    await interactionTasks.awaitCurrentTasks();

    expect(stageImage.mock.calls.map(([file]) => file.name)).toEqual([
      'cancelled.png',
      'next.png',
    ]);
    expect(commit).toHaveBeenCalledExactlyOnceWith(
      'Add image',
      expect.any(Function),
    );
    const roots = graph.getRootIds();
    expect(roots).toHaveLength(1);
    expect(graph.getNode(roots[0]!)?.components.image?.src).toBe('next.png');
  });

  it('settles a current-only Hug parent inside an external paste receipt', async () => {
    const graph = createStandaloneSceneGraph();
    const parent = createNode('frame', {
      transform: { x: 250, y: 200, width: 300, height: 200, rotation: 0 },
      children: {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 10, right: 10, bottom: 10, left: 10 },
          strokesIncludedInLayout: true,
        },
      },
    });
    graph.addNode(parent);
    const interactionTasks = new InteractionTaskScope();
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
        getSelection: () => nodeSelection([]),
        getViewport: () => ({ x: 0, y: 0, scale: 1 }),
        getGraph: () => graph,
        getCreationProperties: createCreationPropertiesResolver({
          text: () => DEFAULT_TEXT_CREATION_PROPERTIES,
        }),
        commit,
        select: vi.fn(),
      },
    } as unknown as SharedEngineContext);

    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'string',
            type: 'text/plain',
            getAsString(callback: (text: string) => void) {
              callback('Current-only parent');
            },
          },
        ],
      },
    });

    window.dispatchEvent(event);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

    expect(graph.getChildIds(parent.id)).toHaveLength(1);
    expect(graph.getNode(parent.id)?.components.transform).not.toMatchObject({
      width: 300,
      height: 200,
    });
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
    const selectedIds = new Set([source.id]);
    const copiedText = textFragmentToPmJson(source.components.text!.doc);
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

    const copyEvent = new Event('copy', { cancelable: true });
    Object.defineProperty(copyEvent, 'clipboardData', {
      value: { setData: vi.fn() },
    });
    window.dispatchEvent(copyEvent);
    graph.removeNode(source.id);
    selectedIds.clear();

    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { items: [] },
    });
    window.dispatchEvent(event);
    await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));

    const pasted = [...graph.getAllNodes().values()][0];
    // Nothing selected: the copy lands exactly where its source sat.
    expect(pasted?.components.transform).toMatchObject({ x: 10, y: 20 });
    expect(textFragmentToPmJson(pasted!.components.text!.doc)).toEqual(
      copiedText,
    );
  });
});
