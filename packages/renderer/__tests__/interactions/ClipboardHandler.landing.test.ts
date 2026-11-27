import { afterEach, expect, it, vi } from 'vitest';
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

async function copyThenPaste(children: number) {
  const graph = createStandaloneSceneGraph();
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 400, height: 400 },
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
  const commit = vi.fn(async (_label: string, write: () => void) => write());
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
      getViewport: () => ({ x: 0, y: 0, scale: 1 }),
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
  const paste = new Event('paste', { cancelable: true });
  Object.defineProperty(paste, 'clipboardData', { value: { items: [] } });
  window.dispatchEvent(paste);
  await vi.waitFor(() => expect(commit).toHaveBeenCalledTimes(1));
  await vi.waitFor(() =>
    expect(graph.getAllNodes().size).toBe(2 * (children + 1)),
  );
  return { beginLanding, end, claim, selected };
}

it('lands a large paste as one labelled landing', async () => {
  const { beginLanding, end } = await copyThenPaste(LANDING_MIN_NODES);
  expect(beginLanding).toHaveBeenCalledWith({
    pageId: 'page-1',
    label: PASTE_LANDING_LABEL,
  });
  expect(end).toHaveBeenCalledOnce();
});

it('claims only the roots the paste wrote for its landing', async () => {
  const { claim, selected } = await copyThenPaste(LANDING_MIN_NODES);
  expect(claim).toHaveBeenCalledOnce();
  expect(claim.mock.calls[0]![0]).toEqual([...selected]);
});

it('pastes a small selection straight away, without a landing', async () => {
  const { beginLanding } = await copyThenPaste(3);
  expect(beginLanding).not.toHaveBeenCalled();
});
