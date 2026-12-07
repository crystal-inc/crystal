import '../../../features/onboarding/_existingAccountRpc';
import {
  awaitWorkspaceActionsIdle,
  runWorkspaceAction,
} from '@/features/editor/core/workspace/workspaceActions';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { componentLayerId, resolveInstanceTree } from '@repo/engine/scene';
import { nodeWorldAffine, worldToScreen } from '@repo/engine/geometry';
import { parseTokenId } from '@repo/engine/tokens';
import { computeImageHash } from '@repo/shared';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { getClientHost } from '@/platform';
import { isApplePlatform } from '@/shared/utils/keyboard';
import { __resetForMeasurement } from '@/testing';
import {
  createInstanceNode,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  createNode,
} from '@repo/engine/nodes';
import { WorkspaceDoc, propagateValueSources } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  documents,
  DocumentEditor,
  nativeWork,
  nativeViewportCalls,
  measuredSplitGeometry,
  persistedProduct,
  openLegacySidePage,
  openLegacySideWorkspace,
  showSideLayers,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

// The clipboard journey drives a real legacy Side canvas rather than a
// PanelSpace. The release gate stays off everywhere outside this fixture.
vi.mock('@/features/editor/core/editor-tabs/spacesEnabled', () => ({
  SPACES_ENABLED: true,
}));
setupProductCanvasHarness();

async function copyCanvas(
  user: ReturnType<typeof userEvent.setup>,
  canvas: HTMLCanvasElement,
) {
  await user.click(canvas);
  await user.keyboard('{Control>}a{/Control}');
  window.getSelection()!.selectAllChildren(screen.getByText(/Ready /));
  const data = await user.copy();
  if (!data) throw new Error('Public copy supplied no clipboard');
  return data;
}

it('completes A/B shared chrome, text, transfer Undo, rapid resize, tabs/hide and durable new Product lifetime', async () => {
  const a = await WorkspaceDoc.open({
    workspaceId: `journey-a-${crypto.randomUUID()}`,
  });
  const b = await WorkspaceDoc.open({
    workspaceId: `journey-b-${crypto.randomUUID()}`,
  });
  documents.push(a, b);
  const main = a.getPages()[0]!;
  const side = b.getPages()[0]!;
  b.renamePage(side.id, 'Foreign canvas');
  const shape = createNode('rect', {
    transform: { x: 40, y: 50, width: 120, height: 80, rotation: 0 },
  });
  shape.name = 'A source';
  main.sceneGraph.addNode(shape);
  const reference = createNode('rect', {
    transform: { x: 50, y: 60, width: 200, height: 100, rotation: 0 },
  });
  reference.name = 'B reference';
  side.sceneGraph.addNode(reference);
  a.addPage('Main navigation');
  a.addPage('Retained reference');

  const reconcile = measuredSplitGeometry();
  const user = userEvent.setup();
  const renderer = getClientHost().renderer;
  if (renderer.kind !== 'native') throw new Error('Expected native renderer');
  const createHost = vi.spyOn(renderer, 'createHost');
  const pane = (index: number) =>
    screen.getByRole('region', { name: 'Pane ' + index });
  const canvas = (index: number) =>
    within(pane(index)).getByRole('tabpanel').querySelector('canvas');
  const awaitCanvas = (index: number) =>
    waitFor(() => {
      const current = canvas(index);
      if (!current) throw new Error('The active Page did not mount a canvas');
      return current;
    });
  const panelViewId = (index: number) => {
    const id = within(pane(index))
      .getByRole('tabpanel')
      .querySelector('[data-canvas-view]')
      ?.getAttribute('data-canvas-view');
    if (!id) throw new Error('The active canvas did not publish its view ID');
    return id;
  };
  const hostViewport = (id: string) => {
    const index = createHost.mock.calls.findLastIndex(
      ([options], i) => options.outputId === id && !nativeWork[i]?.closed,
    );
    return nativeViewportCalls[index]?.at(-1)?.slice(0, 3);
  };
  const zoomIn = async (target: HTMLCanvasElement, viewId: string) => {
    await user.click(target);
    await user.keyboard(
      isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
    );
    await waitFor(() => expect(hostViewport(viewId)?.[2]).toBe(1));
    await user.keyboard('+');
    await waitFor(() => expect(hostViewport(viewId)?.[2]).toBe(2));
    return hostViewport(viewId);
  };
  const spaceTabs = () => within(screen.getByRole('group', { name: 'Spaces' }));
  const spaceId = () =>
    spaceTabs()
      .getByRole('tab', { selected: true })
      .getAttribute('data-page-tab-id');
  const tabIds = () =>
    within(pane(2))
      .getAllByRole('tab')
      .map((tab) => tab.id);
  const sideTab = (name: string) => within(pane(2)).getByRole('tab', { name });
  const selectReference = async () => {
    await user.click(await awaitCanvas(2));
    await user.click(
      within(
        await screen.findByRole('tree', { name: 'Side layers' }),
      ).getByRole('treeitem', { name: 'B reference' }),
    );
  };
  const writeWidth = async (width: number) => {
    const input = screen.getByRole('textbox', { name: 'Width' });
    await user.clear(input);
    await user.type(input, String(width) + '{Enter}');
  };
  const undo = () =>
    user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );

  window.history.replaceState(null, '', '/editor/' + a.id);
  const first = render(persistedProduct([a, b]));
  await screen.findByText('Ready ' + a.id);
  await waitFor(() =>
    expect(nativeWork.filter((host) => !host.closed)).toHaveLength(1),
  );
  const openViews = () =>
    within(screen.getByRole('tablist', { name: 'Open views' }));
  await user.pointer({
    keys: '[MouseRight]',
    target: openViews().getByRole('tab', { name: 'Retained reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open in split' }),
  );
  await awaitCanvas(2);
  const retainedTabId = sideTab('Retained reference').id;
  await user.click(within(pane(2)).getByRole('button', { name: 'Add tab' }));
  await user.click(
    within(pane(2)).getByRole('button', { name: 'From workspace' }),
  );
  await user.click(
    await within(pane(2)).findByRole('button', { name: 'Side document' }),
  );
  await user.click(
    await within(pane(2)).findByRole('button', { name: 'Foreign canvas' }),
  );
  const sideCanvas = await awaitCanvas(2);
  const mainCanvas = await awaitCanvas(1);
  const mainId = panelViewId(1);
  const sideId = panelViewId(2);
  const originalSpace = spaceId();
  expect(originalSpace).toBeTruthy();
  expect(sideId).toBe(sideTab('Foreign canvas').id);
  expect(tabIds()).toEqual([retainedTabId, sideId]);
  expect(screen.getAllByRole('button', { name: 'Shapes' })).toHaveLength(1);

  const mainCamera = await zoomIn(mainCanvas, mainId);
  await zoomIn(sideCanvas, sideId);
  expect(hostViewport(mainId)).toEqual(mainCamera);
  await selectReference();
  await writeWidth(215);
  const foreignWidth = (page: typeof side) =>
    page.sceneGraph.getNode(reference.id)?.components.transform.width;
  await waitFor(() => expect(foreignWidth(side)).toBe(215));
  expect(main.sceneGraph.getNode(shape.id)?.components.transform.width).toBe(
    120,
  );
  await user.click(screen.getByRole('button', { name: 'Text' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 650, clientY: 300 },
  });
  const editable = () =>
    document.querySelectorAll<HTMLElement>('[contenteditable="true"]');
  await waitFor(() => {
    expect(editable()).toHaveLength(1);
    expect(document.activeElement).toBe(editable()[0]);
  });
  await user.paste('Retained B text');
  await user.click(mainCanvas);
  await waitFor(() => expect(editable()).toHaveLength(0));
  const hasText = (page: typeof side) =>
    [...page.sceneGraph.getAllNodes().values()].some((node) =>
      node.components.text?.doc.toString().includes('Retained B text'),
    );
  expect(hasText(side)).toBe(true);
  const clipboard = await copyCanvas(user, mainCanvas);
  await user.click(sideCanvas);
  await user.paste(clipboard);
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(3));
  await awaitWorkspaceActionsIdle(b);
  await undo();
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(2));
  expect(main.sceneGraph.getRootIds()).toEqual([shape.id]);

  const divider = screen.getByRole('separator', {
    name: 'Resize Space columns',
  });
  const initialWidth = pane(1).style.width;
  act(() => divider.focus());
  for (const key of [
    '{ArrowLeft}',
    '{ArrowRight}',
    '{ArrowLeft}',
    '{ArrowLeft}',
  ]) {
    await user.keyboard(key);
    reconcile();
  }
  const partition = pane(1).style.width;
  expect(partition).not.toBe(initialWidth);
  expect(await awaitCanvas(1)).toBe(mainCanvas);
  expect(await awaitCanvas(2)).toBe(sideCanvas);
  const sideCamera = hostViewport(sideId);
  expect(sideCamera).toHaveLength(3);

  // The actual top-level Page tab leaves the Space and releases its hidden
  // foreign renderer. The original Space tab reattaches the existing two views.
  await user.click(openViews().getByRole('tab', { name: 'Main navigation' }));
  await waitFor(() => {
    expect(sideCanvas.isConnected).toBe(false);
    expect(nativeWork.filter((host) => !host.closed)).toHaveLength(1);
  });
  const retainedSpace = () =>
    spaceTabs()
      .getAllByRole('tab')
      .find((tab) => tab.getAttribute('data-page-tab-id') === originalSpace);
  expect(retainedSpace()).toBeTruthy();
  await user.click(retainedSpace()!);
  await waitFor(() => expect(hostViewport(sideId)).toEqual(sideCamera));
  expect(tabIds()).toEqual([retainedTabId, sideId]);
  expect(sideTab('Foreign canvas').getAttribute('aria-selected')).toBe('true');
  expect(pane(1).style.width).toBe(partition);

  first.unmount();
  await a.destroy();
  await b.destroy();
  await waitFor(() => {
    expect(nativeWork.every((host) => host.closed)).toBe(true);
    expect(a.ydoc.isDestroyed).toBe(true);
    expect(b.ydoc.isDestroyed).toBe(true);
  });
  documents.splice(documents.indexOf(a), 1);
  documents.splice(documents.indexOf(b), 1);
  __resetForMeasurement();
  const restoredA = await WorkspaceDoc.open({ workspaceId: a.id });
  const restoredB = await WorkspaceDoc.open({ workspaceId: b.id });
  documents.push(restoredA, restoredB);
  expect(restoredA).not.toBe(a);
  expect(restoredB).not.toBe(b);
  render(persistedProduct([restoredA, restoredB]));
  await screen.findByText('Ready ' + a.id);
  await awaitCanvas(2);
  expect(spaceId()).toBe(originalSpace);
  expect(tabIds()).toEqual([retainedTabId, sideId]);
  expect(sideTab('Foreign canvas').getAttribute('aria-selected')).toBe('true');
  expect(pane(1).style.width).toBe(partition);
  await waitFor(() => expect(hostViewport(sideId)).toEqual(sideCamera));
  const reopened = restoredB.getPage(side.id)!;
  expect(foreignWidth(reopened)).toBe(215);
  expect(hasText(reopened)).toBe(true);
  expect(restoredA.getPage(main.id)?.sceneGraph.getRootIds()).toEqual([
    shape.id,
  ]);

  await selectReference();
  await writeWidth(333);
  await waitFor(() => expect(foreignWidth(reopened)).toBe(333));
  await undo();
  await waitFor(() => expect(foreignWidth(reopened)).toBe(215));
  const returnedCanvas = await awaitCanvas(2);
  await user.click(
    within(pane(2)).getByRole('button', { name: 'Close Foreign canvas' }),
  );
  await waitFor(() => expect(returnedCanvas.isConnected).toBe(false));
  expect(tabIds()).toEqual([retainedTabId]);
  await user.click(
    within(pane(2)).getByRole('button', { name: 'Close Retained reference' }),
  );
  await waitFor(() => {
    expect(screen.queryByRole('region', { name: 'Pane 2' })).toBeNull();
    expect(nativeWork.filter((host) => !host.closed)).toHaveLength(1);
  });
  expect(foreignWidth(reopened)).toBe(215);
  expect(restoredA.getPage(main.id)?.sceneGraph.getRootIds()).toEqual([
    shape.id,
  ]);
});

it('shares same-Page history and instance links, then materializes a foreign copy with literal tokens, affine clips, fonts and bitmap in one Undo', async () => {
  const a = await WorkspaceDoc.open({
    workspaceId: `linked-a-${crypto.randomUUID()}`,
  });
  const b = await WorkspaceDoc.open({
    workspaceId: `local-b-${crypto.randomUUID()}`,
  });
  documents.push(a, b);
  const page = a.getPages()[0]!;
  const definitions = a.getPage(a.addPage('Definitions'))!;
  const variant = createNode('frame', {
    transform: { x: 0, y: 0, width: 120, height: 80, rotation: 17, skew: 11 },
    children: { clipContent: true },
  });
  const set = wrapVariantInComponentSet(variant);
  set.name = 'Reusable source';
  const bytes = new Uint8Array(
    await readFile(
      resolve(import.meta.dirname, '../../../../src/assets/img/bg.png'),
    ),
  );
  // Uploaded fixture fonts use an explicit alias; the Inter slot belongs to the bundled face.
  const fontBytes = new Uint8Array(
    await readFile(
      resolve(
        import.meta.dirname,
        '../../../../src/assets/fonts/InterVariable.ttf',
      ),
    ),
  );
  const hash = computeImageHash(bytes);
  const child = createNode('rect', {
    transform: { x: 7, y: 9, width: 30, height: 20, rotation: 15, skew: 8 },
    componentLayer: { id: componentLayerId('picture') },
    fills: {
      fills: [
        {
          paint: { type: 'image', imageHash: hash, scaleMode: 'fill' },
          opacity: 1,
          visible: true,
        },
      ],
    },
    valueSources: {
      sources: { 'transform:width': { source: '{childWidth}' } },
    },
  });
  child.name = 'Picture';
  const text = createNode(
    'text',
    {
      transform: { x: 8, y: 40, width: 80, height: 20, rotation: -7, skew: 4 },
      componentLayer: { id: componentLayerId('label') },
    },
    {
      content: { textContent: 'Retained font' },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Source Inter',
        fontWeight: 400,
        fontSize: 14,
      },
    },
  );
  text.name = 'Retained label';
  text.components.text!.autoResize = 'fixed';
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: {
      x: 100,
      y: 150,
      width: 120,
      height: 80,
      rotation: -13,
      skew: 4,
    },
  });
  instance.name = 'Source occurrence';
  await a.atomic('Fixture', () => {
    a.addImage(hash, bytes);
    a.addFont({
      id: 'exact-font',
      family: 'Source Inter',
      weight: 400,
      italic: false,
      bytes: fontBytes,
    });
    a.tokenStore.addSet({
      id: 'source-tokens',
      name: 'Source',
      tokens: {
        childWidth: {
          id: parseTokenId('childWidth'),
          path: 'childWidth',
          name: 'Child width',
          type: 'dimension',
          value: { type: 'dimension', source: '30px' },
        },
      },
    });
    definitions.sceneGraph.addNode(set);
    definitions.sceneGraph.addNode(variant, set.id);
    definitions.sceneGraph.addNode(child, variant.id);
    definitions.sceneGraph.addNode(text, variant.id);
    page.sceneGraph.addNode(instance);
  });
  await runWorkspaceAction(a, 'Resolve fixture tokens', (mutation) =>
    propagateValueSources(a, mutation, new Set(['childWidth'])),
  );
  const sourceTree = resolveInstanceTree({
    pageId: page.id,
    graph: page.sceneGraph,
    components: a.componentIndex,
    instanceId: instance.id,
  })!;
  const user = userEvent.setup();
  window.history.replaceState(null, '', `/editor/${a.id}`);
  render(persistedProduct([a, b], { legacySideFixture: true }));
  await screen.findByText(`Ready ${a.id}`);
  const copied = await copyCanvas(user, document.querySelector('canvas')!);
  await openLegacySidePage(user, page.name);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  let canvases = [...document.querySelectorAll('canvas')];
  await waitFor(() => {
    expect(nativeViewportCalls).toHaveLength(2);
    expect(nativeViewportCalls[0]!.at(-1)).toBeDefined();
    expect(nativeViewportCalls[1]!.at(-1)).toBeDefined();
  });
  const mainCamera = () => nativeViewportCalls[0]!.at(-1)!.slice(0, 3);
  const sideCamera = () => nativeViewportCalls[1]!.at(-1)!.slice(0, 3);
  const initialMainCamera = mainCamera();
  await user.click(canvases[1]!);
  // The new Side session starts below 100%. Establish the zoom baseline
  // through the same focused command route before taking one discrete step.
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(sideCamera()[2]).toBe(1));
  expect(mainCamera()).toEqual(initialMainCamera);
  await user.keyboard('+');
  await waitFor(() => expect(sideCamera()[2]).toBe(2));
  const zoomedSideCamera = sideCamera();
  expect(mainCamera()).toEqual(initialMainCamera);
  await user.paste(copied);
  await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(2));
  const linked = page.sceneGraph.getNode(
    page.sceneGraph.getRootIds().find((id) => id !== instance.id)!,
  )!;
  expect(linked.components.instance).toEqual(instance.components.instance);
  expect(
    definitions.sceneGraph.getNode(child.id)!.components.valueSources!.sources[
      'transform:width'
    ],
  ).toEqual({ source: '{childWidth}' });
  await user.click(canvases[0]!);
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(1));
  expect(sideCamera()).toEqual(zoomedSideCamera);
  expect(mainCamera()).toEqual(initialMainCamera);
  const samePageCanvas = canvases[1]!;
  await openLegacySideWorkspace(user);
  // The legacy Side now holds one view. The foreign canvas replaces the
  // same-Page canvas, without touching Main's original drawable.
  const mainCanvas = canvases[0]!;
  await waitFor(() => {
    expect(samePageCanvas.isConnected).toBe(false);
    expect(mainCanvas.isConnected).toBe(true);
    expect(document.querySelectorAll('canvas')).toHaveLength(2);
    expect(
      screen.getByRole('region', { name: 'Side canvas pane' })
        .querySelectorAll('canvas'),
    ).toHaveLength(1);
  });
  canvases = [...document.querySelectorAll('canvas')];
  await user.click(canvases[1]!);
  await user.paste(copied);
  const graph = b.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getRootIds()).toHaveLength(1));
  const local = graph.getNode(graph.getRootIds()[0]!)!;
  expect(local.components.instance).toBeUndefined();
  expect(local.components.componentSet).toBeDefined();
  // Empty receiving Pages keep the copied world placement, without the variant-instance nudge.
  expect(local.components.transform).toMatchObject({ x: 100, y: 150 });
  const picture = [...graph.getAllNodes().values()].find(
    (n) => n.name === 'Picture',
  )!;
  expect(picture.components.valueSources).toBeUndefined();
  expect(picture.components.transform.width).toBe(30);
  expect(b.getImage(hash)).toEqual(bytes);
  expect(b.getFont('exact-font')!.bytes).toEqual(fontBytes);
  expect(
    [...graph.getAllNodes().values()].some((n) =>
      n.components.text?.doc.toString().includes('Retained font'),
    ),
  ).toBe(true);
  for (const name of ['Picture', 'Retained label']) {
    const layer = sourceTree.layers.find((layer) => layer.node.name === name);
    const copiedLayer = [...graph.getAllNodes().values()].find(
      (n) => n.name === name,
    );
    if (!copiedLayer || !layer?.worldAffine)
      throw new Error(`Missing retained geometry for ${name}`);
    const affine = nodeWorldAffine(graph, copiedLayer.id);
    for (const key of ['a', 'b', 'c', 'd'] as const)
      expect(affine[key]).toBeCloseTo(layer.worldAffine[key], 8);
    expect(affine.tx).toBeCloseTo(layer.worldAffine.tx, 5);
    expect(affine.ty).toBeCloseTo(layer.worldAffine.ty, 5);
  }
  expect(
    [...graph.getAllNodes().values()].some(
      (n) => n.components.children?.clipContent,
    ),
  ).toBe(true);
  const bodyCount = graph.getAllNodes().size;
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(0));
  expect(page.sceneGraph.getRootIds()).toEqual([instance.id]);
  await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(bodyCount));
});

it.each(['immediate-hide', 'queued-hide', 'queued-align'])(
  'captures canvas marquee selection at Layers and queued Properties admission: %s',
  async (scenario) => {
    const queued = scenario !== 'immediate-hide';
    const aligning = scenario === 'queued-align';
    const doc = await WorkspaceTesting.open({
      workspaceId: `selection-admission-${scenario}-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    const graph = doc.getPages()[0]!.sceneGraph;
    // Keep C clear of the multi-selection handles at the initial 20% zoom.
    const nodes = [50, 120, 800].map((x, index) => {
      const node = createNode('rect', {
        transform: { x, y: 50, width: 40, height: 40, rotation: 0 },
      });
      node.name = ['Marquee A', 'Marquee B', 'Unselected C'][index]!;
      graph.addNode(node);
      return node;
    });
    const reconcile = measuredSplitGeometry();
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText(`Ready ${doc.id}`, {}, { timeout: 20_000 });
    await reconcile();
    const tree = screen.getByRole('tree', { name: 'Main layers' });
    const row = (name: string) => within(tree).getByRole('treeitem', { name });
    for (const node of nodes)
      expect(row(node.name).getAttribute('aria-selected')).toBe('false');
    const canvas = document.querySelector<HTMLCanvasElement>(
      '[data-canvas-view="main-canvas"] canvas',
    )!;
    await waitFor(() =>
      expect(nativeViewportCalls[0]!.length).toBeGreaterThan(0),
    );
    const coords = (point: { x: number; y: number }) => {
      // Native camera offsets are in world units. DOM pointer coordinates use CSS pixels.
      const [worldX, worldY, scale] = nativeViewportCalls[0]!.at(-1)!;
      const viewport = { x: worldX * scale, y: worldY * scale, scale };
      const screen = worldToScreen(point, viewport);
      const bounds = canvas.getBoundingClientRect();
      return {
        clientX: screen.x + bounds.left,
        clientY: screen.y + bounds.top,
      };
    };
    await user.pointer([
      {
        keys: '[MouseLeft>]',
        target: canvas,
        coords: coords({ x: 180, y: 200 }),
      },
      { target: canvas, coords: coords({ x: 40, y: 40 }) },
      {
        keys: '[/MouseLeft]',
        target: canvas,
        coords: coords({ x: 40, y: 40 }),
      },
    ]);
    await waitFor(() => {
      expect(row('Marquee A').getAttribute('aria-selected')).toBe('true');
      expect(row('Marquee B').getAttribute('aria-selected')).toBe('true');
    });
    expect(row('Unselected C').getAttribute('aria-selected')).toBe('false');
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = queued
      ? runWorkspaceAction(doc, 'Preceding external I/O', () => held)
      : null;
    try {
      await user.click(
        aligning
          ? screen.getByRole('button', { name: 'Align left' })
          : within(row('Unselected C')).getByRole('button', {
              name: 'Hide layer Unselected C',
            }),
      );
      if (queued) {
        expect(graph.getNode(nodes[1]!.id)!.components.transform.x).toBe(120);
        expect(graph.getNode(nodes[2]!.id)!.components.appearance.visible).toBe(
          true,
        );
        await user.pointer({
          keys: '[MouseLeft]',
          target: canvas,
          coords: coords({ x: 820, y: 70 }),
        });
        await waitFor(() =>
          expect(row('Unselected C').getAttribute('aria-selected')).toBe(
            'true',
          ),
        );
        release();
        await pending;
      }
      await awaitWorkspaceActionsIdle(doc);
      await waitFor(() => {
        if (aligning)
          expect(graph.getNode(nodes[1]!.id)!.components.transform.x).toBe(50);
        else
          expect(
            graph.getNode(nodes[2]!.id)!.components.appearance.visible,
          ).toBe(false);
      });
      await user.keyboard('{Control>}z{/Control}');
      await waitFor(() => {
        expect(graph.getNode(nodes[2]!.id)!.components.appearance.visible).toBe(
          true,
        );
        expect(row('Marquee A').getAttribute('aria-selected')).toBe('true');
        expect(row('Marquee B').getAttribute('aria-selected')).toBe('true');
      });
      expect(row('Unselected C').getAttribute('aria-selected')).toBe('false');
      expect(graph.getNode(nodes[1]!.id)!.components.transform.x).toBe(120);
    } finally {
      release();
      await pending;
    }
  },
);
