import { SPACES_ENABLED } from '@/features/editor/core/editor-tabs/spacesEnabled';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  WorkspaceRealtimeProvider,
  useWorkspaceRealtimeConfiguration,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import { createTestProductServices } from '@test/features/product-access/_testProductComposition';
import { TopBarWorkspace } from '@/features/editor/templates/primary/TopBarWorkspace';
import { RouterProvider } from '@/navigation/RouterProvider';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import axios from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  createNode,
  createInstanceNode,
  textFragmentToPmJson,
  DEFAULT_TEXT_CREATION_PROPERTIES,
  applyMarkToYFragment,
} from '@repo/engine/nodes';
import { computeImageHash, uniformValue } from '@repo/shared';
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
  type ProjectId,
  type WorkspaceId,
  type WorkspaceSummary,
} from '@repo/workspace';
import { __resetForMeasurement } from '@/testing';
import * as platform from '@/platform';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { Editor } from '@/features/editor/ui/editor';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { mapAffinePoint, nodeWorldAffine } from '@repo/engine/geometry';
import { resolveInstanceTree, componentLayerId } from '@repo/engine/scene';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { AiChatInput } from '@/features/editor/ui/ai/AiChatInput';
import type { AiAttachmentRef } from '@/features/editor/core/types/aiAttachment';

const documents: WorkspaceDoc[] = [];
const originalAdapter = axios.defaults.adapter;
let closedHosts = 0;
const hostAssets: Uint8Array[][] = [];
const hostCameras: { x: number; y: number; scale: number }[][] = [];
const hostFonts: {
  bytes: Uint8Array;
  weight: number;
  italic: boolean;
  hostIndex: number;
  familyId: number;
}[] = [];
let metricsTransport:
  | ((hostIndex: number) => platform.NativeRenderCoreHost['textLayoutMetrics'])
  | undefined;

beforeEach(() => {
  editorStorage.remove(`${EDITOR_STORAGE_KEYS.editorTabs}:standalone`);
  __resetForMeasurement();
  setInternalClipboard([]);
  closedHosts = 0;
  hostAssets.length = 0;
  hostCameras.length = 0;
  hostFonts.length = 0;
  metricsTransport = undefined;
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
        const hostIndex = hostAssets.length;
        hostAssets.push(assets);
        const cameras: { x: number; y: number; scale: number }[] = [];
        hostCameras.push(cameras);
        return {
          textLayoutMetrics: metricsTransport?.(hostIndex),
          whenReady: () => Promise.resolve(),
          applyDeltas: () => 0,
          setViewport(x, y, scale) {
            cameras.push({ x, y, scale });
          },
          setChrome() {},
          setBackground() {},
          resizeSurface() {},
          setModifier() {},
          setModifierBox() {},
          setModifierCorner() {},
          cleanModifiers() {},
          registerFont(familyId, _face, bytes, options) {
            hostFonts.push({
              bytes: bytes.slice(),
              hostIndex,
              familyId,
              weight: options.weight,
              italic: options.italic,
            });
          },
          registerAsset(_id, bytes) {
            assets.push(bytes.slice());
          },
          registerAnimationClip() {},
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

function DocumentEditor(props: { doc: WorkspaceDoc; children?: ReactNode }) {
  const existing = useWorkspaceRealtimeConfiguration();
  if (existing) return <ReadyDocumentEditor {...props} />;
  // An ephemeral real document needs the same canonical acquisition authority
  // as ProductApp; Side must borrow this owner, never open an unrelated IDB copy.
  return (
    <WorkspaceRealtimeProvider
      documentId={props.doc.id}
      endpoint='wss://crystal.test/realtime/workspace'
      webSocketProtocols={['crystal-workspace-v2']}
      openDocument={async () => props.doc}
      createClient={() => ({
        start: async () => {},
        dispose: async () => {},
        retryConnection: async () => {},
      })}
    >
      <ReadyDocumentEditor {...props} />
    </WorkspaceRealtimeProvider>
  );
}

function ReadyDocumentEditor({
  doc,
  children,
}: {
  doc: WorkspaceDoc;
  children?: ReactNode;
}) {
  const boot = useBootstrapWorkspace(doc.id, doc);
  if (boot.state !== 'ready') return <p>Opening {doc.id}</p>;
  return (
    <RouterProvider>
      <WorkspaceDocProvider value={doc}>
        <WorkspaceSurfaceProvider value={boot.surface}>
          <Editor.Provider>
            <p>Ready {doc.id}</p>
            {children}
            <PageTabWorkSurfaceBridge canvasColor='#242424'>
              <TopBarPages />
            </PageTabWorkSurfaceBridge>
            <EditorCanvases main={<Editor.Canvas />} />
          </Editor.Provider>
        </WorkspaceSurfaceProvider>
      </WorkspaceDocProvider>
    </RouterProvider>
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

async function copyCanvas(
  user: ReturnType<typeof userEvent.setup>,
  targetCanvas?: HTMLCanvasElement,
) {
  const canvas =
    targetCanvas ??
    (await waitFor(() => {
      const mounted = document.querySelector('canvas');
      if (!mounted) throw new Error('Real editor canvas did not mount');
      return mounted;
    }));
  await user.click(canvas);
  await user.keyboard('{Control>}a{/Control}');
  // user-event omits a canvas copy event when the DOM Selection is empty.
  // Supply its native clipboard precondition; the real editor still owns copy.
  window.getSelection()!.selectAllChildren(screen.getByText(/Ready /));
  const clipboard = await user.copy();
  if (!clipboard) throw new Error('User copy did not supply clipboard data');
  return clipboard;
}

it('routes external text and image pastes once to the focused chat or canvas', async () => {
  const doc = await openDoc('external-paste-routing');
  const graph = doc.getPages()[0]!.sceneGraph;
  // ProseMirror scrolls its caret after paste; jsdom has no Range geometry.
  const createRange = document.createRange.bind(document);
  vi.spyOn(document, 'createRange').mockImplementation(() => {
    const range = createRange();
    Object.defineProperties(range, {
      getClientRects: { value: () => [new DOMRect()] },
      getBoundingClientRect: { value: () => new DOMRect() },
    });
    return range;
  });
  const attached = vi.fn();
  const changed = vi.fn();
  function Composer() {
    const [value, setValue] = useState('');
    const [attachments, setAttachments] = useState<readonly AiAttachmentRef[]>(
      [],
    );
    return (
      <AiChatInput
        id='paste-routing-composer'
        value={value}
        onValueChange={(text) => {
          changed(text);
          setValue(text);
        }}
        attachments={attachments}
        onDraftAttachmentsChange={setAttachments}
        onAttachFiles={(files) => {
          attached(files);
          return files.map(
            (file): AiAttachmentRef => ({
              id: 'pasted-image',
              kind: 'image',
              name: file.name,
              file,
            }),
          );
        }}
        onSubmit={() => {}}
      />
    );
  }
  const user = userEvent.setup();
  const editor = (kind: 'text' | 'image') => (
    <>
      <input
        aria-label='External clipboard source'
        defaultValue='External paste'
      />
      <DocumentEditor doc={doc}>
        <Composer key={kind} />
      </DocumentEditor>
    </>
  );
  const view = render(editor('text'));
  await screen.findByText(`Ready ${doc.id}`);
  const canvas = await waitFor(() => {
    const mounted = document.querySelector('canvas');
    if (!mounted) throw new Error('Real editor canvas did not mount');
    return mounted;
  });

  async function route(kind: 'text' | 'image') {
    await user.click(
      screen.getByRole('textbox', { name: 'External clipboard source' }),
    );
    await user.keyboard('{Control>}a{/Control}');
    let clipboard = await user.copy();
    if (!clipboard) throw new Error('Copy did not provide clipboard data');
    let bytes: Uint8Array<ArrayBuffer> | undefined;
    if (kind === 'image') {
      bytes = new Uint8Array(
        await readFile(resolve(process.cwd(), 'src/assets/img/bg.png')),
      );
      const header = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      );
      // jsdom has no bitmap decoder. The real file, document staging and node creation remain in use.
      vi.stubGlobal('createImageBitmap', async () => ({
        width: header.getUint32(16),
        height: header.getUint32(20),
        close() {},
      }));
      clipboard.items.clear();
      const file = new File([bytes], 'bg.png', { type: 'image/png' });
      clipboard.items.add(file);
      // user-event keeps its FileList empty after items.add; browsers expose that file in both collections.
      clipboard = new Proxy(clipboard, {
        get: (target, key, receiver) =>
          key === 'files' ? [file] : Reflect.get(target, key, receiver),
      });
    }
    const composer = screen.getByRole('textbox', { name: 'Ask AI' });
    expect(composer.textContent).toBe('');
    composer.focus();
    await user.paste(clipboard);
    await waitFor(() =>
      expect(changed).toHaveBeenCalledExactlyOnceWith(
        kind === 'text' ? 'External paste' : '[[attachment:pasted-image]]',
      ),
    );
    expect(graph.getAllNodes().size).toBe(0);
    expect(attached).toHaveBeenCalledTimes(kind === 'image' ? 1 : 0);
    if (kind === 'image') {
      expect(attached.mock.lastCall![0]).toHaveLength(1);
      expect(await attached.mock.lastCall![0][0].toFile()).toBe(
        clipboard.files[0],
      );
    }
    const chatContent = composer.textContent;
    expect(document.querySelector('canvas')).toBe(canvas);
    await user.click(canvas);
    expect(document.activeElement).not.toBe(composer);
    await user.paste(clipboard);
    await waitFor(() => expect(graph.getRootIds()).toHaveLength(1));
    const node = graph.getNode(graph.getRootIds()[0]!)!;
    expect(node.type).toBe(kind === 'text' ? 'text' : 'image');
    if (kind === 'text') {
      expect(node.components.text!.doc.toString()).toContain('External paste');
    } else {
      expect(doc.getImage(computeImageHash(bytes!))).toEqual(bytes);
    }
    expect(changed).toHaveBeenCalledTimes(1);
    expect(attached).toHaveBeenCalledTimes(kind === 'image' ? 1 : 0);
    expect(composer.textContent).toBe(chatContent);
    // One undo removes the complete canvas delivery and leaves the chat draft alone.
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(graph.getAllNodes().size).toBe(0));
    expect(composer.textContent).toBe(chatContent);
  }

  await route('text');
  changed.mockClear();
  attached.mockClear();
  view.rerender(editor('image'));
  await route('image');
});

it('preserves names on Cut to a free canvas and increments collisions on Copy', async () => {
  const doc = await openDoc('cut-paste-authored-names');
  const page = doc.getPages()[0]!;
  const collisionPage = doc.getPage(doc.addPage('Copy collisions'))!;
  const existing = createNode('rect');
  existing.name = 'Copy collision';
  const root = createNode('frame');
  root.name = 'AL H C';
  const child = createNode('rect');
  child.name = 'Imported layer 9007199254740993';
  await doc.atomic('Authored fixture', () => {
    page.sceneGraph.addNode(root);
    page.sceneGraph.addNode(child, root.id);
    collisionPage.sceneGraph.addNode(existing);
  });
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText(`Ready ${doc.id}`);
  await user.click(document.querySelector('canvas')!);
  await user.keyboard('{Control>}a{/Control}');
  window.getSelection()!.selectAllChildren(screen.getByText(/Ready /));
  const cut = await user.cut();
  if (!cut) throw new Error('User cut did not supply clipboard data');
  await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(0));
  await user.paste(cut);
  await waitFor(() => {
    const roots = page.sceneGraph.getRootIds();
    expect(roots).toHaveLength(1);
    expect(page.sceneGraph.getNode(roots[0]!)!.name).toBe('AL H C');
    expect(
      page.sceneGraph.getChildren(roots[0]!).map((node) => node.name),
    ).toEqual(['Imported layer 9007199254740993']);
  });

  await user.click(screen.getByRole('tab', { name: 'Copy collisions' }));
  const copied = await copyCanvas(user);
  await user.paste(copied);
  await waitFor(() =>
    expect(
      collisionPage.sceneGraph
        .getRootIds()
        .map((id) => collisionPage.sceneGraph.getNode(id)!.name),
    ).toEqual(['Copy collision', 'Copy collision 1']),
  );
  const [existingId, copiedId] = collisionPage.sceneGraph.getRootIds();
  expect(existingId).toBe(existing.id);
  expect(collisionPage.sceneGraph.getNode(copiedId!)?.type).toBe('rect');
  expect(collisionPage.sceneGraph.getChildren(copiedId!)).toEqual([]);
  expect(page.sceneGraph.getRootIds()).toHaveLength(1);
});

it.each([
  {
    names: ['Frame 9007199254740993', 'Frame', 'Frame 9007199254740993'],
    expected: [
      'Frame 9007199254740993',
      'Frame 9007199254740994',
      'Frame 9007199254740995',
    ],
  },
  {
    names: ['Frame', 'Frame 9007199254740993', 'Frame'],
    expected: ['Frame 3', 'Frame 9007199254740993', 'Frame 9007199254740994'],
  },
])(
  'preserves authored names and resolves mixed batch collisions in actual navigation paste ($names)',
  async ({ names, expected }) => {
    const source = await openDoc(`naming-source-${crypto.randomUUID()}`);
    const target = await openDoc(`naming-target-${crypto.randomUUID()}`);
    await source.atomic('Authored source', () => {
      for (const name of names) {
        const node = createNode('rect');
        node.name = name;
        source.getPages()[0]!.sceneGraph.addNode(node);
      }
    });
    await target.atomic('Existing target', () => {
      for (const name of ['Frame', 'Frame 2']) {
        const node = createNode('rect');
        node.name = name;
        target.getPages()[0]!.sceneGraph.addNode(node);
      }
    });
    const user = userEvent.setup();
    render(<OrdinaryNavigation source={source} target={target} />);
    await screen.findByText(`Ready ${source.id}`);
    const copied = await copyCanvas(user);
    await user.click(
      screen.getByRole('button', { name: 'Open target workspace' }),
    );
    await screen.findByText(`Ready ${target.id}`);
    await waitFor(() => expect(closedHosts).toBe(1));
    await source.destroy();
    expect(() => source.tokenStore).toThrow();
    await user.click(document.querySelector('canvas')!);
    await user.paste(copied);
    await waitFor(() =>
      expect(
        target
          .getPages()[0]!
          .sceneGraph.getRootIds()
          .map((id) => target.getPages()[0]!.sceneGraph.getNode(id)!.name),
      ).toEqual(['Frame', 'Frame 2', ...expected]),
    );
  },
);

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
    x: 10,
    y: 20,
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
  expect(
    Buffer.compare(
      source.getFont('exact-source-face')!.bytes,
      replacementFontBytes,
    ),
  ).toBe(0);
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
  const { bytes: pastedFontBytes, ...pastedFace } =
    target.getFont('exact-source-face')!;
  expect(pastedFace).toEqual({
    id: 'exact-source-face',
    family: 'Inter',
    weight: 700,
    italic: true,
  });
  expect(Buffer.compare(pastedFontBytes, fontBytes)).toBe(0);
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
  expect(pastedBitmap.components.fills).toMatchObject(bitmap.components.fills!);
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
  expect(
    Buffer.compare(target.getFont('exact-source-face')!.bytes, fontBytes),
  ).toBe(0);
  expect(new Set(graph.getAllNodes().keys()).size).toBe(8);
  const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(control);
  documents.push(reopened);
  expect(reopened.getImage(hash)).toEqual(imageBytes);
  expect(
    Buffer.compare(reopened.getFont('exact-source-face')!.bytes, fontBytes),
  ).toBe(0);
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
    x: 10,
    y: 20,
    width: 60,
    height: 80,
  });
  expect(original.sceneGraph.getRootIds()).toHaveLength(1);
});

it('copies a component definition into the target workspace without foreign dependencies', async () => {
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
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getAllNodes().size).toBe(3));
  const set = [...graph.getAllNodes().values()].find(
    (node) => node.components.componentSet,
  )!;
  expect(
    graph.getNode(set.components.componentSet!.defaultVariantId)?.parentId,
  ).toBe(set.id);
  expect(
    [...graph.getAllNodes().values()].some((node) => node.components.instance),
  ).toBe(false);
});

it('materializes inherited source Themes, color modifiers and typography subfields with source units, removing foreign Theme and text references', async () => {
  const source = await openDoc('theme-source');
  const target = await openDoc('theme-target');
  const boundFamily = 'Clipboard themed face';
  const boundBytes = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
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
          'text:fontFamily': { source: '{body}', subField: 'fontFamily' },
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
    source.addFont({
      id: 'themed-font',
      family: boundFamily,
      weight: 400,
      italic: false,
      bytes: boundBytes,
    });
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
              fontFamily: boundFamily,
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
  expect(target.getFont('themed-font')?.bytes.byteLength).toBe(
    boundBytes.byteLength,
  );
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

it('transfers both a canonical image and an ordinary pasted file with exact bodies after source close', async () => {
  const source = await openDoc('legacy-images-source');
  const target = await openDoc('legacy-images-target');
  const bytes = new Uint8Array(
    await readFile(resolve(process.cwd(), 'src/assets/img/bg.png')),
  );
  const canonicalBytes = new Uint8Array(
    await readFile(
      resolve(
        process.cwd(),
        'src/features/agent/ui/image-reveal/photo-loading-gradient.png',
      ),
    ),
  );
  const hash = computeImageHash(bytes);
  const canonicalHash = computeImageHash(canonicalBytes);
  expect(canonicalHash).not.toBe(hash);

  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText(`Ready ${source.id}`);

  // The actual file is pasted onto an empty source canvas before we author
  // the other image. Only the bitmap decoder crosses the jsdom boundary.
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  vi.stubGlobal('createImageBitmap', async () => ({
    width: header.getUint32(16),
    height: header.getUint32(20),
    close() {},
  }));
  await user.click(screen.getByRole('textbox', { name: 'Image clipboard' }));
  await user.keyboard('{Control>}a{/Control}');
  const external = await user.copy();
  if (!external)
    throw new Error('Native clipboard did not provide its data object');
  external.items.clear();
  external.items.add(new File([bytes], 'bg.png', { type: 'image/png' }));
  await user.click(document.querySelector('canvas')!);
  await user.paste(external);

  const sourceGraph = source.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(sourceGraph.getRootIds()).toHaveLength(1));
  const original = sourceGraph.getNode(sourceGraph.getRootIds()[0]!)!;
  expect(original.components.image?.src).toBe(hash);
  const originalImage = { ...original.components.image! };

  const canonical = createNode('image', {
    transform: { x: 10, y: 20, width: 80, height: 60, rotation: 0 },
    image: { src: canonicalHash, fit: 'contain' },
  });
  await source.atomic('Canonical image', () => {
    source.addImage(canonicalHash, canonicalBytes);
    sourceGraph.addNode(canonical);
  });
  const canonicalImage = {
    ...sourceGraph.getNode(canonical.id)!.components.image!,
  };
  const clipboard = await copyCanvas(user);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText(`Ready ${target.id}`);
  await waitFor(() => expect(closedHosts).toBe(1));
  await source.destroy();
  expect(() => source.tokenStore).toThrow();

  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getRootIds()).toHaveLength(2));
  const byImageHash = new Map(
    graph.getRootIds().map((id) => {
      const node = graph.getNode(id)!;
      return [node.components.image?.src, node] as const;
    }),
  );
  const fromFile = byImageHash.get(hash)!;
  const fromDocument = byImageHash.get(canonicalHash)!;
  expect(fromFile.components.image).toEqual({ ...originalImage, src: hash });
  expect(fromDocument.components.image).toEqual(canonicalImage);
  expect(fromDocument.components.image?.src).toBe(canonicalHash);

  const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(
    target.captureSnapshot(),
  );
  documents.push(reopened);
  for (const [imageHash, imageBytes, nodeId] of [
    [hash, bytes, fromFile.id],
    [canonicalHash, canonicalBytes, fromDocument.id],
  ] as const) {
    expect(target.getImage(imageHash)).toEqual(imageBytes);
    await waitFor(() => expect(hostAssets.at(-1)).toContainEqual(imageBytes));
    expect(reopened.getImage(imageHash)).toEqual(imageBytes);
    expect(
      reopened.getPages()[0]!.sceneGraph.getNode(nodeId)?.components.image?.src,
    ).toBe(imageHash);
  }
});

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

it('copies a foreign instance as an editable local component after the source closes', async () => {
  const source = await openDoc('instance-source');
  const target = await openDoc('instance-target');
  const definitions = source.getPage(source.addPage('Definitions'))!;
  const variant = createNode('frame', {
    transform: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
  });
  const set = wrapVariantInComponentSet(variant);
  set.name = 'Source card';
  const child = createNode('rect', {
    transform: { x: 7, y: 9, width: 30, height: 20, rotation: 0 },
    componentLayer: { id: componentLayerId('source-child') },
  });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: { x: 100, y: 150, width: 120, height: 80, rotation: 0 },
  });
  await source.atomic('Fixture', () => {
    definitions.sceneGraph.addNode(set);
    definitions.sceneGraph.addNode(variant, set.id);
    definitions.sceneGraph.addNode(child, variant.id);
    source.getPages()[0]!.sceneGraph.addNode(instance);
  });
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready instance-source');
  const clipboard = await copyCanvas(user);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready instance-target');
  await source.destroy();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getAllNodes().size).toBe(6));
  const local = graph.getNode(graph.getRootIds()[0]!)!;
  expect(local.components.instance).toBeUndefined();
  expect(local.components.componentSet).toBeDefined();
  expect(local.components.transform).toMatchObject({ x: 100, y: 150 });
  const localVariant = graph.getNode(
    local.components.componentSet!.defaultVariantId,
  )!;
  expect(localVariant.parentId).toBe(local.id);
  expect(localVariant.components.componentVariant).toEqual({ coordinates: {} });
  const localBody = graph.getChildren(localVariant.id)[0]!;
  const localClip = graph.getChildren(localBody.id)[0]!;
  const localContents = graph.getChildren(localClip.id)[0]!;
  const localChild = graph.getChildren(localContents.id)[0]!;
  expect(localChild.components.transform).toMatchObject({
    x: 7,
    y: 9,
    width: 30,
    height: 20,
  });
  expect(localChild.components.componentLayer?.id).not.toBe('source-child');
  expect([local.id, localVariant.id, localChild.id]).not.toContain(instance.id);
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(0));
  await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(6));
  await target.atomic('Edit local definition', () =>
    graph.updateComponent(localChild.id, 'transform', { width: 42 }),
  );
  const canvas = document.querySelector('canvas')!;
  await user.keyboard('{Escape}');
  const camera = await waitFor(() => {
    const value = hostCameras.at(-1)?.at(-1);
    if (!value) throw new Error('Target camera was not published');
    return value;
  });
  const localPoint = {
    clientX: (145 + camera.x) * camera.scale,
    clientY: (195 + camera.y) * camera.scale,
  };
  await user.pointer({
    target: canvas,
    coords: localPoint,
  });
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvas,
    coords: localPoint,
  });
  window
    .getSelection()!
    .selectAllChildren(screen.getByText('Ready instance-target'));
  const localClipboard = await user.copy();
  if (!localClipboard)
    throw new Error('Local component copy did not provide clipboard data');
  await user.paste(localClipboard);
  await waitFor(() => expect(graph.getAllNodes().size).toBe(7));
  const localInstance = [...graph.getAllNodes().values()].find(
    (node) => node.components.instance,
  )!;
  expect(localInstance.components.instance).toEqual({
    componentSetId: local.id,
    variantId: localVariant.id,
  });
  expect(
    resolveInstanceTree({
      pageId: target.getPages()[0]!.id,
      graph,
      components: target.componentIndex,
      instanceId: localInstance.id,
    })?.layers.find((layer) => layer.node.name === localChild.name)?.node
      .components.transform.width,
  ).toBe(42);
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(6));
  expect(graph.getNode(localChild.id)?.components.transform.width).toBe(42);
});

it('freezes nested swaps, hidden layers, text properties, token literals and exact assets into valid local component content', async () => {
  const source = await openDoc('nested-source');
  const target = await openDoc('nested-target');
  const page = source.getPages()[0]!;
  const definitions = source.getPage(source.addPage('Definitions'))!;
  const originalVariant = createNode('frame', {
    cornerRadius: { cornerRadius: uniformValue(4) },
  });
  const originalSet = wrapVariantInComponentSet(originalVariant);
  const swappedVariant = createNode('frame', {
    cornerRadius: { cornerRadius: uniformValue(24) },
  });
  const swappedSet = wrapVariantInComponentSet(swappedVariant);
  const variant = createNode('frame', {
    appearance: { opacity: 0.4, blendMode: 'multiply' },
    effects: {
      effects: [
        {
          type: 'dropShadow',
          visible: true,
          radius: 7,
          offset: { x: 2, y: 3 },
          color: { r: 0, g: 0, b: 0, a: 0.6 },
        },
      ],
    },
    children: { clipContent: true },
    transform: { x: 0, y: 0, width: 200, height: 180, rotation: 0 },
  });
  const set = wrapVariantInComponentSet(variant);
  set.name = 'Card';
  set.components.componentPropertyDefs = {
    definitions: [
      { id: 'shown', name: 'Shown', type: 'boolean', defaultValue: true },
      { id: 'label', name: 'Label', type: 'text', defaultValue: 'Default' },
      {
        id: 'icon',
        name: 'Icon',
        type: 'instanceSwap',
        defaultValue: originalSet.id,
      },
    ],
  };
  const hidden = createNode('rect', {
    componentLayer: { id: componentLayerId('hidden') },
    componentPropertyRefs: { visible: 'shown' },
  });
  hidden.name = 'Hidden';
  const text = createNode(
    'text',
    {
      componentLayer: { id: componentLayerId('label') },
      componentPropertyRefs: { characters: 'label' },
    },
    { content: { textContent: 'Authored text' } },
  );
  text.name = 'Label';
  const nested = createInstanceNode({
    componentSetId: originalSet.id,
    variantId: originalVariant.id,
    transform: { x: 20, y: 70, width: 100, height: 100, rotation: 0 },
  });
  nested.name = 'Nested';
  nested.components.layoutChild = {
    sizing: { horizontal: 'fixed', vertical: 'fixed' },
    participation: 'absolute',
    bounds: { horizontal: {}, vertical: {} },
  };
  nested.components.componentLayer = { id: componentLayerId('nested') };
  nested.components.componentPropertyRefs = { mainComponent: 'icon' };
  const bytes = new Uint8Array(
    await readFile(resolve(process.cwd(), 'src/assets/img/bg.png')),
  );
  const hash = computeImageHash(bytes);
  const image = createNode('rect', {
    componentLayer: { id: componentLayerId('swapped-layer') },
    transform: { x: 3, y: 5, width: 12, height: 14, rotation: 0 },
    valueSources: { sources: { 'transform:width': { source: '{width}' } } },
    fills: {
      fills: [
        {
          paint: { type: 'image', imageHash: hash, scaleMode: 'fill' },
          opacity: 1,
          visible: true,
        },
      ],
    },
  });
  image.name = 'Swapped image';
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: { x: 100, y: 150, width: 200, height: 180, rotation: 0 },
  });
  instance.components.appearance.opacity = 0.2;
  nested.components.appearance.opacity = 0.2;
  instance.components.componentProperties = {
    values: { shown: false, label: 'Captured label', icon: swappedSet.id },
  };
  instance.components.instanceOverrides = {
    properties: [
      {
        layerPath: [],
        property: {
          kind: 'component-field',
          component: 'transform',
          path: ['width'],
        },
        value: { kind: 'value', value: 220 },
      },
    ],
  };
  await source.atomic('Fixture', () => {
    source.tokenStore.addSet({
      id: 'source-values',
      name: 'Source',
      tokens: {
        bodyOpacity: {
          id: parseTokenId('bodyOpacity'),
          path: 'bodyOpacity',
          name: 'Body opacity',
          type: 'opacity',
          value: { type: 'opacity', source: '0.4' },
        },
        outerOpacity: {
          id: parseTokenId('outerOpacity'),
          path: 'outerOpacity',
          name: 'Outer opacity',
          type: 'opacity',
          value: { type: 'opacity', source: '0.7' },
        },
        width: {
          id: parseTokenId('width'),
          path: 'width',
          name: 'Width',
          type: 'dimension',
          value: { type: 'dimension', source: '48px' },
        },
      },
    });
    source.addImage(hash, bytes);
    for (const [definition, owner] of [
      [originalVariant, originalSet],
      [swappedVariant, swappedSet],
      [variant, set],
    ]) {
      definitions.sceneGraph.addNode(owner!);
      definitions.sceneGraph.addNode(definition!, owner!.id);
    }
    definitions.sceneGraph.addNode(hidden, variant.id);
    definitions.sceneGraph.addNode(text, variant.id);
    definitions.sceneGraph.addNode(nested, variant.id);
    definitions.sceneGraph.addNode(image, swappedVariant.id);
    page.sceneGraph.addNode(instance);
  });
  const variantOpacityBinding = await new WorkspaceActionRunner(source).run(
    'Bind selected variant opacity',
    (mutation) =>
      setPropertySource(source, mutation, {
        pageId: definitions.id,
        sceneTarget: { kind: 'node', nodeId: variant.id },
        bindingTarget: { kind: 'appearance', field: 'opacity' },
        authoredSource: '{bodyOpacity}',
      }),
  );
  expect(variantOpacityBinding.ok && variantOpacityBinding.value.ok).toBe(true);
  const opacityBinding = await new WorkspaceActionRunner(source).run(
    'Bind physical opacity',
    (mutation) =>
      setPropertySource(source, mutation, {
        pageId: page.id,
        sceneTarget: { kind: 'node', nodeId: instance.id },
        bindingTarget: { kind: 'appearance', field: 'opacity' },
        authoredSource: '{outerOpacity}',
      }),
  );
  expect(opacityBinding.ok && opacityBinding.value.ok).toBe(true);
  const nestedOpacityBinding = await new WorkspaceActionRunner(source).run(
    'Bind nested physical opacity',
    (mutation) =>
      setPropertySource(source, mutation, {
        pageId: page.id,
        sceneTarget: {
          kind: 'instance-layer',
          instanceId: instance.id,
          layerPath: [componentLayerId('nested')],
        },
        bindingTarget: { kind: 'appearance', field: 'opacity' },
        authoredSource: '{outerOpacity}',
      }),
  );
  expect(nestedOpacityBinding.ok && nestedOpacityBinding.value.ok).toBe(true);
  const collision = source.getPage(source.addPage('Colliding IDs'))!;
  await source.atomic('Other page collision', () => {
    const collidingVariant = createNode('frame');
    const collidingSet = wrapVariantInComponentSet(collidingVariant);
    collidingSet.id = swappedSet.id;
    collidingVariant.parentId = collidingSet.id;
    collision.sceneGraph.addNode(collidingSet);
    collision.sceneGraph.addNode(collidingVariant, collidingSet.id);
  });
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready nested-source');
  // A persisted scalar can be stale while its authored source is valid. The
  // foreign snapshot must materialize the source token before dropping links.
  await source.atomic('Stale physical appearance fallback', () => {
    page.sceneGraph.updateComponent(instance.id, 'appearance', {
      opacity: 0.2,
    });
    definitions.sceneGraph.updateComponent(variant.id, 'appearance', {
      opacity: 0.8,
    });
    definitions.sceneGraph.updateComponent(nested.id, 'appearance', {
      opacity: 0.2,
    });
  });
  expect(
    page.sceneGraph.getNode(instance.id)?.components.appearance.opacity,
  ).toBe(0.2);
  expect(
    definitions.sceneGraph.getNode(nested.id)?.components.appearance.opacity,
  ).toBe(0.2);
  const clipboard = await copyCanvas(user);
  const control = source.captureSnapshot();
  await source.atomic('Source edit after copy', () =>
    definitions.sceneGraph.updateComponent(swappedVariant.id, 'cornerRadius', {
      cornerRadius: uniformValue(99),
    }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready nested-target');
  await source.destroy();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getAllNodes().size).toBe(13));
  const localSet = graph.getNode(graph.getRootIds()[0]!)!;
  const localVariant = graph.getNode(
    localSet.components.componentSet!.defaultVariantId,
  )!;
  expect(localVariant.components.transform.width).toBe(220);
  expect(localVariant.components.appearance.opacity).toBe(0.7);
  const body = graph.getChildren(localVariant.id)[0]!;
  expect(body.components.appearance).toMatchObject({
    opacity: 0.4,
    blendMode: 'multiply',
  });
  expect(body.components.children?.clipContent).toBe(false);
  expect(graph.getChildren(body.id)[0]?.components.children?.clipContent).toBe(
    true,
  );
  expect(body.components.effects?.effects).toMatchObject(
    variant.components.effects!.effects,
  );
  expect(
    [...graph.getAllNodes().values()].find((node) => node.name === 'Hidden')
      ?.components.appearance.visible,
  ).toBe(false);
  expect(
    textFragmentToPmJson(
      [...graph.getAllNodes().values()].find((node) => node.name === 'Label')!
        .components.text!.doc,
    ),
  ).toMatchObject({ content: [{ content: [{ text: 'Captured label' }] }] });
  const localNested = [...graph.getAllNodes().values()].find(
    (node) => node.name === 'Nested',
  )!;
  expect(localNested.components.layoutChild).toEqual(
    nested.components.layoutChild,
  );
  expect(localNested.components.appearance.opacity).toBe(0.7);
  expect(
    graph.getChildren(localNested.id)[0]?.components.appearance.opacity,
  ).toBe(1);
  expect(
    graph.getChildren(
      [...graph.getAllNodes().values()].find((node) => node.name === 'Nested')!
        .id,
    )[0]?.components.cornerRadius?.cornerRadius,
  ).toEqual(uniformValue(24));
  expect(
    [...graph.getAllNodes().values()].find(
      (node) => node.name === 'Swapped image',
    )?.components.transform.width,
  ).toBe(48);
  expect(target.getImage(hash)).toEqual(bytes);
  const localDefs = localSet.components.componentPropertyDefs!.definitions;
  expect(localDefs.map((def) => def.type).sort()).toEqual(['boolean', 'text']);
  expect(localDefs.map((def) => def.defaultValue)).toEqual([
    false,
    'Captured label',
  ]);
  for (const node of graph.getAllNodes().values()) {
    expect(node.components.instance).toBeUndefined();
    expect(node.components.valueSources).toBeUndefined();
    expect(
      node.components.componentPropertyRefs?.mainComponent,
    ).toBeUndefined();
    for (const ref of Object.values(
      node.components.componentPropertyRefs ?? {},
    ))
      expect(localDefs.some((def) => def.id === ref)).toBe(true);
  }
  const localInstance = createInstanceNode({
    componentSetId: localSet.id,
    variantId: localVariant.id,
    transform: { x: 400, y: 100, width: 220, height: 180, rotation: 0 },
  });
  await target.atomic('Edit local scalar defaults and create instance', () => {
    graph.updateComponent(localSet.id, 'componentPropertyDefs', {
      definitions: localDefs.map((def) => ({
        ...def,
        defaultValue: def.type === 'boolean' ? true : 'Local edited label',
      })),
    });
    graph.addNode(localInstance);
  });
  const editable = resolveInstanceTree({
    pageId: target.getPages()[0]!.id,
    graph,
    components: target.componentIndex,
    instanceId: localInstance.id,
  })!;
  expect(
    editable.layers.find((layer) => layer.node.name === 'Hidden')?.node
      .components.appearance.visible,
  ).toBe(true);
  expect(
    textFragmentToPmJson(
      editable.layers.find((layer) => layer.node.name === 'Label')!.node
        .components.text!.doc,
    ),
  ).toMatchObject({ content: [{ content: [{ text: 'Local edited label' }] }] });
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getNode(localInstance.id)).toBeUndefined());
  expect(
    graph.getNode(localSet.id)?.components.componentPropertyDefs?.definitions,
  ).toEqual(localDefs);
  const reopened = await WorkspaceDoc.createEphemeralFromSnapshot(control);
  documents.push(reopened);
  expect(
    reopened.getPage(definitions.id)!.sceneGraph.getNode(swappedVariant.id)
      ?.components.cornerRadius?.cornerRadius,
  ).toEqual(uniformValue(24));
});

function renderWorkspacePair(main: WorkspaceDoc, side: WorkspaceDoc) {
  const { catalog } = createFakeWorkspaceCatalog();
  const otherProject = 'reference-project' as ProjectId;
  catalog.listProjects = async () =>
    [fakeProjectId, otherProject].map((id) => ({
      id,
      teamId: fakeTeamId,
      name: id === fakeProjectId ? 'Main project' : 'Other project',
      sortKey: id,
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    }));
  const entries: WorkspaceSummary[] = [main, side].map(
    (doc, index): WorkspaceSummary => ({
      id: doc.id as WorkspaceId,
      name: index === 0 ? 'Main document' : 'Side document',
      location: {
        kind: 'project',
        teamId: fakeTeamId,
        projectId: index === 0 ? fakeProjectId : otherProject,
      },
      sortKey: doc.id,
      thumbnail: null,
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      lastOpenedAt: 1,
    }),
  );
  catalog.getWorkspace = async (id) =>
    entries.find((entry) => entry.id === id) ?? null;
  catalog.listWorkspaces = async (query) =>
    query.kind === 'project'
      ? entries.filter(
          (entry) =>
            entry.location.kind === 'project' &&
            entry.location.projectId === query.projectId,
        )
      : entries;
  const opened: string[] = [];
  const connections: string[] = [];
  const retired: string[] = [];
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const navigation = vi.spyOn(platform.getClientHost().navigation, 'push');
  const mounted = render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceCatalogProvider
        service={{
          ...createTestProductServices().workspaceCatalog,
          createWorkspaceCatalog: async () => catalog,
        }}
      >
        <RouterProvider>
          <WorkspaceRealtimeProvider
            documentId={main.id}
            endpoint='wss://crystal.test/realtime/workspace'
            webSocketProtocols={['crystal-workspace-v2']}
            openDocument={async ({ workspaceId }) => {
              opened.push(workspaceId);
              return workspaceId === main.id ? main : side;
            }}
            createClient={({ document }) => ({
              start: async () => {
                connections.push(document.id);
              },
              dispose: async () => {
                retired.push(document.id);
              },
              retryConnection: async () => undefined,
            })}
          >
            <input aria-label='Clipboard source' defaultValue='image' />
            <DocumentEditor doc={main}>
              <TopBarWorkspace panelCloseVisible={false} />
            </DocumentEditor>
          </WorkspaceRealtimeProvider>
        </RouterProvider>
      </WorkspaceCatalogProvider>
    </QueryClientProvider>,
  );
  return { ...mounted, opened, connections, retired, navigation };
}

async function openWorkspaceMenu(
  user: ReturnType<typeof userEvent.setup>,
  name = 'Side document',
) {
  await user.click(
    await screen.findByRole('button', { name: 'Main project / Main document' }),
  );
  await user.click(
    await screen.findByRole('menuitem', { name: `Open ${name} beside main` }),
  );
}

async function seedSimpleInstance(doc: WorkspaceDoc) {
  const page = doc.getPages()[0]!;
  const definitions = doc.getPage(doc.addPage('Definitions'))!;
  const variant = createNode('frame', {
    transform: { x: 0, y: 0, width: 120, height: 80, rotation: 0 },
  });
  const set = wrapVariantInComponentSet(variant);
  set.name = 'Shared card';
  const child = createNode('rect', {
    componentLayer: { id: componentLayerId('child') },
  });
  const instance = createInstanceNode({
    componentSetId: set.id,
    variantId: variant.id,
    transform: { x: 20, y: 30, width: 120, height: 80, rotation: 0 },
  });
  await doc.atomic('Fixture', () => {
    definitions.sceneGraph.addNode(set);
    definitions.sceneGraph.addNode(variant, set.id);
    definitions.sceneGraph.addNode(child, variant.id);
    page.sceneGraph.addNode(instance);
  });
  return { page, definitions, set, variant, child, instance };
}

it.each(
  (SPACES_ENABLED ? ['ordinary', 'split'] : ['ordinary']) as readonly (
    | 'ordinary'
    | 'split'
  )[],
)(
  'preserves the same workspace instance and token links through %s Page transfer',
  async (mode) => {
    const doc = await openDoc(`same-instance-${mode}`);
    const { page, definitions, set, variant, instance } =
      await seedSimpleInstance(doc);
    const destination = doc.getPage(doc.addPage('Destination'))!;
    await doc.atomic('Bind source instance', () => {
      doc.tokenStore.addSet({
        id: 'values',
        name: 'Values',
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
      page.sceneGraph.updateComponent(instance.id, 'valueSources', {
        sources: { 'transform:width': { source: '{width}' } },
      });
    });
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText(`Ready same-instance-${mode}`);
    const mainCanvas = await waitFor(() => {
      const canvas = document.querySelector('canvas');
      if (!canvas) throw new Error('Canvas not mounted');
      return canvas;
    });
    const clipboard = await copyCanvas(user, mainCanvas);
    if (mode === 'ordinary')
      await user.click(screen.getByRole('tab', { name: 'Destination' }));
    else {
      await user.pointer({
        keys: '[MouseRight]',
        target: screen.getByRole('tab', { name: 'Destination' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open in split' }),
      );
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
    }
    const targetCanvas =
      mode === 'split'
        ? [...document.querySelectorAll('canvas')].find(
            (canvas) => canvas !== mainCanvas,
          )!
        : document.querySelector('canvas')!;
    await user.click(targetCanvas);
    await user.paste(clipboard);
    await waitFor(() =>
      expect(destination.sceneGraph.getAllNodes().size).toBe(1),
    );
    const pasted = destination.sceneGraph.getNode(
      destination.sceneGraph.getRootIds()[0]!,
    )!;
    expect(pasted.components.instance).toEqual({
      componentSetId: set.id,
      variantId: variant.id,
    });
    expect(pasted.components.valueSources?.sources).toEqual({
      'transform:width': { source: '{width}' },
    });
    expect(pasted.components.componentSet).toBeUndefined();
    expect(
      resolveInstanceTree({
        pageId: destination.id,
        graph: destination.sceneGraph,
        components: doc.componentIndex,
        instanceId: pasted.id,
      })?.layers,
    ).toHaveLength(1);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() =>
      expect(destination.sceneGraph.getAllNodes().size).toBe(0),
    );
    expect(page.sceneGraph.getRootIds()).toEqual([instance.id]);
    expect(
      definitions.sceneGraph.getNode(set.id)?.components.componentSet,
    ).toBeDefined();
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitFor(() =>
      expect(destination.sceneGraph.getAllNodes().size).toBe(1),
    );
  },
);

it.skipIf(!SPACES_ENABLED)(
  'copies a side workspace instance into the clicked main canvas after its real source canvas and document close',
  async () => {
    const target = await openDoc('split-component-target');
    const source = await openDoc('split-component-source');
    const { definitions, variant } = await seedSimpleInstance(source);
    const user = userEvent.setup();
    renderWorkspacePair(target, source);
    await screen.findByText('Ready split-component-target');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const sideCanvas = screen
      .getByRole('region', { name: 'Pane 2' })
      .querySelector('canvas')!;
    const clipboard = await copyCanvas(user, sideCanvas);
    await source.atomic('Source edit after capture', () =>
      definitions.sceneGraph.updateComponent(variant.id, 'transform', {
        width: 999,
      }),
    );
    await closeSideView(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    await source.destroy();
    expect(() => source.tokenStore).toThrow();
    await user.click(document.querySelector('canvas')!);
    await user.paste(clipboard);
    const graph = target.getPages()[0]!.sceneGraph;
    await waitFor(() => expect(graph.getAllNodes().size).toBe(6));
    const local = graph.getNode(graph.getRootIds()[0]!)!;
    expect(local.components.componentSet).toBeDefined();
    expect(local.components.instance).toBeUndefined();
    expect(local.components.transform).toMatchObject({
      x: 20,
      y: 30,
      width: 120,
      height: 80,
    });
    const variantNode = graph.getNode(
      local.components.componentSet!.defaultVariantId,
    )!;
    expect(variantNode.components.transform.width).toBe(120);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(graph.getAllNodes().size).toBe(0));
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitFor(() => expect(graph.getAllNodes().size).toBe(6));
  },
);

it.skipIf(!SPACES_ENABLED)(
  'keeps the admitted component snapshot and clicked target while real font hashing awaits and another canvas overwrites copy',
  async () => {
    const source = await openDoc('async-component-source');
    const target = await openDoc('async-component-target');
    const { page, definitions, variant, instance } =
      await seedSimpleInstance(source);
    const family = 'Clipboard admission face';
    const bytes = new Uint8Array(
      await readFile(
        resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
      ),
    );
    await registerFont(family, new Uint8Array(bytes).buffer, { bundled: true });
    await source.atomic('Font fixture', () => {
      source.addFont({
        id: 'admitted-face',
        family,
        weight: 400,
        italic: false,
        bytes,
      });
      definitions.sceneGraph.addNode(
        createNode(
          'text',
          { componentLayer: { id: componentLayerId('font-label') } },
          {
            creationProperties: {
              ...DEFAULT_TEXT_CREATION_PROPERTIES,
              fontFamily: family,
            },
            content: { textContent: 'Admitted copy' },
          },
        ),
        variant.id,
      );
    });
    const user = userEvent.setup();
    renderWorkspacePair(source, target);
    await screen.findByText('Ready async-component-source');
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const sideCanvas = screen
      .getByRole('region', { name: 'Pane 2' })
      .querySelector('canvas')!;
    const mainCanvas = screen
      .getByRole('region', { name: 'Pane 1' })
      .querySelector('canvas')!;
    const admittedClipboard = await copyCanvas(user, mainCanvas);
    let announce = () => {};
    let release = () => {};
    const admitted = new Promise<void>((resolve) => {
      announce = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let armed = true;
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(
      async (algorithm, data) => {
        // Web Crypto is the host I/O boundary. The real registry, transfer adapter,
        // font safety checks, copy admission and document action remain intact.
        const input = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data);
        if (
          armed &&
          input.byteLength === bytes.byteLength &&
          input.every((value, index) => value === bytes[index])
        ) {
          armed = false;
          announce();
          await held;
        }
        return digest(algorithm, data);
      },
    );
    await user.click(sideCanvas);
    await user.paste(admittedClipboard);
    await admitted;
    try {
      await source.atomic('Later source definition edit', () =>
        definitions.sceneGraph.updateComponent(variant.id, 'transform', {
          width: 333,
        }),
      );
      await copyCanvas(user, mainCanvas);
    } finally {
      release();
    }
    const targetGraph = target.getPages()[0]!.sceneGraph;
    await waitFor(() => expect(targetGraph.getAllNodes().size).toBe(7));
    const local = targetGraph.getNode(targetGraph.getRootIds()[0]!)!;
    expect(local.components.componentSet).toBeDefined();
    expect(local.components.transform.width).toBe(120);
    expect(target.getFont('admitted-face')?.bytes).toEqual(bytes);
    expect(page.sceneGraph.getRootIds()).toEqual([instance.id]);
    expect(
      definitions.sceneGraph.getNode(variant.id)?.components.transform.width,
    ).toBe(333);
    await user.click(sideCanvas);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(targetGraph.getAllNodes().size).toBe(0));
    expect(page.sceneGraph.getRootIds()).toEqual([instance.id]);
    expect(
      definitions.sceneGraph.getNode(variant.id)?.components.transform.width,
    ).toBe(333);
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitFor(() => expect(targetGraph.getAllNodes().size).toBe(7));
    expect(targetGraph.getNode(local.id)?.components.transform.width).toBe(120);
  },
);

it('pastes a selected foreign instance at the shared placement without adopting a colliding foreign parent ID', async () => {
  const source = await openDoc('parented-instance-source');
  const target = await openDoc('parented-instance-target');
  const { page, instance } = await seedSimpleInstance(source);
  const parent = createNode('frame', {
    transform: { x: 100, y: 80, width: 300, height: 200, rotation: 0 },
  });
  await source.atomic('Parent source instance', () => {
    page.sceneGraph.addNode(parent);
    page.sceneGraph.moveNode(instance.id, parent.id);
  });
  const colliding = createNode('frame', {
    transform: { x: 500, y: 500, width: 300, height: 200, rotation: 0 },
  });
  colliding.id = parent.id;
  await target.atomic('Target parent collision', () =>
    target.getPages()[0]!.sceneGraph.addNode(colliding),
  );
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready parented-instance-source');
  const canvas = await waitFor(() => {
    const value = document.querySelector('canvas');
    if (!value) throw new Error('Source canvas not mounted');
    return value;
  });
  const camera = await waitFor(() => {
    const value = hostCameras.at(-1)?.at(-1);
    if (!value) throw new Error('Source camera not published');
    return value;
  });
  const coords = {
    clientX: (150 + camera.x) * camera.scale,
    clientY: (140 + camera.y) * camera.scale,
  };
  await user.pointer({ target: canvas, coords });
  await user.pointer({ keys: '[MouseLeft]', target: canvas, coords });
  window
    .getSelection()!
    .selectAllChildren(screen.getByText('Ready parented-instance-source'));
  const control = source.captureSnapshot();
  const clipboard = await user.copy();
  if (!clipboard)
    throw new Error('Instance copy did not provide clipboard data');
  expect(source.captureSnapshot().update).toEqual(control.update);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready parented-instance-target');
  await source.destroy();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getAllNodes().size).toBe(7));
  const local = [...graph.getAllNodes().values()].find(
    (node) => node.components.componentSet,
  )!;
  expect(local.parentId).toBeNull();
  expect(local.components.transform).toMatchObject({ x: 20, y: 30 });
  expect(graph.getChildren(colliding.id)).toEqual([]);
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getRootIds()).toEqual([colliding.id]));
});

it('preserves current rotated and skewed occurrence corners through canonical local component materialization', async () => {
  const source = await openDoc('affine-component-source');
  const target = await openDoc('affine-component-target');
  const { page, definitions, variant, child, instance } =
    await seedSimpleInstance(source);
  const path = createNode('path', {
    transform: { x: 40, y: 15, width: 30, height: 25, rotation: 9, skew: 3 },
    componentLayer: { id: componentLayerId('affine-path') },
    path: {
      fillRule: 'evenodd',
      subPaths: [
        {
          closed: true,
          vertices: [
            {
              x: 0,
              y: 0,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
            {
              x: 30,
              y: 0,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
            {
              x: 15,
              y: 25,
              handleIn: null,
              handleOut: null,
              vertexType: 'straight',
            },
          ],
        },
      ],
    },
  });
  const text = createNode(
    'text',
    {
      transform: { x: 8, y: 40, width: 80, height: 20, rotation: -7, skew: 4 },
      componentLayer: { id: componentLayerId('affine-text') },
    },
    {
      content: { textContent: 'Affine text' },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: 'Inter',
        fontWeight: 400,
        fontSize: 14,
      },
    },
  );
  text.components.text!.autoResize = 'fixed';
  await source.atomic('Affine fixture', () => {
    definitions.sceneGraph.addNode(path, variant.id);
    definitions.sceneGraph.addNode(text, variant.id);
    definitions.sceneGraph.insertCollectionItem(child.id, 'strokes', {
      paint: { type: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
      weight: uniformValue(3),
      opacity: 1,
      position: 'outside',
      visible: true,
    });
    definitions.sceneGraph.updateComponent(variant.id, 'children', {
      clipContent: true,
    });
    definitions.sceneGraph.updateComponent(variant.id, 'transform', {
      rotation: 17,
      skew: 11,
    });
    definitions.sceneGraph.updateComponent(child.id, 'transform', {
      x: 7,
      y: 9,
      width: 30,
      height: 20,
      rotation: 15,
      skew: 8,
    });
    page.sceneGraph.updateComponent(instance.id, 'instanceOverrides', {
      properties: [
        {
          layerPath: [],
          property: {
            kind: 'component-field',
            component: 'transform',
            path: ['width'],
          },
          value: { kind: 'value', value: 220 },
        },
      ],
    });
    page.sceneGraph.updateComponent(instance.id, 'transform', {
      width: 220,
      rotation: 30,
      skew: 13,
      flipHorizontal: true,
    });
  });
  const sourceTree = resolveInstanceTree({
    pageId: page.id,
    graph: page.sceneGraph,
    components: source.componentIndex,
    instanceId: instance.id,
  })!;
  expect(sourceTree.root.node.components.transform.width).toBe(220);
  const sourceLayer = sourceTree.layers[0]!;
  const sourceCorners = [
    [0, 0],
    [30, 0],
    [30, 20],
    [0, 20],
  ].map(([x, y]) => mapAffinePoint(sourceLayer.worldAffine, { x: x!, y: y! }));
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready affine-component-source');
  const clipboard = await copyCanvas(user);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready affine-component-target');
  await source.destroy();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getAllNodes().size).toBe(8));
  const localChild = [...graph.getAllNodes().values()].find(
    (node) => node.name === child.name,
  )!;
  // Affine decomposition can differ by machine epsilon (observed 7e-15);
  // primitive units remain equal to 12 decimals, with world/clip oracles below.
  for (const sourceLayer of sourceTree.layers) {
    const copied = [...graph.getAllNodes().values()].find(
      (node) => node.name === sourceLayer.sourceNode.name,
    )!;
    expect(copied.components.transform.width).toBeCloseTo(
      sourceLayer.node.components.transform.width,
      12,
    );
    expect(copied.components.transform.height).toBeCloseTo(
      sourceLayer.node.components.transform.height,
      12,
    );
    expect(copied.components.strokes).toEqual(
      sourceLayer.node.components.strokes,
    );
    expect(copied.components.path).toEqual(sourceLayer.node.components.path);
    if (copied.components.text)
      expect(textFragmentToPmJson(copied.components.text.doc)).toEqual(
        textFragmentToPmJson(sourceLayer.node.components.text!.doc),
      );
    const affine = nodeWorldAffine(graph, copied.id);
    for (const field of ['a', 'b', 'c', 'd'] as const)
      expect(affine[field]).toBeCloseTo(sourceLayer.worldAffine[field], 8);
    expect(affine.tx).toBeCloseTo(sourceLayer.worldAffine.tx, 5);
    expect(affine.ty).toBeCloseTo(sourceLayer.worldAffine.ty, 5);
  }
  const { width, height } = localChild.components.transform;
  const localCorners = [
    [0, 0],
    [width, 0],
    [width, height],
    [0, height],
  ].map(([x, y]) =>
    mapAffinePoint(nodeWorldAffine(graph, localChild.id), { x: x!, y: y! }),
  );
  const sourceClip = sourceLayer.clipChain[0]!;
  const localClip = [...graph.getAllNodes().values()].find(
    (node) => node.components.children?.clipContent,
  )!;
  expect(localClip.components.transform.width).toBeCloseTo(
    sourceClip.node.components.transform.width,
    12,
  );
  expect(localClip.components.transform.height).toBeCloseTo(
    sourceClip.node.components.transform.height,
    12,
  );
  const clipAffine = nodeWorldAffine(graph, localClip.id);
  for (const field of ['a', 'b', 'c', 'd'] as const)
    expect(clipAffine[field]).toBeCloseTo(sourceClip.worldAffine[field], 8);
  expect(clipAffine.tx).toBeCloseTo(sourceClip.worldAffine.tx, 5);
  expect(clipAffine.ty).toBeCloseTo(sourceClip.worldAffine.ty, 5);
  const localAffine = nodeWorldAffine(graph, localChild.id);
  for (const field of ['a', 'b', 'c', 'd'] as const)
    expect(localAffine[field]).toBeCloseTo(sourceLayer.worldAffine[field], 8);
  for (const [index, point] of localCorners.entries()) {
    expect(point.x).toBeCloseTo(sourceCorners[index]!.x, 5);
    expect(point.y).toBeCloseTo(sourceCorners[index]!.y, 5);
  }
});

it.skipIf(!SPACES_ENABLED)(
  'measures pasted side instance Hug text with the pasting canvas and its own font ids for the captured face',
  async () => {
    const target = await openDoc('metrics-main-target');
    const source = await openDoc('metrics-side-source');
    const { page, definitions, variant, child, instance } =
      await seedSimpleInstance(source);
    const sideFamily = 'Side namespace face';
    const sideBytes = new Uint8Array(
      await readFile(
        resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
      ),
    );
    const layerId = componentLayerId('source-hug-text');
    const label = createNode(
      'text',
      {
        transform: { x: 5, y: 5, width: 20, height: 10, rotation: 0 },
        componentLayer: { id: layerId },
      },
      {
        content: { textContent: 'Base' },
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: sideFamily,
          fontWeight: 400,
        },
      },
    );
    label.components.text!.autoResize = 'auto-both';
    const mainLabel = createNode(
      'text',
      {},
      {
        content: { textContent: 'Main face' },
        creationProperties: {
          ...DEFAULT_TEXT_CREATION_PROPERTIES,
          fontFamily: 'Main fallback namespace',
          fontWeight: 400,
        },
      },
    );
    mainLabel.components.text!.autoResize = 'auto-both';
    await target.atomic('Main text fixture', () =>
      target.getPages()[0]!.sceneGraph.addNode(mainLabel),
    );
    await source.atomic('Hug text fixture', () => {
      source.addFont({
        id: 'side-metrics-face',
        family: sideFamily,
        weight: 400,
        italic: false,
        bytes: sideBytes,
      });
      definitions.sceneGraph.removeNode(child.id);
      definitions.sceneGraph.addNode(label, variant.id);
      definitions.sceneGraph.updateComponent(variant.id, 'children', {
        clipContent: false,
        flexLayout: {
          mode: 'flex',
          direction: 'horizontal',
          sizing: { horizontal: 'hug', vertical: 'hug' },
          alignment: { horizontal: 'start', vertical: 'start' },
          distribution: { mode: 'packed', gap: 0 },
          wrap: false,
          counterAxis: { mode: 'auto' },
          stacking: 'last-on-top',
          padding: { top: 5, right: 5, bottom: 5, left: 5 },
          strokesIncludedInLayout: true,
        },
      });
      page.sceneGraph.updateComponent(instance.id, 'instanceOverrides', {
        properties: [
          {
            layerPath: [layerId],
            property: { kind: 'text-field', field: 'content' },
            value: { kind: 'value', value: 'Side captured' },
          },
        ],
      });
    });
    const requests: { hostIndex: number; content: string; fontId: number }[] =
      [];
    // Each host interns the captured face under its own id; the same face
    // measures the same in every render-core, whichever id names it.
    const capturedFace: (number | undefined)[] = [];
    metricsTransport = (hostIndex) => (document, _width, _height, revision) => {
      const content = new TextDecoder().decode(document);
      const view = new DataView(
        document.buffer,
        document.byteOffset,
        document.byteLength,
      );
      requests.push({ hostIndex, content, fontId: view.getUint32(28, true) });
      const bytes = new Uint8Array(28);
      const result = new DataView(bytes.buffer);
      result.setUint32(0, 1, true);
      result.setUint32(4, revision, true);
      result.setFloat32(
        8,
        content.includes('Side captured')
          ? view.getUint32(28, true) === capturedFace[hostIndex]
            ? 210
            : 70
          : 20,
        true,
      );
      result.setFloat32(12, 20, true);
      result.setUint32(16, 1, true);
      result.setFloat32(20, 20, true);
      result.setFloat32(24, 15, true);
      return bytes;
    };
    const user = userEvent.setup();
    renderWorkspacePair(target, source);
    await screen.findByText('Ready metrics-main-target');
    // Main's authored fallback family occupies its own serializer slot before
    // the exact source face is registered. Side binds afterward, giving the
    // same captured face a different numeric id without replacing providers.
    await waitFor(() =>
      expect(
        requests.some(
          (request) =>
            request.hostIndex === 0 && request.content.includes('Main face'),
        ),
      ).toBe(true),
    );
    await registerFont(sideFamily, sideBytes.buffer, {
      weight: 400,
      italic: false,
    });
    const mainSourceFaceId = hostFonts
      .filter((font) => font.hostIndex === 0)
      .at(-1)!.familyId;
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const sideCanvas = screen
      .getByRole('region', { name: 'Pane 2' })
      .querySelector('canvas')!;
    const sideSourceFaceId = hostFonts
      .filter((font) => font.hostIndex === 1)
      .at(-1)!.familyId;
    expect(sideSourceFaceId).not.toBe(mainSourceFaceId);
    capturedFace[0] = mainSourceFaceId;
    capturedFace[1] = sideSourceFaceId;
    const before = requests.length;
    const clipboard = await copyCanvas(user, sideCanvas);
    // The copy measures nothing: only another file's paste sizes the text.
    expect(
      requests
        .slice(before)
        .some((request) => request.content.includes('Side captured')),
    ).toBe(false);
    await closeSideView(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    await source.destroy();
    await user.click(document.querySelector('canvas')!);
    await user.paste(clipboard);
    const graph = target.getPages()[0]!.sceneGraph;
    await waitFor(() => expect(graph.getAllNodes().size).toBe(6));
    const local = [...graph.getAllNodes().values()].find(
      (node) => node.components.componentSet,
    )!;
    expect(target.getFont('side-metrics-face')?.bytes).toEqual(sideBytes);
    expect(local.components.transform).toMatchObject({
      width: 220,
      height: 30,
    });
    expect(
      requests.some(
        (request) =>
          request.hostIndex === 0 &&
          request.content.includes('Side captured') &&
          request.fontId === mainSourceFaceId,
      ),
    ).toBe(true);
    const copiedText = [...graph.getAllNodes().values()].find(
      (node) => node.id !== mainLabel.id && node.components.text,
    )!;
    expect(textFragmentToPmJson(copiedText.components.text!.doc)).toMatchObject(
      {
        type: 'doc',
      },
    );
    expect(copiedText.components.text!.doc.toString()).toContain(
      'Side captured',
    );
    expect(
      [...graph.getAllNodes().values()].every(
        (node) => !node.components.instance,
      ),
    ).toBe(true);
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(graph.getRootIds()).toEqual([mainLabel.id]));
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    await waitFor(() => expect(graph.getAllNodes().size).toBe(6));
  },
);

it('preserves projected Hug clip bounds separately from the retained variant child affine after source close', async () => {
  const source = await openDoc('hug-clip-source');
  const target = await openDoc('hug-clip-target');
  const { page, definitions, variant, child, instance } =
    await seedSimpleInstance(source);
  await source.atomic('Hug clip fixture', () => {
    definitions.sceneGraph.updateComponent(variant.id, 'children', {
      clipContent: true,
      flexLayout: {
        mode: 'flex',
        direction: 'horizontal',
        sizing: { horizontal: 'hug', vertical: 'hug' },
        alignment: { horizontal: 'start', vertical: 'start' },
        distribution: { mode: 'packed', gap: 3 },
        wrap: false,
        counterAxis: { mode: 'auto' },
        stacking: 'last-on-top',
        padding: { top: 5, right: 5, bottom: 5, left: 5 },
        strokesIncludedInLayout: true,
      },
    });
    definitions.sceneGraph.updateComponent(variant.id, 'transform', {
      rotation: 17,
      skew: 11,
    });
    definitions.sceneGraph.updateComponent(child.id, 'transform', {
      width: 30,
      height: 20,
      rotation: 15,
      skew: 8,
    });
    page.sceneGraph.updateComponent(instance.id, 'transform', {
      rotation: 30,
      skew: 13,
      flipHorizontal: true,
    });
  });
  const original = resolveInstanceTree({
    pageId: page.id,
    graph: page.sceneGraph,
    components: source.componentIndex,
    instanceId: instance.id,
  })!;
  expect(original.root.node.components.transform.width).not.toBe(
    variant.components.transform.width,
  );
  const layer = original.layers[0]!;
  const clip = layer.clipChain[0]!;
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready hug-clip-source');
  const clipboard = await copyCanvas(user);
  await source.atomic('Edit after capture', () =>
    definitions.sceneGraph.updateComponent(child.id, 'transform', {
      width: 999,
    }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready hug-clip-target');
  await source.destroy();
  await user.click(document.querySelector('canvas')!);
  await user.paste(clipboard);
  const graph = target.getPages()[0]!.sceneGraph;
  await waitFor(() => expect(graph.getRootIds()).toHaveLength(1));
  const localSet = graph.getNode(graph.getRootIds()[0]!)!;
  expect(localSet.components.componentSet).toBeDefined();
  const localChild = [...graph.getAllNodes().values()].find(
    (node) => node.name === child.name,
  )!;
  const childWorld = nodeWorldAffine(graph, localChild.id);
  const localClip = [...graph.getAllNodes().values()].find(
    (node) => node.components.children?.clipContent,
  )!;
  const clipWorld = nodeWorldAffine(graph, localClip.id);
  for (const field of ['a', 'b', 'c', 'd'] as const) {
    expect(childWorld[field]).toBeCloseTo(layer.worldAffine[field], 8);
    expect(clipWorld[field]).toBeCloseTo(clip.worldAffine[field], 8);
  }
  expect(childWorld.tx).toBeCloseTo(layer.worldAffine.tx, 5);
  expect(childWorld.ty).toBeCloseTo(layer.worldAffine.ty, 5);
  expect(clipWorld.tx).toBeCloseTo(clip.worldAffine.tx, 5);
  expect(clipWorld.ty).toBeCloseTo(clip.worldAffine.ty, 5);
  expect(localClip.components.transform.width).toBeCloseTo(
    clip.node.components.transform.width,
    12,
  );
  expect(localClip.components.transform.height).toBeCloseTo(
    clip.node.components.transform.height,
    12,
  );
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(graph.getAllNodes().size).toBe(0));
  await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
  await waitFor(() => expect(graph.getRootIds()).toHaveLength(1));
});

it('preserves a live runtime-only font used only by an off-Page instance when foreign paste brings a colliding captured body', async () => {
  const family = 'Live off-page clipboard face';
  const sourceBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable.ttf'),
    ),
  );
  const targetBody = new Uint8Array(
    await readFile(
      resolve(process.cwd(), 'src/assets/fonts/InterVariable-Bold.ttf'),
    ),
  );
  const source = await openDoc('off-page-font-copy');
  const target = await openDoc('off-page-font-target');
  const text = createNode(
    'text',
    {},
    {
      content: { textContent: 'Captured foreign font' },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
        fontWeight: 400,
      },
    },
  );
  source.getPages()[0]!.sceneGraph.addNode(text);
  await registerFont(family, sourceBody.slice().buffer, {
    weight: 400,
    italic: false,
  });
  const { page, definitions, variant, instance } =
    await seedSimpleInstance(target);
  const instanceText = createNode(
    'text',
    { componentLayer: { id: componentLayerId('off-page-live-text') } },
    {
      content: { textContent: 'Existing live target font' },
      creationProperties: {
        ...DEFAULT_TEXT_CREATION_PROPERTIES,
        fontFamily: family,
        fontWeight: 400,
      },
    },
  );
  definitions.sceneGraph.addNode(instanceText, variant.id);
  expect(
    [...page.sceneGraph.getAllNodes().values()].every(
      (node) => node.type !== 'text',
    ),
  ).toBe(true);
  expect(target.getFonts()).toEqual([]);
  const user = userEvent.setup();
  render(<OrdinaryNavigation source={source} target={target} />);
  await screen.findByText('Ready off-page-font-copy');
  const copied = await copyCanvas(user);
  await user.click(
    screen.getByRole('button', { name: 'Open target workspace' }),
  );
  await screen.findByText('Ready off-page-font-target');
  await source.destroy();
  await registerFont(family, targetBody.slice().buffer, {
    weight: 400,
    italic: false,
  });
  const published = getAllRegistered().find(
    (font) => font.family === family && font.weight === 400 && !font.italic,
  )!;
  expect(new Uint8Array(published.buffer)).toEqual(targetBody);
  const host = hostAssets.length - 1;
  const before = hostFonts.length;
  await user.click(document.querySelector('canvas')!);
  await user.paste(copied);
  // The existing global clipboard must refuse the collision before publishing
  // either the foreign font face or a target document mutation.
  await waitFor(() =>
    expect(
      getAllRegistered().find((font) => font.family === family)?.hash,
    ).toBe(published.hash),
  );
  expect(getAllRegistered().find((font) => font.family === family)).toBe(
    published,
  );
  expect(page.sceneGraph.getRootIds()).toEqual([instance.id]);
  expect(target.getFonts()).toEqual([]);
  expect(
    hostFonts
      .slice(before)
      .filter((font) => font.hostIndex === host)
      .some(
        (font) =>
          font.bytes.length === sourceBody.length &&
          font.bytes.every((byte, index) => byte === sourceBody[index]),
      ),
  ).toBe(false);
  await user.keyboard('{Control>}a{/Control}{Backspace}');
  await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(0));
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() =>
    expect(page.sceneGraph.getRootIds()).toEqual([instance.id]),
  );
});

async function closeSideView(user: ReturnType<typeof userEvent.setup>) {
  const pane = screen.getByRole('region', { name: 'Pane 2' });
  await user.click(within(pane).getByRole('button', { name: /^Close / }));
}
