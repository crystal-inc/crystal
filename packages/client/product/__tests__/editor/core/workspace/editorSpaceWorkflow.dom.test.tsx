import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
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
import { expect, it } from 'vitest';
import {
  documents,
  DocumentEditor,
  nativeWork,
  nativeViewportCalls,
  measuredSplitGeometry,
  persistedProduct,
  openRestartPage,
  showSideLayers,
  sideViewMenu,
  selectSideView,
  setupProductCanvasHarness,
} from './_productCanvasHarness';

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

it.skipIf(!SPACES_ENABLED)(
  'completes A/B shared chrome, text, transfer Undo, rapid resize, tabs/hide and durable new Product lifetime',
  async () => {
    const a = await WorkspaceDoc.open({
      workspaceId: `journey-a-${crypto.randomUUID()}`,
    });
    const b = await WorkspaceDoc.open({
      workspaceId: `journey-b-${crypto.randomUUID()}`,
    });
    documents.push(a, b);
    const main = a.getPages()[0]!;
    const side = b.getPages()[0]!;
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
    window.history.replaceState(null, '', `/editor/${a.id}`);
    const first = render(persistedProduct([a, b]));
    await screen.findByText(`Ready ${a.id}`);
    expect(nativeWork.filter((w) => !w.closed)).toHaveLength(1);
    await user.click(
      await screen.findByRole('button', {
        name: 'Main project / Main document',
      }),
    );
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Open Side document beside main',
      }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const canvases = [...document.querySelectorAll('canvas')];
    expect(screen.getAllByRole('button', { name: 'Shapes' })).toHaveLength(1);
    await user.click(canvases[0]!);
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[0]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const mainCamera = nativeViewportCalls[0]!.at(-1)!.slice(0, 3);
    await user.click(canvases[1]!);
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    let sideCamera = nativeViewportCalls[1]!.at(-1)!.slice(0, 3);
    expect(nativeViewportCalls[0]!.at(-1)!.slice(0, 3)).toEqual(mainCamera);
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'B reference' },
      ),
    );
    const width = screen.getByRole('textbox', { name: 'Width' });
    await user.clear(width);
    await user.type(width, '215{Enter}');
    await waitFor(() =>
      expect(
        side.sceneGraph.getNode(reference.id)!.components.transform.width,
      ).toBe(215),
    );
    expect(main.sceneGraph.getNode(shape.id)!.components.transform.width).toBe(
      120,
    );
    await user.click(screen.getByRole('button', { name: 'Text' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvases[1]!,
      coords: { clientX: 650, clientY: 300 },
    });
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
    );
    const text = document.querySelector<HTMLElement>(
      '[contenteditable="true"]',
    )!;
    await waitFor(() => expect(document.activeElement).toBe(text));
    await user.paste('Retained B text');
    await user.click(canvases[0]!);
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(0),
    );
    expect(
      [...side.sceneGraph.getAllNodes().values()].some(
        (n) => n.type === 'text',
      ),
    ).toBe(true);
    const clipboard = await copyCanvas(user, canvases[0]!);
    await user.click(canvases[1]!);
    await user.paste(clipboard);
    await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(3));
    await awaitWorkspaceActionsIdle(b);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(2));
    expect(main.sceneGraph.getRootIds()).toHaveLength(1);
    const separator = screen.getByRole('separator', {
      name: 'Resize side canvas',
    });
    act(() => separator.focus());
    for (const key of [
      '{ArrowLeft}',
      '{ArrowRight}',
      '{ArrowLeft}',
      '{ArrowLeft}',
    ]) {
      await user.keyboard(key);
      reconcile();
    }
    const partition = separator.getAttribute('aria-valuenow');
    await user.click(
      screen.getByRole('button', { name: 'Maximize side view' }),
    );
    expect(screen.queryByRole('tree', { name: 'Main layers' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Restore split' }));
    reconcile();
    expect(
      screen
        .getByRole('separator', { name: 'Resize side canvas' })
        .getAttribute('aria-valuenow'),
    ).toBe(partition);
    expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
    // Divider resizing re-centres the visible viewport. Persist the current
    // camera at the checkpoint, after that real host geometry transition.
    sideCamera = nativeViewportCalls[1]!.at(-1)!.slice(0, 3);
    await openRestartPage(user, 'Retained reference');
    expect(
      (await sideViewMenu(user)).getAllByRole('button', { name: /^Close / }),
    ).toHaveLength(2);
    await user.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        {
          name: 'Main navigation',
        },
      ),
    );
    // Splits belong to their Main Page. Navigating away hides the pane, while
    // returning through its page tab restores the retained cards together.
    expect(screen.queryByRole('button', { name: 'Side views' })).toBeNull();
    await user.click(
      within(screen.getByRole('tablist', { name: 'Open views' })).getByRole(
        'tab',
        {
          name: main.name,
        },
      ),
    );
    expect(
      (await sideViewMenu(user)).getAllByRole('button', { name: /^Close / }),
    ).toHaveLength(2);
    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
    await waitFor(() =>
      expect(nativeWork.filter((w) => !w.closed)).toHaveLength(1),
    );
    first.unmount();
    await a.destroy();
    await b.destroy();
    await waitFor(() => {
      expect(a.ydoc.isDestroyed).toBe(true);
      expect(b.ydoc.isDestroyed).toBe(true);
    });
    documents.splice(documents.indexOf(a), 1);
    documents.splice(documents.indexOf(b), 1);
    __resetForMeasurement();
    nativeViewportCalls.length = 0;
    const restoredA = await WorkspaceDoc.open({ workspaceId: a.id });
    const restoredB = await WorkspaceDoc.open({ workspaceId: b.id });
    documents.push(restoredA, restoredB);
    render(persistedProduct([restoredA, restoredB]));
    await screen.findByText(`Ready ${a.id}`);
    await user.click(
      await screen.findByRole('button', { name: 'Show side panel' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const strip = await sideViewMenu(user);
    expect(strip.getAllByRole('button', { name: /^Close / })).toHaveLength(2);
    await selectSideView(user, 'Side document');
    await waitFor(() =>
      expect(nativeViewportCalls.at(-1)!.at(-1)!.slice(0, 3)).toEqual(
        sideCamera,
      ),
    );
    expect(
      restoredB.getPages()[0]!.sceneGraph.getNode(reference.id)!.components
        .transform.width,
    ).toBe(215);
    expect(restoredA.getPages()[0]!.sceneGraph.getNode(shape.id)).toBeTruthy();
    await showSideLayers(user);
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'B reference' },
      ),
    );
    const returnedWidth = screen.getByRole('textbox', { name: 'Width' });
    await user.clear(returnedWidth);
    await user.type(returnedWidth, '333{Enter}');
    await waitFor(() =>
      expect(
        restoredB.getPages()[0]!.sceneGraph.getNode(reference.id)!.components
          .transform.width,
      ).toBe(333),
    );
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() =>
      expect(
        restoredB.getPages()[0]!.sceneGraph.getNode(reference.id)!.components
          .transform.width,
      ).toBe(215),
    );
    await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
    await waitFor(() =>
      expect(nativeWork.filter((w) => !w.closed)).toHaveLength(1),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'shares same-Page history and instance links, then materializes a foreign copy with literal tokens, affine clips, fonts and bitmap in one Undo',
  async () => {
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
        transform: {
          x: 8,
          y: 40,
          width: 80,
          height: 20,
          rotation: -7,
          skew: 4,
        },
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
    render(persistedProduct([a, b]));
    await screen.findByText(`Ready ${a.id}`);
    const copied = await copyCanvas(user, document.querySelector('canvas')!);
    await openRestartPage(user, page.name);
    let canvases = [...document.querySelectorAll('canvas')];
    await user.click(canvases[1]!);
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    expect(nativeViewportCalls[0]!.at(-1)![2]).toBe(1.25);
    await user.paste(copied);
    await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(2));
    const linked = page.sceneGraph.getNode(
      page.sceneGraph.getRootIds().find((id) => id !== instance.id)!,
    )!;
    expect(linked.components.instance).toEqual(instance.components.instance);
    expect(
      definitions.sceneGraph.getNode(child.id)!.components.valueSources!
        .sources['transform:width'],
    ).toEqual({ source: '{childWidth}' });
    await user.click(canvases[0]!);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(1));
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25);
    const samePageCanvas = canvases[1]!;
    await user.click(
      screen.getByRole('button', { name: 'Main project / Main document' }),
    );
    await user.click(
      await screen.findByRole('menuitem', {
        name: 'Open Side document beside main',
      }),
    );
    expect(
      (await sideViewMenu(user)).getAllByRole('button', { name: /^Close / }),
    ).toHaveLength(2);
    // Tabs publish before an asynchronously opened document attaches its canvas.
    await waitFor(() => {
      expect(samePageCanvas.isConnected).toBe(false);
      expect(document.querySelectorAll('canvas')).toHaveLength(2);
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
  },
);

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
