import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { insertCapturedLayers } from '@/features/editor/core/operations/insertCapturedLayers';
import {
  INSERT_FROM_BROWSER_LABEL,
  placeCapturedLayers,
} from '@/features/editor/core/operations/placeCapturedLayers';
import { pendingImports } from '@/features/editor/core/operations/landing/pendingImports';

const TREE = {
  root: {
    kind: 'frame',
    name: 'Web page',
    rect: { x: 40, y: 70, width: 120, height: 40 },
    opacity: 1,
    fills: [],
    cornerRadius: 0,
    children: [],
  },
  assets: [],
};

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function openCanvasSession() {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  const page = doc.getPages()[0]!;
  const owned = createPageCanvasSession(
    doc,
    page,
    {
      viewId: 'detail',
      paneId: 'side',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  cleanups.push(
    () => doc.destroy(),
    () => owned.close(),
  );
  return { session: owned.session, doc, graph: page.sceneGraph };
}

const captureIrFixture = () =>
  convertWebLayersToSourceIR(WebImportLayerTreeSchema.parse(TREE));

describe('insertCapturedLayers', () => {
  function measuredCanvas(
    session: Awaited<ReturnType<typeof openCanvasSession>>['session'],
  ) {
    const ports = session.binding.state;
    ports.viewportSize.getState().setSize(1000, 800);
    const visible = { x: 0, y: 0, width: 1000, height: 800 };
    ports.viewportSize.getState().setVisible(visible, visible);
    // The real animateTo drives requestAnimationFrame; capture the target it is handed.
    return vi
      .spyOn(ports.viewport.getState(), 'animateTo')
      .mockImplementation(() => {});
  }

  it('inserts right of existing content as one undo step, selected, without moving the camera', async () => {
    const { session, doc, graph } = await openCanvasSession();
    await session.state.commit('seed', (scene) =>
      scene.addNode(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 50, height: 50 },
        }),
      ),
    );
    const animateTo = measuredCanvas(session);
    const ir = await captureIrFixture();

    const roots = await insertCapturedLayers(session, ir);

    expect(roots).toHaveLength(1);
    const root = graph.getNode(roots[0]!)!;
    expect(root.parentId).toBeNull();
    expect(root.components.transform).toMatchObject({
      x: 150,
      y: 0,
      width: 120,
      height: 40,
    });
    expect([
      ...session.binding.state.selection.getState().selection.targets.values(),
    ]).toEqual(nodeSceneTargets(roots));
    expect(animateTo).not.toHaveBeenCalled();
    expect(doc.undo.peekUndoLabel()).toBe(INSERT_FROM_BROWSER_LABEL);
    expect(INSERT_FROM_BROWSER_LABEL).toBe('Insert from browser');
    doc.undo.undo();
    expect(graph.getNode(roots[0]!)).toBeUndefined();
  });

  it('frames the page on an empty page as opening it would, centred on its origin', async () => {
    const { session, graph } = await openCanvasSession();
    const animateTo = measuredCanvas(session);

    const roots = await insertCapturedLayers(session, await captureIrFixture());

    expect(graph.getNode(roots[0]!)!.components.transform).toMatchObject({
      x: -60,
      y: -20,
    });
    expect(animateTo).toHaveBeenCalledWith(
      fitBoundsToViewport(
        { x: -60, y: -20, width: 120, height: 40 },
        { width: 1000, height: 800 },
        { maxScale: 1 },
      ),
    );
  });

  it('writes nothing when the IR is invalid', async () => {
    const { session, doc, graph } = await openCanvasSession();
    const before = graph.getRootIds().length;
    const label = doc.undo.peekUndoLabel();
    await expect(
      insertCapturedLayers(session, {
        pages: [],
        assets: new Map(),
        warnings: [],
      }),
    ).rejects.toThrow();
    expect(graph.getRootIds().length).toBe(before);
    expect(doc.undo.peekUndoLabel()).toBe(label);
  });

  it('gives the held place up when anything before filling it throws', async () => {
    const { session, doc, graph } = await openCanvasSession();
    const ports = session.binding.state;
    ports.viewportSize.getState().setSize(1000, 800);
    const visible = { x: 0, y: 0, width: 1000, height: 800 };
    ports.viewportSize.getState().setVisible(visible, visible);
    const failure = new Error('cannot zoom');
    vi.spyOn(ports.viewport.getState(), 'animateTo').mockImplementation(() => {
      throw failure;
    });
    const ir = await captureIrFixture();

    await expect(insertCapturedLayers(session, ir)).rejects.toBe(failure);

    expect(graph.getAllNodes().size).toBe(0);
    expect(pendingImports.placeholderIds()).toEqual([]);
    expect(doc.undo.history.undoDepth).toBe(0);
  });

  it('lands but selects nothing when the user went to another page meanwhile', async () => {
    const { session, doc, graph } = await openCanvasSession();
    const ports = session.binding.state;
    const otherId = await doc.atomic('page', () => doc.addPage('Other'));
    const other = doc.getPages().find((page) => page.id === otherId)!;
    ports.viewportSize.getState().setSize(1000, 800);
    const visible = { x: 0, y: 0, width: 1000, height: 800 };
    ports.viewportSize.getState().setVisible(visible, visible);
    // The frame is shown and zoomed to; then the user switches page.
    // The session's scene port is its own store, written only by its binding.
    const scene = ports.scene as unknown as Parameters<
      typeof attachSceneGraph
    >[1];
    vi.spyOn(ports.viewport.getState(), 'animateTo').mockImplementation(() =>
      attachSceneGraph(other.sceneGraph, scene),
    );
    const roots = await insertCapturedLayers(session, await captureIrFixture());

    expect(roots).toHaveLength(1);
    expect(graph.getNode(roots[0]!)).toBeDefined();
    expect(ports.selection.getState().selection.targets.size).toBe(0);
  });

  it('retains same-page component definitions while selecting only declared website roots', async () => {
    const { session, graph } = await openCanvasSession();
    const ir = await captureIrFixture();
    const library = createNode('frame', {
      transform: { x: 340, y: 70, width: 400, height: 400 },
    });
    library.name = 'Editable scene definitions';
    const page = ir.pages[0]!;
    const withLibrary = {
      ...ir,
      pages: [{ ...page, nodes: [...page.nodes, library] }],
    };
    const roots = await insertCapturedLayers(session, withLibrary);
    expect(roots).toEqual(page.rootIds);
    // The definitions keep their offset from the page, which is centred on
    // the origin of the empty page it lands on.
    const site = graph.getNode(page.rootIds[0]!)!.components.transform;
    expect(site.x + site.width / 2).toBeCloseTo(0);
    expect(site.y + site.height / 2).toBeCloseTo(0);
    expect(graph.getNode(library.id)?.components.transform).toMatchObject({
      x: site.x + 300,
      y: site.y,
    });
    expect([
      ...session.binding.state.selection.getState().selection.targets.values(),
    ]).toEqual(nodeSceneTargets(page.rootIds));
  });

  it('places on a page the canvas does not show without moving the camera or the selection', async () => {
    const { session, doc, graph } = await openCanvasSession();
    const ports = session.binding.state;
    const otherId = await doc.atomic('page', () => doc.addPage('Other'));
    const other = doc.getPage(otherId)!.sceneGraph;
    const camera = { ...ports.viewport.getState() };
    const animateTo = vi.spyOn(ports.viewport.getState(), 'animateTo');
    const ir = await captureIrFixture();

    const roots = await placeCapturedLayers({ doc, pageId: otherId }, ir);

    expect(roots).toEqual(ir.pages[0]!.rootIds);
    expect(other.getNode(roots[0]!)?.parentId).toBeNull();
    expect(graph.getRootIds()).toEqual([]);
    expect(animateTo).not.toHaveBeenCalled();
    expect(ports.viewport.getState()).toMatchObject({
      x: camera.x,
      y: camera.y,
      scale: camera.scale,
    });
    expect(ports.selection.getState().selection.targets.size).toBe(0);
    expect(doc.undo.peekUndoLabel()).toBe(INSERT_FROM_BROWSER_LABEL);
  });
});
