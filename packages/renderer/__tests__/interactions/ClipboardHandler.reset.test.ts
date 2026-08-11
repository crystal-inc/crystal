import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
  textFragmentToPmJson,
  type TextCreationProperties,
} from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { ClipboardHandler } from '../../src/interactions/handlers/ClipboardHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { setInternalClipboard } from '../../src/shortcuts/actions';
import { createCreationPropertiesResolver } from '../../src/types';
import { nodeIdsFromTargets, nodeSelection } from '../_sceneSelection';

describe('ClipboardHandler reset boundary', () => {
  const handlers: ClipboardHandler[] = [];

  afterEach(() => {
    for (const handler of handlers.splice(0)) handler.destroy();
    setInternalClipboard([]);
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
    const select = vi.fn((targets: Parameters<SharedEngineContext['state']['select']>[0]) => {
      selectedIds.clear();
      for (const id of nodeIdsFromTargets(targets)) selectedIds.add(id);
    });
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
        content: { textContent: 'Copied',
      },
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
        select: (targets: Parameters<SharedEngineContext['state']['select']>[0]) => {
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
});
