import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import { createComponent } from '@/features/editor/core/operations/component-nodes/createComponent';
import { placeComponentInstance } from '@/features/editor/core/operations/component-nodes/placeComponentInstance';
import { revealComponent } from '@/features/editor/core/operations/component-nodes/revealComponent';
import { mainCanvasViewState } from '@/features/editor/core/engine/canvasStateBinding';
import { useCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { useViewportStore } from '@/features/editor/core/stores/viewport';
import { useToolStore } from '@/features/editor/core/stores/tools';
import { createEditorSpace } from '@/features/editor/core/editor-space/editorSpace';
import {
  createMainCanvasSession,
  registerMainCanvasSession,
} from '@/features/editor/core/workspace/canvasSession';
import { openEditorDoc } from '../../../../_editorDoc';

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
  useCanvasViewportSizeStore.setState(
    useCanvasViewportSizeStore.getInitialState(),
  );
  useViewportStore.setState(useViewportStore.getInitialState());
  mainCanvasViewState.selection.getState().setSelection([]);
});

async function component() {
  const { doc, graph, cleanup } = await openEditorDoc('place-instance');
  cleanups.push(cleanup);
  mainCanvasViewState.page.getState().setActivePageId(doc.getPages()[0]!.id);
  const frame = createTestNode('frame', {
    transform: { x: 0, y: 0, width: 200, height: 100, rotation: 0 },
  });
  graph.addNode(frame);
  const created = await createComponent({ nodeIds: [frame.id] });
  // Canvas: an 800 × 600 surface whose visible part starts 100px in.
  const size = mainCanvasViewState.viewportSize.getState();
  size.setOrigin(50, 40);
  size.setSize(1000, 700);
  size.setVisible(
    { x: 100, y: 0, width: 800, height: 600 },
    { x: 100, y: 0, width: 800, height: 600 },
  );
  mainCanvasViewState.viewport.getState().setViewport({ x: 0, y: 0, scale: 2 });
  return { doc, graph, setId: created.data!.setId };
}

describe('placeComponentInstance', () => {
  it('centres an instance in the visible canvas', async () => {
    const { graph, setId } = await component();
    const result = await placeComponentInstance(setId, { kind: 'center' });
    expect(result?.ok).toBe(true);
    // Visible centre (500, 300) / scale 2 = (250, 150); minus half of 200 × 100.
    expect(
      graph.getNode(result!.data!.instanceId)!.components.transform,
    ).toMatchObject({ x: 150, y: 100, width: 200, height: 100 });
  });

  it('inserts the previewed variant using its own dimensions', async () => {
    const { graph, setId } = await component();
    const large = createTestNode('frame', {
      componentVariant: { coordinates: {} },
      transform: { x: 0, y: 0, width: 300, height: 120, rotation: 0 },
    });
    graph.addNode(large, setId);
    const result = await placeComponentInstance(setId, {
      kind: 'center',
      variantId: large.id,
    });
    expect(result?.ok).toBe(true);
    const instance = graph.getNode(result!.data!.instanceId)!;
    expect(instance.components.instance?.variantId).toBe(large.id);
    expect(instance.components.transform).toMatchObject({
      x: 100,
      y: 90,
      width: 300,
      height: 120,
    });
  });

  it('centres an instance under the pointer, and ignores a drop off the canvas', async () => {
    const { graph, setId } = await component();
    const placed = await placeComponentInstance(setId, {
      kind: 'pointer',
      clientX: 450,
      clientY: 240,
    });
    // (450 − 50, 240 − 40) / 2 = (200, 100).
    expect(
      graph.getNode(placed!.data!.instanceId)!.components.transform,
    ).toMatchObject({ x: 100, y: 50 });

    expect(
      await placeComponentInstance(setId, {
        kind: 'pointer',
        clientX: 60,
        clientY: 240,
      }),
    ).toBeNull();
  });
});

describe('placeComponentInstance while the canvas is not being edited', () => {
  /** The canvas as the editor mounts it, in the space its tabs share. */
  async function mounted() {
    const opened = await component();
    const canvas = new AbortController();
    const space = createEditorSpace();
    const release = registerMainCanvasSession(
      space,
      createMainCanvasSession(
        opened.doc,
        canvas.signal,
        () => space.getFocusedCanvasSession()?.main === true,
      ),
    );
    cleanups.push(() => {
      useToolStore.getState().setPresenting(false);
      release();
      canvas.abort();
    });
    return { ...opened, space, signal: canvas.signal };
  }

  it.each([
    ['Insert and the preview', { kind: 'center' }],
    ['a drop', { kind: 'pointer', clientX: 450, clientY: 240 }],
  ] as const)(
    '%s adds nothing to the played canvas, and works again after it',
    async (_, placement) => {
      const { graph, setId } = await mounted();
      const before = graph.getAllNodes().size;

      useToolStore.getState().setPresenting(true);
      expect(await placeComponentInstance(setId, placement)).toBeNull();
      expect(graph.getAllNodes().size).toBe(before);

      useToolStore.getState().setPresenting(false);
      expect((await placeComponentInstance(setId, placement))?.ok).toBe(true);
      expect(graph.getAllNodes().size).toBe(before + 1);
    },
  );

  it('still inserts with a browser tab in front of the canvas', async () => {
    const { graph, setId, space, signal } = await mounted();
    space.register({
      descriptor: {
        viewId: 'browser',
        paneId: 'main',
        resource: { kind: 'browser', key: 'tab' },
      },
      signal,
      commands: {},
      release: () => {},
    });
    space.focus('browser');
    const before = graph.getAllNodes().size;
    expect((await placeComponentInstance(setId, { kind: 'center' }))?.ok).toBe(
      true,
    );
    expect(graph.getAllNodes().size).toBe(before + 1);
  });
});

describe('revealComponent', () => {
  it('opens the page holding the component and selects it', async () => {
    const { doc, setId } = await component();
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    cleanups.push(() => vi.unstubAllGlobals());
    const other = doc.addPage('Other');
    mainCanvasViewState.page.getState().setActivePageId(other);

    expect(revealComponent(doc, setId)).toBe(true);
    expect(mainCanvasViewState.page.getState().activePageId).toBe(
      doc.getPages()[0]!.id,
    );
    expect([
      ...mainCanvasViewState.selection.getState().selection.targets.values(),
    ]).toEqual([nodeSceneTarget(setId)]);
    expect(revealComponent(doc, 'missing')).toBe(false);
  });
});
