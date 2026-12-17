import { createNode } from '@repo/engine/nodes';
import { emptyDocument, fromSceneGraph } from '@repo/crystal-format';
import type { WorkspaceDoc, WorkspacePage } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { afterEach, expect, it } from 'vitest';
import {
  captureCanvasViewSnapshot,
  decodeCanvasViewSnapshot,
} from '@/features/editor/core/workspace/canvasViewSnapshot';
import {
  attachSceneGraph,
  createSceneStore,
} from '@/features/editor/core/stores/scene';
import { writeSourceLocations } from '@/features/code-link/application/sourceLocations';
import {
  observeSourcePageCamera,
  revealSourcePage,
} from '@/features/code-link/application/sourcePageCamera';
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
it('recovers the saved catalog camera and checks the new attached graph on each source-page change', async () => {
  const { doc, catalog, support } = await catalogDocument();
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
  const attachedScene = createSceneStore();
  let detach = attachSceneGraph(catalog.sceneGraph, attachedScene);
  const binding = {
    ...restored.session.binding,
    state: { ...restored.session.binding.state, scene: attachedScene },
  };
  const { page, viewport, viewportSize } = binding.state;
  viewportSize.getState().setSize(800, 600);
  expect(viewport.getState()).toMatchObject(blankCamera);
  const stop = observeSourcePageCamera(binding);
  try {
    const readingCamera = { x: 40, y: 30, scale: 0.5 };
    expect(viewport.getState()).toMatchObject(readingCamera);
    viewport.getState().setViewport(blankCamera);
    page.getState().setActivePageId(support.id);
    expect(viewport.getState()).toMatchObject(blankCamera);
    detach();
    detach = attachSceneGraph(support.sceneGraph, attachedScene);
    expect(viewport.getState()).toMatchObject(readingCamera);
    const inView = { x: 17, y: -500, scale: 0.6 };
    viewport.getState().setViewport(inView);
    page.getState().setActivePageId(catalog.id);
    detach();
    detach = attachSceneGraph(catalog.sceneGraph, attachedScene);
    expect(viewport.getState()).toMatchObject(inView);
  } finally {
    stop();
    detach();
    restored.close();
  }
});

it('waits for the visible canvas and frames the root width and top independently of its clipped descendants', async () => {
  const { doc, catalog } = await catalogDocument();
  const canvas = createPageCanvasSession(
    doc,
    catalog,
    {
      paneId: 'side',
      viewId: 'catalog',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const { binding } = canvas.session;
  const { viewport, viewportSize } = binding.state;
  viewport.getState().setViewport(blankCamera);
  const stop = observeSourcePageCamera(binding);
  try {
    expect(viewport.getState()).toMatchObject(blankCamera);
    const visible = { x: 120, y: 20, width: 800, height: 600 };
    viewportSize.getState().setVisible(visible, visible);
    expect(viewport.getState()).toMatchObject({ scale: 0.5, x: 160, y: 50 });
    viewport.getState().setViewport(blankCamera);
    viewportSize.getState().setSize(1000, 720);
    expect(viewport.getState()).toMatchObject(blankCamera);
    revealSourcePage(binding, catalog.id);
    expect(viewport.getState()).toMatchObject({ scale: 0.5, x: 160, y: 50 });
  } finally {
    stop();
    canvas.close();
  }
});

it('cancels a deferred reveal after navigation or a newer pan', async () => {
  const { doc, catalog } = await catalogDocument();
  const canvas = createPageCanvasSession(
    doc,
    catalog,
    {
      paneId: 'side',
      viewId: 'catalog',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const { binding } = canvas.session;
  const { viewport, viewportSize } = binding.state;
  try {
    viewport.getState().setViewport(blankCamera);
    let current = true;
    const cancel = revealSourcePage(binding, catalog.id, () => current);
    current = false;
    viewportSize.getState().setSize(800, 600);
    expect(viewport.getState()).toMatchObject(blankCamera);
    cancel();
    viewportSize.getState().setSize(0, 0);
    const stop = observeSourcePageCamera(binding);
    const newPan = { x: -3000, y: 100, scale: 1.5 };
    viewport.getState().setViewport(newPan);
    viewportSize.getState().setSize(800, 600);
    expect(viewport.getState()).toMatchObject(newPan);
    stop();
  } finally {
    canvas.close();
  }
});

it('preserves a camera viewing user artwork and does not substitute an unrelated frame for a deleted imported screen', async () => {
  const { doc, catalog } = await catalogDocument();
  const canvas = createPageCanvasSession(
    doc,
    catalog,
    {
      paneId: 'side',
      viewId: 'catalog',
      resource: { kind: 'canvas', key: doc.id },
    },
    () => true,
  );
  const { binding } = canvas.session;
  const { viewport, viewportSize } = binding.state;
  const userCamera = { x: -12000, y: 0, scale: 1 };
  try {
    catalog.sceneGraph.addNode(
      createNode('frame', {
        transform: { x: 12100, y: 100, width: 300, height: 200 },
      }),
    );
    viewportSize.getState().setSize(800, 600);
    viewport.getState().setViewport(userCamera);
    const stop = observeSourcePageCamera(binding);
    expect(viewport.getState()).toMatchObject(userCamera);
    stop();
    catalog.sceneGraph.removeNode(catalog.id + '-0');
    viewport.getState().setViewport(blankCamera);
    revealSourcePage(binding, catalog.id);
    expect(viewport.getState()).toMatchObject(blankCamera);
  } finally {
    canvas.close();
  }
});
