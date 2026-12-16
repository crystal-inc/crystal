import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTargets } from '@repo/engine/scene';
import { createStateProvider } from '@/features/editor/core/engine/stateProvider';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { ClipboardHandler } from '../../../../../../renderer/src/interactions/handlers/ClipboardHandler';
import { KeyboardHandler } from '../../../../../../renderer/src/shortcuts/KeyboardHandler';
import { InteractionTaskScope } from '../../../../../../renderer/src/interactions/InteractionTaskScope';
import type { SharedEngineContext } from '../../../../../../renderer/src/core/EnginePlugin';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function setup() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  const a = createTestNode('rect');
  const b = createTestNode('rect');
  graph.addNode(a);
  graph.addNode(b);
  attachSceneGraph(graph);
  setCurrentDoc(doc);
  useActivePageStore.getState().setActivePageId(page.id);
  useSelectionStore.getState().setSelection(nodeSceneTargets([a.id]));
  const state = createStateProvider({ document: doc });
  const interactionTasks = new InteractionTaskScope();
  const canvas = document.createElement('canvas');
  canvas.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 600 }) as DOMRect;
  let keydown!: (event: KeyboardEvent) => void;
  const context = {
    state,
    canvas,
    interactionTasks,
    keyboard: {
      onKeydown(listener: typeof keydown) {
        keydown = listener;
        return () => {};
      },
    },
  } as unknown as SharedEngineContext;
  return {
    doc,
    graph,
    a,
    b,
    state,
    context,
    interactionTasks,
    press: (key: string, init: KeyboardEventInit = {}) =>
      keydown(
        new KeyboardEvent('keydown', {
          key,
          code: key,
          cancelable: true,
          ...init,
        }),
      ),
  };
}
afterEach(() => {
  setCurrentDoc(null);
  useSelectionStore.getState().clearSelection();
  useActivePageStore.getState().setActivePageId(null);
  vi.restoreAllMocks();
});

describe('renderer command admission through the product owner', () => {
  it.each(['paste', 'cut', 'drop'])(
    'queues %s behind an earlier canonical action',
    async (type) => {
      const t = await setup();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const handler = new ClipboardHandler();
      handler.init(t.context);
      const copy = new Event('copy', { cancelable: true });
      Object.defineProperty(copy, 'clipboardData', { value: { setData() {} } });
      window.dispatchEvent(copy);
      const gate = deferred();
      const earlier = runWorkspaceAction(t.doc, 'Earlier', () => gate.promise);
      const event = new Event(type, { cancelable: true });
      Object.defineProperty(event, 'clipboardData', {
        value: { items: [], setData() {} },
      });
      if (type === 'drop') {
        const file = new File([], 'rect.svg', { type: 'image/svg+xml' });
        Object.defineProperty(file, 'text', {
          value: async () =>
            '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20"/></svg>',
        });
        Object.defineProperty(event, 'dataTransfer', {
          value: { files: [file] },
        });
        t.context.canvas.dispatchEvent(event);
      } else window.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      if (type === 'cut')
        useSelectionStore.getState().setSelection(nodeSceneTargets([t.b.id]));
      await new Promise((done) => setTimeout(done, 0));
      gate.resolve();
      await earlier;
      await t.interactionTasks.awaitCurrentTasks();
      expect(errors).not.toHaveBeenCalled();
      expect(t.graph.getRootIds()).toHaveLength(type === 'cut' ? 1 : 3);
      handler.destroy();
      setCurrentDoc(null);
      await t.doc.destroy();
    },
  );
  it('cancels queued paste on reset without waiting on its own command', async () => {
    const t = await setup();
    const handler = new ClipboardHandler();
    handler.init(t.context);
    const copy = new Event('copy', { cancelable: true });
    Object.defineProperty(copy, 'clipboardData', { value: { setData() {} } });
    window.dispatchEvent(copy);
    const gate = deferred();
    const earlier = runWorkspaceAction(t.doc, 'Earlier', () => gate.promise);
    const paste = new Event('paste', { cancelable: true });
    Object.defineProperty(paste, 'clipboardData', { value: { items: [] } });
    window.dispatchEvent(paste);
    const reset = t.interactionTasks.beginReset();
    gate.resolve();
    await earlier;
    await reset;
    expect(t.graph.getRootIds()).toHaveLength(2);
    handler.destroy();
    setCurrentDoc(null);
    await t.doc.destroy();
  });

  it('handles clipboard capture failure while its command is waiting', async () => {
    const t = await setup();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = new ClipboardHandler();
    handler.init(t.context);
    const gate = deferred();
    const earlier = runWorkspaceAction(t.doc, 'Earlier', () => gate.promise);
    const event = new Event('paste', { cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: {
        items: [
          {
            kind: 'string',
            type: 'text/plain',
            getAsString() {
              throw new Error('OS read refused');
            },
          },
        ],
      },
    });
    window.dispatchEvent(event);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(errors).not.toHaveBeenCalled();
    gate.resolve();
    await earlier;
    await t.interactionTasks.awaitCurrentTasks();
    expect(errors).toHaveBeenCalledWith(
      '[clipboard] placePayload threw:',
      expect.objectContaining({ message: 'OS read refused' }),
    );
    expect(t.graph.getRootIds()).toHaveLength(2);
    handler.destroy();
    setCurrentDoc(null);
    await t.doc.destroy();
  });

  it('serializes successive accepted pastes without waiting on either command itself', async () => {
    const t = await setup();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = new ClipboardHandler();
    handler.init(t.context);
    const copy = new Event('copy', { cancelable: true });
    Object.defineProperty(copy, 'clipboardData', { value: { setData() {} } });
    window.dispatchEvent(copy);
    const gate = deferred();
    const earlier = runWorkspaceAction(t.doc, 'Earlier', () => gate.promise);
    for (let index = 0; index < 2; index++) {
      const event = new Event('paste', { cancelable: true });
      Object.defineProperty(event, 'clipboardData', { value: { items: [] } });
      window.dispatchEvent(event);
    }
    gate.resolve();
    await earlier;
    await t.interactionTasks.awaitCurrentTasks();
    expect(errors).not.toHaveBeenCalled();
    expect(t.graph.getRootIds()).toHaveLength(4);
    expect([
      ...useSelectionStore.getState().selection.targets.values(),
    ]).toEqual(nodeSceneTargets([t.graph.getRootIds()[1]!]));
    handler.destroy();
    setCurrentDoc(null);
    await t.doc.destroy();
  });

  it('rechecks the admitted target lock without adopting a later unlocked selection', async () => {
    const t = await setup();
    const handler = new KeyboardHandler();
    handler.init(t.context);
    const gate = deferred();
    t.interactionTasks.track(gate.promise);
    t.press('Backspace');
    t.graph.updateComponent(t.a.id, 'appearance', { locked: true });
    useSelectionStore.getState().setSelection(nodeSceneTargets([t.b.id]));
    gate.resolve();
    await t.interactionTasks.awaitCurrentTasks();
    expect(t.graph.getNode(t.a.id)).toBeDefined();
    expect(t.graph.getNode(t.b.id)).toBeDefined();
    handler.destroy();
    setCurrentDoc(null);
    await t.doc.destroy();
  });

  it('creates the admitted component without overwriting newer selection', async () => {
    const t = await setup();
    const handler = new KeyboardHandler();
    handler.init(t.context);
    const gate = deferred();
    t.interactionTasks.track(gate.promise);
    t.press('k', { code: 'KeyK', ctrlKey: true, altKey: true });
    useSelectionStore.getState().setSelection(nodeSceneTargets([t.b.id]));
    gate.resolve();
    await t.interactionTasks.awaitCurrentTasks();
    expect(t.graph.getNode(t.a.id)?.parentId).not.toBeNull();
    expect([
      ...useSelectionStore.getState().selection.targets.values(),
    ]).toEqual(nodeSceneTargets([t.b.id]));
    handler.destroy();
    setCurrentDoc(null);
    await t.doc.destroy();
  });

  it('allows successive self-owned selection writes and retires them after another selection intent', async () => {
    const t = await setup();
    const captured = t.state.captureOperationState!({
      snapshotSelection: true,
    })!;
    captured.clearSelection();
    captured.select(nodeSceneTargets([t.b.id]));
    expect([
      ...useSelectionStore.getState().selection.targets.values(),
    ]).toEqual(nodeSceneTargets([t.b.id]));
    useSelectionStore.getState().setSelection(nodeSceneTargets([t.a.id]));
    captured.clearSelection();
    captured.select(nodeSceneTargets([t.b.id]));
    expect([
      ...useSelectionStore.getState().selection.targets.values(),
    ]).toEqual(nodeSceneTargets([t.a.id]));
    setCurrentDoc(null);
    await t.doc.destroy();
  });

  it.each(['Backspace', 'ArrowRight'])(
    'keeps the admitted target for queued %s',
    async (key) => {
      const t = await setup();
      const handler = new KeyboardHandler();
      handler.init(t.context);
      const gate = deferred();
      t.interactionTasks.track(gate.promise);
      const beforeA = t.graph.getNode(t.a.id)!.components.transform.x;
      const beforeB = t.graph.getNode(t.b.id)!.components.transform.x;
      t.press(key);
      useSelectionStore.getState().setSelection(nodeSceneTargets([t.b.id]));
      gate.resolve();
      await t.interactionTasks.awaitCurrentTasks();
      if (key === 'Backspace') {
        expect(t.graph.getNode(t.a.id)).toBeUndefined();
        expect(t.graph.getNode(t.b.id)).toBeDefined();
      } else {
        expect(t.graph.getNode(t.a.id)!.components.transform.x).toBeGreaterThan(
          beforeA,
        );
        expect(t.graph.getNode(t.b.id)!.components.transform.x).toBe(beforeB);
      }
      handler.destroy();
      setCurrentDoc(null);
      await t.doc.destroy();
    },
  );
});
