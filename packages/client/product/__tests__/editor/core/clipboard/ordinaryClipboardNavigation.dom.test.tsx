import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { useState } from 'react';
import axios from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createNode,
  textFragmentToPmJson,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  applyMarkToYFragment,
} from '@repo/engine/nodes';
import { computeImageHash } from '@repo/shared';
import {
  setInternalClipboard,
  registerFont,
  getAllRegistered,
} from '@repo/renderer';
import { parseTokenId } from '@repo/engine/tokens';
import {
  WorkspaceDoc,
  WorkspaceActionRunner,
  setPropertySource,
  propagateValueSources,
} from '@repo/workspace';
import { __resetForMeasurement } from '@/testing';
import * as platform from '@/platform';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { Editor } from '@/features/editor/ui/editor';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';

const documents: WorkspaceDoc[] = [];
const originalAdapter = axios.defaults.adapter;
let closedHosts = 0;
const hostAssets: Uint8Array[][] = [];
const hostFonts: { bytes: Uint8Array; weight: number; italic: boolean }[] = [];

beforeEach(() => {
  __resetForMeasurement();
  setInternalClipboard([]);
  closedHosts = 0;
  hostAssets.length = 0;
  hostFonts.length = 0;
  const captures = new WeakMap<HTMLElement, number>();
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: {
      configurable: true,
      value(this: HTMLElement, id: number) {
        captures.set(this, id);
      },
    },
    hasPointerCapture: {
      configurable: true,
      value(this: HTMLElement, id: number) {
        return captures.get(this) === id;
      },
    },
    releasePointerCapture: {
      configurable: true,
      value(this: HTMLElement) {
        captures.delete(this);
      },
    },
  });
  axios.defaults.adapter = async (config) => {
    const name = config.url?.split('/').at(-1)?.split('?')[0];
    if (!name?.endsWith('.ttf'))
      throw new Error(`Unexpected I/O: ${config.url}`);
    const bytes = await readFile(
      resolve(process.cwd(), 'src/assets/fonts', name),
    );
    return {
      data: bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      ),
      status: 200,
      statusText: 'OK',
      headers: {},
      config,
    };
  };
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    renderer: {
      kind: 'native',
      createHost: () => {
        const assets: Uint8Array[] = [];
        hostAssets.push(assets);
        return {
          whenReady: () => Promise.resolve(),
          applyDeltas: () => 0,
          setViewport() {},
          setChrome() {},
          setBackground() {},
          resizeSurface() {},
          setModifier() {},
          setModifierBox() {},
          setModifierCorner() {},
          cleanModifiers() {},
          registerFont(_family, _face, bytes, options) {
            hostFonts.push({
              bytes: bytes.slice(),
              weight: options.weight,
              italic: options.italic,
            });
          },
          registerAsset(_id, bytes) {
            assets.push(bytes.slice());
          },
          render: () => 0,
          isContextLost: () => false,
          layoutSnapshot: () => null,
          samplePixel: () => null,
          setCanvasActive() {},
          teardown() {
            closedHosts++;
          },
        } satisfies platform.NativeRenderCoreHost;
      },
    },
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  vi.spyOn(
    HTMLCanvasElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(() => new DOMRect(0, 0, 800, 600));
});

afterEach(async () => {
  cleanup();
  axios.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const name of [
    'setPointerCapture',
    'hasPointerCapture',
    'releasePointerCapture',
  ])
    Reflect.deleteProperty(HTMLElement.prototype, name);
  for (const doc of documents.splice(0)) await doc.destroy();
  __resetForMeasurement();
  setInternalClipboard([]);
});

function DocumentEditor({ doc }: { doc: WorkspaceDoc }) {
  const boot = useBootstrapWorkspace(doc.id, doc);
  if (boot.state !== 'ready') return <p>Opening {doc.id}</p>;
  return (
    <WorkspaceDocProvider value={doc}>
      <WorkspaceSurfaceProvider value={boot.surface}>
        <Editor.Provider>
          <p>Ready {doc.id}</p>
          <PageTabWorkSurfaceBridge canvasColor='#242424'>
            <TopBarPages />
          </PageTabWorkSurfaceBridge>
          <Editor.Canvas />
        </Editor.Provider>
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

function OrdinaryNavigation({
  source,
  target,
}: {
  source: WorkspaceDoc;
  target: WorkspaceDoc;
}) {
  const [current, navigate] = useState(source);
  return (
    <>
      <input aria-label='Image clipboard' defaultValue='Image' />
      <button onClick={() => navigate(target)}>Open target workspace</button>
      <DocumentEditor key={current.id} doc={current} />
    </>
  );
}

async function openDoc(workspaceId: string) {
  const doc = await WorkspaceDoc.createEphemeral({ workspaceId });
  documents.push(doc);
  return doc;
}

async function copyCanvas(user: ReturnType<typeof userEvent.setup>) {
  const canvas = await waitFor(() => {
    const mounted = document.querySelector('canvas');
    if (!mounted) throw new Error('Real editor canvas did not mount');
    return mounted;
  });
  await user.click(canvas);
  await user.keyboard('{Control>}a{/Control}');
  // user-event omits a canvas copy event when the DOM Selection is empty.
  // Supply its native clipboard precondition; the real editor still owns copy.
  window.getSelection()!.selectAllChildren(screen.getByText(/Ready /));
  const clipboard = await user.copy();
  if (!clipboard) throw new Error('User copy did not supply clipboard data');
  return clipboard;
}

it('resolves from the copied source workspace after ordinary navigation closes its canvas and document', async () => {
  const source = await openDoc('copy-source');
  const target = await openDoc('copy-target');
  await source.atomic('Fixture', () => {
    source.tokenStore.addSet({
      id: 's',
      name: 'Source',
      tokens: {
        width: {
          id: parseTokenId('width'),
          path: 'width',
          name: 'Width',
          type: 'dimension',
          value: { type: 'dimension', source: '120px' },
        },
      },
    });
    source.getPages()[0]!.sceneGraph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 20, width: 60, height: 80, rotation: 0 },
        valueSources: { sources: { 'transform:width': { source: '{width}' } } },
      }),
    );
  });
  await target.atomic('Fixture', () =>
    target.tokenStore.addSet({
      id: 't',
      name: 'Target',
      tokens: {
        width: {
          id: parseTokenId('width'),
          path: 'width',
          name: 'Width',
          type: 'dimension',
          value: { type: 'dimension', source: '900px' },
        },
      },
    }),
  );
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready copy-source');
  const clipboard = await copyCanvas(user);
  const captured = source.captureSnapshot();
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready copy-target');
  await waitFor(() => expect(closedHosts).toBe(1));
  await source.destroy();
  expect(() => source.tokenStore).toThrow();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  await waitFor(() =>
    expect(target.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  const targetGraph = target.getPages()[0]!.sceneGraph;
  const pasted = targetGraph.getNode(targetGraph.getRootIds()[0]!)!;
  expect(pasted.components.transform).toMatchObject({
    x: 30,
    y: 40,
    width: 120,
    height: 80,
  });
  expect(pasted.components.valueSources).toBeUndefined();
  const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(captured);
  documents.push(reopened);
  expect(
    reopened
      .getPages()[0]!
      .sceneGraph.getNode(reopened.getPages()[0]!.sceneGraph.getRootIds()[0]!)!
      .components.valueSources?.sources,
  ).toEqual({ 'transform:width': { source: '{width}' } });
});

it('retains bitmap bodies, font tuples and rich text independently of source edits/close; every paste is one undo action', async () => {
  const source = await openDoc('resource-source');
  const target = await openDoc('resource-target');
  const imageBytes = new Uint8Array(
    await readFile(resolve(process.cwd(), 'src/assets/img/bg.png')),
  );
  const fontBytes = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Italic.ttf'),
    ),
  );
  const hash = computeImageHash(imageBytes);
  const frame = createNode('frame', {
    transform: { x: 10, y: 20, width: 200, height: 200, rotation: 0 },
    children: { clipContent: true },
  });
  const group = createNode('group', {
    transform: { x: 0, y: 0, width: 120, height: 100, rotation: 0 },
  });
  const bitmap = createNode('rect', {
    transform: { x: 15, y: 15, width: 80, height: 60, rotation: 15 },
    fills: {
      fills: [
        {
          paint: {
            type: 'image',
            imageHash: hash,
            scaleMode: 'crop',
            cropTransform: [1, 0, 0.1, 0, 1, 0.2],
          },
          opacity: 0.8,
          visible: true,
        },
      ],
    },
  });
  const text = createNode(
    'text',
    { transform: { x: 5, y: 100, width: 120, height: 24, rotation: 0 } },
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Inter',
        fontWeight: 700,
      },
      content: { textContent: 'Retained source text' },
    },
  );
  await source.atomic('Fixture', () => {
    source.addImage(hash, imageBytes);
    source.addFont({
      id: 'exact-source-face',
      family: 'Inter',
      weight: 700,
      italic: true,
      bytes: fontBytes,
    });
    const graph = source.getPages()[0]!.sceneGraph;
    applyMarkToYFragment(text.components.text!.doc, 'fontStyle', 'italic');
    graph.addNode(frame);
    graph.addNode(group, frame.id);
    graph.addNode(bitmap, group.id);
    graph.addNode(text, frame.id);
  });
  const sourceText = textFragmentToPmJson(
    source.getPages()[0]!.sceneGraph.getNode(text.id)!.components.text!.doc,
  );
  const control = source.captureSnapshot();
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready resource-source');
  const clipboard = await copyCanvas(user);
  const replacementFontBytes = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-BoldItalic.ttf'),
    ),
  );
  await source.atomic('Edit after copy', () => {
    source
      .getPages()[0]!
      .sceneGraph.updateComponent(bitmap.id, 'transform', { width: 160 });
    source.addFont({
      id: 'exact-source-face',
      family: 'Inter',
      weight: 700,
      italic: true,
      bytes: replacementFontBytes,
    });
  });
  expect(source.getFont('exact-source-face')?.bytes).toEqual(
    replacementFontBytes,
  );
  // Defensive reads are mutable caller values, and cannot alter the retained payload.
  source.getImage(hash)!.fill(0);
  source.getFont('exact-source-face')!.bytes.fill(0);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready resource-target');
  await waitFor(() => expect(closedHosts).toBe(1));
  await source.destroy();
  expect(() => source.tokenStore).toThrow();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getAllNodes().size).toBe(4));
  expect(target.getImage(hash)).toEqual(imageBytes);
  expect(target.getFont('exact-source-face')).toEqual({
    id: 'exact-source-face',
    family: 'Inter',
    weight: 700,
    italic: true,
    bytes: fontBytes,
  });
  const pastedBitmap = [...graph.getAllNodes().values()].find(
    (node) => node.type === 'rect',
  )!;
  const pastedText = [...graph.getAllNodes().values()].find(
    (node) => node.type === 'text',
  )!;
  expect(pastedBitmap.components.transform).toMatchObject({
    width: 80,
    height: 60,
    rotation: 15,
  });
  expect(pastedBitmap.components.fills).toEqual(bitmap.components.fills);
  expect(textFragmentToPmJson(pastedText.components.text!.doc)).toEqual(
    sourceText,
  );
  expect(
    new Set([
      ...graph.getAllNodes().keys(),
      frame.id,
      group.id,
      bitmap.id,
      text.id,
    ]).size,
  ).toBe(8);
  expect(graph.getNode(pastedBitmap.parentId!)?.type).toBe('group');
  expect(graph.getNode(pastedText.parentId!)?.type).toBe('frame');
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(0));
  expect(target.getImage(hash)).toEqual(imageBytes);
  await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(4));
  const repeatedUpdates: number[] = [];
  const observeRepeatedUpdate = (update: Uint8Array) => {
    repeatedUpdates.push(update.byteLength);
  };
  target.ydoc.on('update', observeRepeatedUpdate);
  await user.paste(clipboard);
  await waitFor(() => expect(graph.getAllNodes().size).toBe(8));
  target.ydoc.off('update', observeRepeatedUpdate);
  // Real scene/text writes still encode; the already present font/image bodies do not.
  expect(repeatedUpdates.reduce((sum, bytes) => sum + bytes, 0)).toBeLessThan(
    fontBytes.byteLength,
  );
  expect(target.getFont('exact-source-face')?.bytes).toEqual(fontBytes);
  expect(new Set(graph.getAllNodes().keys()).size).toBe(8);
  const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(control);
  documents.push(reopened);
  expect(reopened.getImage(hash)).toEqual(imageBytes);
  expect(reopened.getFont('exact-source-face')?.bytes).toEqual(fontBytes);
  expect(
    textFragmentToPmJson(
      reopened.getPages()[0]!.sceneGraph.getNode(text.id)!.components.text!.doc,
    ),
  ).toEqual(sourceText);
});

it('preserves authored bindings when the user navigates to another Page of the same workspace', async () => {
  const doc = await openDoc('same-workspace-copy');
  const original = doc.getPages()[0]!;
  const second = doc.getPage(doc.addPage('Destination'))!;
  await doc.atomic('Fixture', () => {
    doc.tokenStore.addSet({
      id: 's',
      name: 'Tokens',
      tokens: {
        width: {
          id: parseTokenId('width'),
          path: 'width',
          name: 'Width',
          type: 'dimension',
          value: { type: 'dimension', source: '120px' },
        },
      },
    });
    original.sceneGraph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 20, width: 60, height: 80, rotation: 0 },
        valueSources: { sources: { 'transform:width': { source: '{width}' } } },
      }),
    );
  });
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready same-workspace-copy');
  const clipboard = await copyCanvas(user);
  await user.click(screen.getByRole('tab', { name: 'Destination' }));
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  await waitFor(() => expect(second.sceneGraph.getRootIds()).toHaveLength(1));
  const pasted = second.sceneGraph.getNode(second.sceneGraph.getRootIds()[0]!)!;
  expect(pasted.components.valueSources?.sources).toEqual({
    'transform:width': { source: '{width}' },
  });
  expect(pasted.components.transform).toMatchObject({
    x: 30,
    y: 40,
    width: 60,
    height: 80,
  });
  expect(original.sceneGraph.getRootIds()).toHaveLength(1);
});

it('refuses the entire cross-workspace selection containing a component instead of writing foreign dependencies', async () => {
  const source = await openDoc('component-source');
  const target = await openDoc('component-target');
  await source.atomic('Fixture', () =>
    source.getPages()[0]!.sceneGraph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 20, width: 60, height: 80, rotation: 0 },
      }),
    ),
  );
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready component-source');
  await copyCanvas(user);
  await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
  await waitFor(() =>
    expect(
      [...source.getPages()[0]!.sceneGraph.getAllNodes().values()].some(
        (node) => node.components.componentSet !== undefined,
      ),
    ).toBe(true),
  );
  const clipboard = await copyCanvas(user);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready component-target');
  await source.destroy();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  await waitFor(() =>
    expect(errors).toHaveBeenCalledWith(
      '[clipboard] placePayload threw:',
      expect.objectContaining({ message: expect.stringContaining('CRY-269') }),
    ),
  );
  expect(target.getPages()[0]!.sceneGraph.getAllNodes().size).toBe(0);
});

it('materializes inherited source Themes, color modifiers and typography subfields with source units, removing foreign Theme and text references', async () => {
  const source = await openDoc('theme-source');
  const target = await openDoc('theme-target');
  const frame = createNode('frame', {
    transform: { x: 10, y: 20, width: 200, height: 200, rotation: 0 },
    children: { clipContent: false },
    themeOverrides: { overrides: { scheme: 'scoped' } },
  });
  const rect = createNode('rect', {
    transform: { x: 10, y: 10, width: 7, height: 40, rotation: 0 },
    fills: {
      fills: [
        {
          referenceId: 'paint',
          paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
          visible: true,
          opacity: 1,
        },
      ],
    },
    valueSources: {
      sources: {
        'transform:width': { source: '{size}' },
        'fill:paint:paint': {
          source: '{color}',
          modifier: { type: 'alpha', value: '{alpha}', space: 'srgb' },
        },
      },
    },
  });
  const text = createNode(
    'text',
    {
      transform: { x: 0, y: 60, width: 160, height: 50, rotation: 0 },
      valueSources: {
        sources: {
          'text:fontSize': { source: '{body}', subField: 'fontSize' },
          'text:lineHeight': { source: '{body}', subField: 'lineHeight' },
          'text:letterSpacing': { source: '{body}', subField: 'letterSpacing' },
        },
      },
    },
    { content: { textContent: 'Copy scoped typography' } },
  );
  const rangedText = createNode(
    'text',
    {},
    {
      content: { textContent: 'Bound Plain' },
    },
  );
  await source.atomic('Fixture', () => {
    source.tokenStore.setBaseFontSize(24);
    source.tokenStore.addSet({
      id: 'global',
      name: 'Global',
      tokens: {
        globalSize: {
          id: parseTokenId('globalSize'),
          path: 'size',
          name: 'Size',
          type: 'sizing',
          value: { type: 'sizing', source: '999px' },
        },
      },
    });
    source.tokenStore.addSet({
      id: 'scoped',
      name: 'Scoped',
      tokens: {
        size: {
          id: parseTokenId('size'),
          path: 'size',
          name: 'Size',
          type: 'sizing',
          value: { type: 'sizing', source: '3rem' },
        },
        color: {
          id: parseTokenId('color'),
          path: 'color',
          name: 'Color',
          type: 'color',
          value: { type: 'color', source: '#ff0000' },
        },
        alpha: {
          id: parseTokenId('alpha'),
          path: 'alpha',
          name: 'Alpha',
          type: 'opacity',
          value: { type: 'opacity', source: '0.4' },
        },
        rangedSize: {
          id: parseTokenId('rangedSize'),
          path: 'rangedSize',
          name: 'Ranged size',
          type: 'fontSize',
          value: { type: 'fontSize', source: '2rem' },
        },
        rangedHeight: {
          id: parseTokenId('rangedHeight'),
          path: 'rangedHeight',
          name: 'Ranged height',
          type: 'dimension',
          value: { type: 'dimension', source: '125%' },
        },
        body: {
          id: parseTokenId('body'),
          path: 'body',
          name: 'Body',
          type: 'typography',
          value: {
            type: 'typography',
            parts: {
              fontFamily: 'Inter',
              fontWeight: '400',
              fontSize: '1.5rem',
              lineHeight: '150%',
              letterSpacing: '5%',
            },
          },
        },
      },
    });
    source.tokenThemeStore.createGroup({ id: 'scheme', name: 'Scheme' });
    source.tokenThemeStore.createTokenTheme({
      id: 'global-mode',
      name: 'Global',
      groupId: 'scheme',
      sets: [
        { setId: 'global', status: 'enabled' },
        { setId: 'scoped', status: 'disabled' },
      ],
    });
    source.tokenThemeStore.createTokenTheme({
      id: 'scoped',
      name: 'Scoped',
      groupId: 'scheme',
      sets: [
        { setId: 'global', status: 'disabled' },
        { setId: 'scoped', status: 'enabled' },
      ],
    });
    source.tokenThemeStore.selectTokenTheme('scheme', 'global-mode');
    const graph = source.getPages()[0]!.sceneGraph;
    graph.addNode(frame);
    graph.addNode(rect, frame.id);
    graph.addNode(text, frame.id);
    graph.addNode(rangedText, frame.id);
    const fragment = graph.getNode(rangedText.id)!.components.text!.doc;
    applyMarkToYFragment(fragment, 'fontSize', 9, {
      tokenRef: 'rangedSize',
      range: { from: 1, to: 6 },
    });
    applyMarkToYFragment(
      fragment,
      'lineHeight',
      { unit: 'px', value: 10 },
      {
        tokenRef: 'rangedHeight',
        range: { from: 1, to: 6 },
      },
    );
  });
  const control = source.captureSnapshot();
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready theme-source');
  const clipboard = await copyCanvas(user);
  expect(source.captureSnapshot().update).toEqual(control.update);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready theme-target');
  await source.destroy();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getAllNodes().size).toBe(4));
  const copiedRect = [...graph.getAllNodes().values()].find(
    (node) => node.type === 'rect',
  )!;
  expect(copiedRect.components.transform.width).toBe(72);
  expect(copiedRect.components.fills?.fills[0]!.paint).toEqual({
    type: 'solid',
    color: { r: 1, g: 0, b: 0, a: 0.4 },
  });
  for (const node of graph.getAllNodes().values()) {
    expect(node.components.themeOverrides).toBeUndefined();
    expect(node.components.valueSources).toBeUndefined();
  }
  const copiedText = [...graph.getAllNodes().values()].find(
    (node) => node.type === 'text',
  )!;
  expect(textFragmentToPmJson(copiedText.components.text!.doc)).toMatchObject({
    content: [
      {
        content: [
          {
            marks: expect.arrayContaining([
              { type: 'fontSize', attrs: { value: 36, tokenRef: null } },
              {
                type: 'lineHeight',
                attrs: {
                  value: { unit: 'percent', value: 150 },
                  tokenRef: null,
                },
              },
              {
                type: 'letterSpacing',
                attrs: { value: { unit: 'percent', value: 5 }, tokenRef: null },
              },
            ]),
          },
        ],
      },
    ],
  });
  const copiedRange = [...graph.getAllNodes().values()].find(
    (node) =>
      node.type === 'text' &&
      JSON.stringify(textFragmentToPmJson(node.components.text!.doc)).includes(
        'Bound',
      ),
  )!;
  expect(textFragmentToPmJson(copiedRange.components.text!.doc)).toMatchObject({
    content: [
      {
        content: [
          {
            text: 'Bound',
            marks: expect.arrayContaining([
              { type: 'fontSize', attrs: { value: 48, tokenRef: null } },
              {
                type: 'lineHeight',
                attrs: {
                  value: { unit: 'percent', value: 125 },
                  tokenRef: null,
                },
              },
            ]),
          },
          {
            text: ' Plain',
            marks: expect.arrayContaining([
              {
                type: 'fontSize',
                attrs: {
                  value: DEFAULT_TEXT_CREATION_PROPERTIES.fontSize,
                  tokenRef: null,
                },
              },
            ]),
          },
        ],
      },
    ],
  });
});

it.each(['canonical', 'ordinary-file-paste'] as const)(
  'transfers legacy image nodes (%s) with their exact bodies after source close',
  async (representation) => {
    const source = await openDoc(`legacy-source-${representation}`);
    const target = await openDoc(`legacy-target-${representation}`);
    const bytes = new Uint8Array(
      await readFile(resolve(process.cwd(), 'src/assets/img/bg.png')),
    );
    const hash = computeImageHash(bytes);
    if (representation === 'canonical')
      await source.atomic('Fixture', () => {
        source.addImage(hash, bytes);
        source.getPages()[0]!.sceneGraph.addNode(
          createNode('image', {
            transform: { x: 10, y: 20, width: 80, height: 60, rotation: 0 },
            image: { src: hash, fit: 'contain' },
          }),
        );
      });
    const user = userEvent.setup();
    render(<OrdinaryNavigation source={source} target={target} />);
    await screen.findByText(`Ready legacy-source-${representation}`);
    if (representation === 'ordinary-file-paste') {
      // jsdom has no bitmap decoder; supply actual PNG header dimensions only
      // at the browser decode I/O boundary. FileReader/node creation remain real.
      const header = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      );
      vi.stubGlobal('createImageBitmap', async () => ({
        width: header.getUint32(16),
        height: header.getUint32(20),
        close() {},
      }));
      await user.click(
        screen.getByRole('textbox', { name: 'Image clipboard' }),
      );
      await user.keyboard('{Control>}a{/Control}');
      const external = await user.copy();
      if (!external)
        throw new Error('Native clipboard did not provide its data object');
      external.items.clear();
      external.items.add(new File([bytes], 'bg.png', { type: 'image/png' }));
      await user.click(document.querySelector('canvas')!);
      await user.paste(external);
      await waitFor(() =>
        expect(source.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
      );
    }
    const sourceGraph = source.getPages()[0]!.sceneGraph;
    const original = sourceGraph.getNode(sourceGraph.getRootIds()[0]!)!;
    const originalImage = { ...original.components.image! };
    const clipboard = await copyCanvas(user);
    await user.click(
      screen.getByRole('button', { name: 'Open target workspace' }),
    );
    await screen.findByText(`Ready legacy-target-${representation}`);
    await waitFor(() => expect(closedHosts).toBe(1));
    await source.destroy();
    expect(() => source.tokenStore).toThrow();
    await user.click(document.querySelector('canvas')!);
    await user.paste(clipboard);
    const graph = target.getPages()[0]!.sceneGraph;
    await waitFor(() => expect(graph.getRootIds()).toHaveLength(1));
    const copied = graph.getNode(graph.getRootIds()[0]!)!;
    expect(copied.components.image).toEqual({ ...originalImage, src: hash });
    expect(target.getImage(hash)).toEqual(bytes);
    await waitFor(() =>
      expect(
        hostAssets
          .at(-1)
          ?.some(
            (asset) =>
              asset.length === bytes.length &&
              asset.every((value, index) => value === bytes[index]),
          ),
      ).toBe(true),
    );
    const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
      target.captureSnapshot(),
    );
    documents.push(reopened);
    expect(reopened.getImage(hash)).toEqual(bytes);
    expect(
      reopened.getPages()[0]!.sceneGraph.getNode(copied.id)?.components.image
        ?.src,
    ).toBe(hash);
  },
);

it('uses the current canonical font resource after authored copy and resource replacement in the same workspace', async () => {
  const doc = await openDoc('same-workspace-font');
  const original = doc.getPages()[0]!;
  const destination = doc.getPage(doc.addPage('Destination'))!;
  const oldBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Italic.ttf'),
    ),
  );
  const currentBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-BoldItalic.ttf'),
    ),
  );
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Inter',
        fontWeight: 700,
      },
      content: { textContent: 'Current logical face' },
    },
  );
  await doc.atomic('Fixture', () => {
    applyMarkToYFragment(text.components.text!.doc, 'fontStyle', 'italic');
    doc.addFont({
      id: 'logical-face',
      family: 'Inter',
      weight: 700,
      italic: true,
      bytes: oldBody,
    });
    original.sceneGraph.addNode(text);
  });
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready same-workspace-font');
  const clipboard = await copyCanvas(user);
  await doc.atomic('Replace logical font body', () => {
    doc.addFont({
      id: 'logical-face',
      family: 'Inter',
      weight: 700,
      italic: true,
      bytes: currentBody,
    });
  });
  await user.click(screen.getByRole('tab', { name: 'Destination' }));
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  await waitFor(
    () => expect(destination.sceneGraph.getRootIds()).toHaveLength(1),
    { timeout: 2000 },
  );
  expect(doc.getFont('logical-face')?.bytes).toEqual(currentBody);
  expect(
    textFragmentToPmJson(
      destination.sceneGraph.getNode(destination.sceneGraph.getRootIds()[0]!)!
        .components.text!.doc,
    ),
  ).toEqual(
    textFragmentToPmJson(
      original.sceneGraph.getNode(text.id)!.components.text!.doc,
    ),
  );
  await waitFor(() =>
    expect(
      hostFonts.some(
        (font) =>
          font.weight === 700 &&
          font.italic &&
          font.bytes.length === currentBody.length &&
          font.bytes.every((byte, index) => byte === currentBody[index]),
      ),
    ).toBe(true),
  );
});

it('refuses foreign copy of a persisted Property source whose percentage lacks a canonical geometry basis', async () => {
  const source = await openDoc('missing-basis-source');
  const target = await openDoc('missing-basis-target');
  const page = source.getPages()[0]!;
  const node = createNode('rect');
  const id = parseTokenId('card-size');
  await source.atomic('Fixture', () => {
    page.sceneGraph.addNode(node);
    source.tokenStore.addSet({ id: 'sizes', name: 'Sizes', tokens: {} });
    source.tokenStore.setToken('sizes', id, {
      id,
      setId: 'sizes',
      path: 'card.size',
      name: 'Card size',
      type: 'sizing',
      value: { type: 'sizing', source: '40px' },
    });
  });
  const runner = new WorkspaceActionRunner(source);
  await runner.run('Bind width', (mutation) =>
    setPropertySource(source, mutation, {
      pageId: page.id,
      sceneTarget: { kind: 'node', nodeId: node.id },
      bindingTarget: { kind: 'transform', field: 'width' },
      authoredSource: '{card.size}',
    }),
  );
  const propagated = await runner.run(
    'Change to missing-basis percentage',
    (mutation) => {
      source.tokenStore.setToken('sizes', id, {
        id,
        setId: 'sizes',
        path: 'card.size',
        name: 'Card size',
        type: 'sizing',
        value: { type: 'sizing', source: '50%' },
      });
      return propagateValueSources(source, mutation, new Set(['card.size']));
    },
  );
  expect(propagated.ok && propagated.value).toMatchObject([
    { ok: false, error: { code: 'missing-basis' } },
  ]);
  expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(40);
  const control = source.captureSnapshot();
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready missing-basis-source');
  const clipboard = await copyCanvas(user);
  expect(source.captureSnapshot().update).toEqual(control.update);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready missing-basis-target');
  await source.destroy();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() =>
    expect(graph.getAllNodes().size > 0 || errors.mock.calls.length > 0).toBe(
      true,
    ),
  );
  expect(
    [...graph.getAllNodes().values()].map((n) => n.components.transform.width),
  ).toEqual([]);
  expect(errors).toHaveBeenCalledWith(
    '[clipboard] placePayload threw:',
    expect.objectContaining({
      message: expect.stringContaining('missing-basis'),
    }),
  );
});

it('keeps the current runtime-only font when authored user paste navigates to another Page', async () => {
  const doc = await openDoc('same-workspace-runtime-font');
  const original = doc.getPages()[0]!;
  const destination = doc.getPage(doc.addPage('Runtime destination'))!;
  const family = 'Authored runtime clipboard face';
  const oldBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const currentBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  await registerFont(family, new Uint8Array(oldBody).buffer, {
    subsetTag: 'latin',
    unicodeRange: 'U+0000-00FF',
    axes: { wght: 400 },
    bundled: true,
  });
  const text = createNode(
    'text',
    {},
    {
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
      },
      content: { textContent: 'Current runtime face' },
    },
  );
  await doc.atomic('Fixture', () => original.sceneGraph.addNode(text));
  expect(doc.getFonts().length).toBe(0);
  const originalText = textFragmentToPmJson(
    original.sceneGraph.getNode(text.id)!.components.text!.doc,
  );
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready same-workspace-runtime-font');
  const clipboard = await copyCanvas(user);
  await user.click(screen.getByRole('tab', { name: 'Runtime destination' }));
  const currentHash = await registerFont(
    family,
    new Uint8Array(currentBody).buffer,
    {
      subsetTag: 'latin',
      unicodeRange: 'U+0020-00FF',
      axes: { wght: 650 },
      bundled: true,
    },
  );
  const current = getAllRegistered().find(
    (font) => font.family === family && font.subsetTag === 'latin',
  )!;
  expect(current.hash).toBe(currentHash);
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  await waitFor(() =>
    expect(destination.sceneGraph.getRootIds()).toHaveLength(1),
  );
  const pasted = destination.sceneGraph.getNode(
    destination.sceneGraph.getRootIds()[0]!,
  )!;
  expect(textFragmentToPmJson(pasted.components.text!.doc)).toEqual(
    originalText,
  );
  expect(
    textFragmentToPmJson(
      original.sceneGraph.getNode(text.id)!.components.text!.doc,
    ),
  ).toEqual(originalText);
  const active = getAllRegistered().find(
    (font) => font.family === family && font.subsetTag === 'latin',
  )!;
  expect(active.hash).toBe(currentHash);
  expect(active === current).toBe(true);
  expect(active.unicodeRanges).toEqual([[32, 255]]);
  expect(active.defaultAxes).toEqual({ wght: 650 });
  const activeBytes = new Uint8Array(active.buffer);
  expect(
    activeBytes.length === currentBody.length &&
      activeBytes.every((byte, index) => byte === currentBody[index]),
  ).toBe(true);
  expect(doc.getFonts().length).toBe(0);
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() =>
    expect(destination.sceneGraph.getRootIds()).toHaveLength(0),
  );
  expect(original.sceneGraph.getRootIds()).toEqual([text.id]);
  expect(getAllRegistered().some((font) => font === current)).toBe(true);
  await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await waitFor(() =>
    expect(destination.sceneGraph.getRootIds()).toHaveLength(1),
  );
  expect(getAllRegistered().some((font) => font === current)).toBe(true);
});
