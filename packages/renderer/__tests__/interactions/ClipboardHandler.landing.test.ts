import { afterEach, describe, expect, it, vi } from 'vitest';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { ClipboardHandler } from '../../src/interactions/handlers/ClipboardHandler';
import { InteractionTaskScope } from '../../src/interactions/InteractionTaskScope';
import type { SharedEngineContext } from '../../src/core/EnginePlugin';
import {
  LANDING_MIN_NODES,
  PASTE_LANDING_LABEL,
} from '../../src/core/arrivalStaging/ArrivalStaging';
import { setInternalClipboard } from '../../src/shortcuts/actions';
import { nodeIdsFromTargets, nodeSelection } from '../_sceneSelection';

const handlers: ClipboardHandler[] = [];
afterEach(() => {
  for (const handler of handlers.splice(0)) handler.destroy();
  setInternalClipboard([]);
});

async function copyThenPaste(
  children: number,
  options: {
    width?: number;
    targetX?: number;
    moveDuringCommit?: boolean;
  } = {},
) {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: options.width ?? 400, height: 400 },
  });
  graph.addNode(frame);
  for (let i = 0; i < children; i++)
    graph.addNode(
      createNode('rect', { transform: { x: i, y: 0, width: 4, height: 4 } }),
      frame.id,
    );
  const selected = new Set([frame.id]);
  const end = vi.fn();
  const claim = vi.fn();
  const beginLanding = vi.fn(() => ({
    id: 1,
    claim,
    end,
    cancel: vi.fn(),
    settled: Promise.resolve('revealed' as const),
    onProgress: () => () => {},
  }));
  const setViewport = vi.fn();
  const viewport = { x: 0, y: 0, scale: 1 };
  const commit = vi.fn(async (_label: string, write: () => void) => {
    write();
    if (options.moveDuringCommit) viewport.x = 160;
  });
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  const handler = new ClipboardHandler();
  handlers.push(handler);
  handler.init({
    canvas,
    interactionTasks: new InteractionTaskScope(),
    landings: { beginLanding },
    state: {
      getActivePageId: () => 'page-1',
      getSelection: () => nodeSelection(selected),
      getViewport: () => ({ ...viewport }),
      setViewport,
      getGraph: () => graph,
      commit,
      select: (
        targets: Parameters<SharedEngineContext['state']['select']>[0],
      ) => {
        selected.clear();
        for (const id of nodeIdsFromTargets(targets)) selected.add(id);
      },
      addNode: (
        node: ReturnType<typeof createNode>,
        parentId?: string | null,
      ) => graph.addNode(node, parentId ?? undefined),
      clearLock: () => undefined,
    },
  } as unknown as SharedEngineContext);
  const copy = new Event('copy', { cancelable: true });
  Object.defineProperty(copy, 'clipboardData', { value: { setData: vi.fn() } });
  window.dispatchEvent(copy);
  selected.clear();
  if (options.targetX !== undefined) {
    const target = createNode('frame', {
      transform: { x: options.targetX, y: 0, width: 480, height: 480 },
    });
    graph.addNode(target);
    selected.add(target.id);
  }
  const paste = new Event('paste', { cancelable: true });
  Object.defineProperty(paste, 'clipboardData', { value: { items: [] } });
  window.dispatchEvent(paste);
  await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
  await vi.waitFor(() =>
    expect(graph.getAllNodes().size).toBe(
      2 * (children + 1) + Number(options.targetX !== undefined),
    ),
  );
  return { beginLanding, end, claim, selected, setViewport, graph };
}

it('lands a large paste once and claims only the roots it wrote', async () => {
  const { beginLanding, end, claim, selected } =
    await copyThenPaste(LANDING_MIN_NODES);
  expect(beginLanding).toHaveBeenCalledWith({
    pageId: 'page-1',
    label: PASTE_LANDING_LABEL,
  });
  expect(end).toHaveBeenCalledOnce();
  expect(claim).toHaveBeenCalledOnce();
  expect(claim.mock.calls[0]![0]).toEqual([...selected]);
});

it('pastes a small selection straight away, without a landing', async () => {
  const { beginLanding, setViewport } = await copyThenPaste(3);
  expect(setViewport).not.toHaveBeenCalled();
  expect(beginLanding).not.toHaveBeenCalled();
});

it('pans just far enough for a paste into a nearby frame and leaves an on-screen paste still', async () => {
  const near = await copyThenPaste(0, { targetX: 820 });
  expect(near.setViewport).toHaveBeenCalledOnce();
  const view = near.setViewport.mock.calls[0]![0];
  expect(view.scale).toBe(1);
  expect(view.y).toBe(0);
  expect(view.x).toBeLessThanOrEqual(-420);
  expect(view.x).toBeGreaterThan(-470);
});

it('fits an oversized paste in one view change without changing the source size', async () => {
  const wide = await copyThenPaste(0, { width: 1600 });
  expect(wide.setViewport).toHaveBeenCalledOnce();
  const view = wide.setViewport.mock.calls[0]![0];
  expect(view.scale).toBeLessThanOrEqual(0.5);
  expect(view.x + 1600 * view.scale).toBeLessThanOrEqual(800);
  expect(view.x).toBeGreaterThanOrEqual(0);
});

it('never snaps back over a viewport move made while a paste is being committed', async () => {
  const view = await copyThenPaste(0, { width: 1600, moveDuringCommit: true });
  expect(view.setViewport).not.toHaveBeenCalled();
});

it('pastes into a far-away selected frame and then brings the copy into view', async () => {
  const far = await copyThenPaste(0, { targetX: 5000 });
  const target = [...far.selected][0]!;
  expect(far.graph.getNode(target)?.parentId).not.toBeNull();
  expect(far.setViewport).toHaveBeenCalledOnce();
  const view = far.setViewport.mock.calls[0]![0];
  // The 400-wide copy, at x 5000 in world, lies inside the 800-wide view.
  expect(5000 * view.scale + view.x).toBeGreaterThanOrEqual(0);
  expect((5000 + 400) * view.scale + view.x).toBeLessThanOrEqual(800);
});

describe('pasting SVG markup', () => {
  async function pasteSvg(size: number, panWhileReading = false) {
    const graph = createStandaloneSceneGraph();
    const setViewport = vi.fn();
    const viewport = { x: 0, y: 0, scale: 1 };
    const commit = vi.fn(async (_label: string, write: () => void) => write());
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
    const handler = new ClipboardHandler();
    handlers.push(handler);
    handler.init({
      canvas,
      interactionTasks: new InteractionTaskScope(),
      state: {
        getActivePageId: () => 'page-1',
        getSelection: () => nodeSelection(),
        getViewport: () => ({ ...viewport }),
        setViewport,
        getGraph: () => graph,
        commit,
        select: () => undefined,
      },
    } as unknown as SharedEngineContext);
    let provideText!: (text: string) => void;
    const paste = new Event('paste', { cancelable: true });
    Object.defineProperty(paste, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'string',
            type: 'text/plain',
            getAsString: (callback: (text: string) => void) => {
              provideText = callback;
            },
          },
        ],
      },
    });
    window.dispatchEvent(paste);
    if (panWhileReading) viewport.x = -300;
    provideText(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" /></svg>`,
    );
    await vi.waitFor(() => expect(commit).toHaveBeenCalledOnce());
    await new Promise((resolve) => setTimeout(resolve, 0));
    return setViewport;
  }

  it('leaves the view alone for a drawing that fits it', async () => {
    expect(await pasteSvg(100)).not.toHaveBeenCalled();
  });

  it('zooms out once to fit a drawing larger than the view', async () => {
    const setViewport = await pasteSvg(2000);
    expect(setViewport).toHaveBeenCalledOnce();
    expect(setViewport.mock.calls[0]![0].scale).toBeLessThanOrEqual(0.3);
  });

  it('keeps a view the user moved while the clipboard was being read', async () => {
    expect(await pasteSvg(2000, true)).not.toHaveBeenCalled();
  });
});
