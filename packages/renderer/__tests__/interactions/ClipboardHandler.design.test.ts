import { afterEach, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import {
  ClipboardHandler,
  type ClipboardHandlerOptions,
  type PlaceDesign,
} from '../../src/interactions/handlers/ClipboardHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import { nodeIdsFromTargets, nodeSelection } from '../_sceneSelection';

const handlers: ClipboardHandler[] = [];
afterEach(() => {
  for (const handler of handlers.splice(0)) handler.destroy();
});

function canvasWith(
  place: PlaceDesign | null,
  {
    editable = true,
    size = 100,
    uncoveredRect,
  }: {
    editable?: boolean;
    size?: number;
    uncoveredRect?: ClipboardHandlerOptions['uncoveredRect'];
  } = {},
) {
  const graph = createStandaloneSceneGraph();
  const design = createNode('frame', {
    transform: { x: 2000, y: 0, width: size, height: size },
  });
  graph.addNode(design);
  let selected: readonly string[] = [];
  const setViewport = vi.fn();
  const commit = vi.fn(async (_label: string, write: () => void) => write());
  const readDesign = vi.fn(() => Promise.resolve(place));
  const interactionTasks = new InteractionTaskScope();
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const state = {
    isEditable: () => editable,
    getActivePageId: () => 'page-1',
    getSelection: () => nodeSelection(new Set(selected)),
    getViewport: () => ({ x: 0, y: 0, scale: 1 }),
    setViewport,
    getGraph: () => graph,
    getCreationProperties: () => ({}),
    commit,
    select: (
      targets: Parameters<SharedEngineContext['state']['select']>[0],
    ) => {
      selected = [...nodeIdsFromTargets(targets)];
    },
  };
  const handler = new ClipboardHandler({ readDesign, uncoveredRect });
  handlers.push(handler);
  handler.init({
    canvas,
    interactionTasks,
    state: {
      ...state,
      captureOperationState: () => {
        const before = selected;
        return { ...state, getSelection: () => nodeSelection(new Set(before)) };
      },
    },
  } as unknown as SharedEngineContext);
  return {
    design,
    handler,
    interactionTasks,
    readDesign,
    commit,
    setViewport,
    selected: () => selected,
    select: (ids: string[]) => {
      selected = ids;
    },
  };
}

function paste(text: Record<string, string>) {
  const event = new Event('paste', { cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => text[type] ?? '',
      items: Object.entries(text).map(([type, value]) => ({
        kind: 'string',
        type,
        getAsString: (answer: (text: string) => void) => answer(value),
      })),
    },
  });
  window.dispatchEvent(event);
}

const pasted = { 'text/html': '<layers>', 'text/plain': 'Node IDs: a' };

it('places a recognised design in the middle of the view, then selects and shows it', async () => {
  const place = vi.fn<PlaceDesign>(async () => [design.id]);
  const { design, readDesign, commit, selected, setViewport } =
    canvasWith(place);
  paste(pasted);
  // Asked while the event is handled: the clipboard is out of reach after it.
  expect(readDesign).toHaveBeenCalledWith({
    html: '<layers>',
    plain: 'Node IDs: a',
  });
  await vi.waitFor(() => expect(selected()).toEqual([design.id]));
  expect(place).toHaveBeenCalledExactlyOnceWith({
    pageId: 'page-1',
    center: { x: 400, y: 300 },
    signal: expect.any(AbortSignal),
  });
  expect(setViewport).toHaveBeenCalledOnce();
  expect(commit).not.toHaveBeenCalled();
});

it('places a design in the middle of what no panel covers', async () => {
  const place = vi.fn<PlaceDesign>(async () => []);
  canvasWith(place, {
    uncoveredRect: () => ({ x: 200, y: 40, width: 600, height: 560 }),
  });
  paste(pasted);
  await vi.waitFor(() =>
    expect(place).toHaveBeenCalledWith(
      expect.objectContaining({ center: { x: 500, y: 320 } }),
    ),
  );
});

it('fits a design larger than the view beside the panels, not beneath them', async () => {
  const { design, setViewport } = canvasWith(async () => [design.id], {
    size: 1200,
    uncoveredRect: () => ({ x: 200, y: 0, width: 600, height: 600 }),
  });
  paste(pasted);
  await vi.waitFor(() => expect(setViewport).toHaveBeenCalled());
  const { x, scale } = setViewport.mock.calls[0]![0];
  expect(x + (2000 + 600) * scale).toBeCloseTo(500);
  expect(x + 2000 * scale).toBeGreaterThanOrEqual(200);
});

it('holds up no later work, and leaves what was selected meanwhile', async () => {
  let land!: (ids: string[]) => void;
  const place = vi.fn<PlaceDesign>(
    () => new Promise((resolve) => (land = resolve)),
  );
  const { design, interactionTasks, selected, select } = canvasWith(place);
  paste(pasted);
  await vi.waitFor(() => expect(place).toHaveBeenCalled());
  await interactionTasks.awaitCurrentTasks();
  select(['other']);
  land([design.id]);
  await new Promise((resolve) => setTimeout(resolve));
  expect(selected()).toEqual(['other']);
});

it('gives the design up with the canvas', async () => {
  const place = vi.fn<PlaceDesign>(() => new Promise(() => {}));
  const { handler } = canvasWith(place);
  paste(pasted);
  await vi.waitFor(() => expect(place).toHaveBeenCalled());
  handler.destroy();
  expect(place.mock.calls[0]![0].signal.aborted).toBe(true);
});

it('places nothing on a canvas that cannot be edited', async () => {
  const place = vi.fn<PlaceDesign>(async () => []);
  const { interactionTasks, commit } = canvasWith(place, { editable: false });
  paste(pasted);
  await interactionTasks.awaitCurrentTasks();
  expect(place).not.toHaveBeenCalled();
  expect(commit).not.toHaveBeenCalled();
});

it('pastes anything else as before', async () => {
  const { commit } = canvasWith(null);
  paste({
    'text/plain':
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>',
  });
  await vi.waitFor(() =>
    expect(commit).toHaveBeenCalledWith('Add SVG', expect.any(Function)),
  );
});
