import type { ViewportState } from '@repo/engine/geometry';
import { createNode } from '@repo/engine/nodes';
import { emptyDocument, fromSceneGraph } from '@repo/crystal-format';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { afterEach, expect, it, vi } from 'vitest';
import {
  captureCanvasViewSnapshot,
  decodeCanvasViewSnapshot,
} from '@/features/editor/core/workspace/canvasViewSnapshot';
import { createActivePageStore } from '@/features/editor/core/stores/activePage';
import { createCanvasViewportSizeStore } from '@/features/editor/core/stores/canvasViewportSize';
import { createViewportStore } from '@/features/editor/core/stores/viewport';
import { followPageCameras } from '@/features/editor/core/workspace/mainPageCameras';
import { revealOpeningView } from '@/features/editor/core/operations/viewport/frameOpeningView';
import { writeSourceLocations } from '@/features/code-link/application/sourceLocations';
import { sourcePageFraming } from '@/features/code-link/application/sourcePageCamera';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
const documents: WorkspaceDoc[] = [];
afterEach(async () => {
  for (const doc of documents.splice(0)) await doc.destroy();
});

async function catalogDocument() {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'source-camera-' + crypto.randomUUID(),
  });
  documents.push(doc);
  const catalog = doc.getPage(doc.addPage('Catalog'))!;
  const support = doc.getPage(doc.addPage('Support'))!;
  for (const page of [catalog, support]) addScreen(doc, page);
  return { doc, catalog, support };
}

function addScreen(doc: WorkspaceDoc, page: WorkspacePage) {
  const frame = createNode('frame', {
    transform: { x: 0, y: 0, width: 1440, height: 48340, rotation: 0 },
    children: { clipContent: true },
  });
  frame.id = page.id + '-0';
  page.sceneGraph.addNode(frame);
  page.sceneGraph.addNode(
    createNode('text', {
      transform: { x: 200, y: 40000, width: 266607, height: 18, rotation: 0 },
    }),
    frame.id,
  );
  const model = fromSceneGraph(page.sceneGraph, page.id, {
    ...emptyDocument(),
    pages: [{ id: page.id, name: page.name }],
  });
  writeSourceLocations(
    doc,
    [
      {
        pageId: page.id,
        title: page.name,
        document: model,
        locations: {
          [frame.id]: { file: 'catalog.html', start: 0, end: 13, line: 1 },
        },
      },
    ],
    { projectId: 'dinner-table', name: 'Dinner Table', origin: 'folder' },
    new Map([['catalog.html', '<main></main>']]),
  );
}

const blankCamera = { x: -2456, y: -1954, scale: 0.2 };
/** The top of a screen, at a readable width of an 800 px wide canvas. */
const readingCamera = { x: 40, y: 30, scale: 0.5 };

/** Main showing the pages of a file, as `useMainCanvasSession` wires it. */
function mainCanvas(
  doc: WorkspaceDoc,
  saved: Readonly<Record<string, ViewportState>> = {},
) {
  const ports = {
    page: createActivePageStore(),
    viewport: createViewportStore(),
    viewportSize: createCanvasViewportSizeStore(),
  };
  const cameras = followPageCameras(doc, ports, saved, (pageId) =>
    sourcePageFraming(doc, pageId),
  );
  const camera = () => {
    const { x, y, scale } = ports.viewport.getState();
    return { x, y, scale };
  };
  return {
    camera,
    set: vi.spyOn(ports.viewport.getState(), 'setViewport'),
    go: (page: WorkspacePage) => ports.page.getState().setActivePageId(page.id),
    pan: (to: ViewportState) => ports.viewport.getState().setViewport(to),
    measure: (width = 800, height = 600) =>
      ports.viewportSize.getState().setSize(width, height),
    ports,
    cameras,
  };
}

it('opens a screen at its top, once, and returns to where it was left', async () => {
  const { doc, catalog, support } = await catalogDocument();
  const { camera, set, go, pan, measure } = mainCanvas(doc);
  measure();
  go(catalog);
  expect(camera()).toEqual(readingCamera);
  expect(set).toHaveBeenCalledTimes(1);
  const inView = { x: 17, y: -500, scale: 0.6 };
  pan(inView);
  go(support);
  expect(camera()).toEqual(readingCamera);
  set.mockClear();
  go(catalog);
  expect(camera()).toEqual(inView);
  expect(set).toHaveBeenCalledTimes(1);
});

it('recovers a kept camera that shows nothing of the page', async () => {
  const { doc, catalog, support } = await catalogDocument();
  const { camera, go, pan, measure } = mainCanvas(doc, {
    [catalog.id]: blankCamera,
  });
  measure();
  go(catalog);
  expect(camera()).toEqual(readingCamera);
  pan(blankCamera);
  go(support);
  go(catalog);
  expect(camera()).toEqual(readingCamera);
});

it('recovers the saved camera of a view beside the main one', async () => {
  const { doc, catalog } = await catalogDocument();
  const descriptor = {
    paneId: 'side',
    viewId: 'catalog',
    resource: { kind: 'canvas' as const, key: doc.id },
  };
  const previous = createPageCanvasSession(
    doc,
    catalog,
    descriptor,
    () => true,
  );
  previous.session.binding.state.viewport.getState().setViewport(blankCamera);
  const persisted = JSON.stringify(captureCanvasViewSnapshot(previous.session));
  previous.close();
  const snapshot = decodeCanvasViewSnapshot(
    JSON.parse(persisted),
    doc.id,
    catalog.id,
  );
  expect(snapshot?.camera).toEqual(blankCamera);
  const restored = createPageCanvasSession(
    doc,
    catalog,
    descriptor,
    () => true,
    snapshot,
  );
  const { viewport, viewportSize } = restored.session.binding.state;
  viewportSize.getState().setSize(800, 600);
  expect(viewport.getState()).toMatchObject(readingCamera);
  restored.close();
});

it('waits for the visible canvas and frames the root width and top independently of its clipped descendants', async () => {
  const { doc, catalog } = await catalogDocument();
  const { camera, go, pan, measure, ports } = mainCanvas(doc, {
    [catalog.id]: blankCamera,
  });
  go(catalog);
  expect(camera()).toEqual(blankCamera);
  const visible = { x: 120, y: 20, width: 800, height: 600 };
  ports.viewportSize.getState().setVisible(visible, visible);
  expect(camera()).toEqual({ scale: 0.5, x: 160, y: 50 });
  // panning an open page stays with the user, whatever size the canvas gets
  pan(blankCamera);
  measure(1000, 720);
  expect(camera()).toEqual(blankCamera);
});

it('drops a framing that waits after navigation or a newer pan', async () => {
  const { doc, catalog, support } = await catalogDocument();
  const { camera, go, pan, measure, ports } = mainCanvas(doc);
  go(catalog);
  const newPan = { x: -3000, y: 100, scale: 1.5 };
  pan(newPan);
  measure();
  expect(camera()).toEqual(newPan);

  ports.viewportSize.getState().setSize(0, 0);
  go(support);
  const left = { x: 9, y: 9, scale: 1 };
  ports.page.getState().setActivePageId(null);
  pan(left);
  measure();
  expect(camera()).toEqual(left);
});

it('preserves a camera viewing user artwork and does not substitute an unrelated frame for a deleted imported screen', async () => {
  const { doc, catalog } = await catalogDocument();
  const userCamera = { x: -12000, y: 0, scale: 1 };
  catalog.sceneGraph.addNode(
    createNode('frame', {
      transform: { x: 12100, y: 100, width: 300, height: 200 },
    }),
  );
  const { camera, go, pan, measure, ports } = mainCanvas(doc, {
    [catalog.id]: userCamera,
  });
  measure();
  go(catalog);
  expect(camera()).toEqual(userCamera);
  catalog.sceneGraph.removeNode(catalog.id + '-0');
  pan(blankCamera);
  const animate = vi.spyOn(ports.viewport.getState(), 'animateTo');
  revealOpeningView(
    ports,
    catalog.sceneGraph,
    sourcePageFraming(doc, catalog.id),
  );
  expect(animate).not.toHaveBeenCalled();
});

it('brings a screen that is already on the canvas back into view', async () => {
  const { doc, catalog } = await catalogDocument();
  const { go, pan, measure, ports } = mainCanvas(doc);
  measure();
  go(catalog);
  pan({ x: 17, y: -500, scale: 0.6 });
  const animate = vi.spyOn(ports.viewport.getState(), 'animateTo');
  revealOpeningView(
    ports,
    catalog.sceneGraph,
    sourcePageFraming(doc, catalog.id),
  );
  expect(animate).toHaveBeenCalledWith(readingCamera);
});
