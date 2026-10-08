import { createEditorSpaceStorage } from '@/features/editor/core/storage/editorSpaceStorage';
import {
  editorStorage,
  EDITOR_STORAGE_KEYS,
} from '@/features/editor/core/storage/editorStorage';
import { EditorSpaceProvider } from '@/features/editor/core/workspace/EditorSpaceContext';
import { restoreWorkspaceCanvasContent } from '@/features/editor/core/hooks/useOpenWorkspaceCanvasBeside';
import { WorkspaceCanvas } from '@/features/editor/ui/editor/components/WorkspaceCanvas';
import '../../../features/onboarding/_existingAccountRpc';
import * as Y from 'yjs';
import { ProductApp } from '@/ProductApp';
import { signedInProductAuth } from '../../../features/auth/_testProductRuntime';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { SELECTION_KEY } from '@/features/editor/core/workspace/selectionSnapshot';
import { getActiveTextEditingContext } from '@/features/text-editor/activeContext';
import { setNumericPropertySource } from '@/features/editor/core/operations/values/setValueSource';
import { buildTextDocFragment, textFragmentToPmJson } from '@repo/engine/nodes';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import {
  WorkSpaceContext,
  useWorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { StrictMode, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  WorkspaceRealtimeProvider,
  WorkspaceRealtimeScope,
  useWorkspaceRealtimeConfiguration,
  type WorkspaceRealtimeProviderClientFactory,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import { createLocalProductServices } from '@/createLocalProductServices';
import { TopBarWorkspace } from '@/features/editor/templates/primary/TopBarWorkspace';
import { RouterProvider } from '@/navigation/RouterProvider';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { parseTokenId } from '@repo/engine/tokens';
import { createNode } from '@repo/engine/nodes';
import axios from 'axios';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  WorkspaceDoc,
  propagateValueSources,
  type ProjectId,
  type WorkspaceId,
  type WorkspaceSummary,
} from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { __resetForMeasurement } from '@/testing';
import { isApplePlatform } from '@/shared/utils/keyboard';
import * as platform from '@/platform';
import type { NativeRenderCoreHost } from '@/platform';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import { WorkspaceDocProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { Editor } from '@/features/editor/ui/editor';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { awaitWorkspaceActionsIdle } from '@/features/editor/core/workspace/workspaceActions';
import { SharedLayers } from '@/features/editor/templates/primary/SharedLayers';
import { addTestSet } from '../../../_tokenTestUtils';
import { WorkSpaceTokens } from '@/features/editor/templates/primary/WorkSpaceTokens';
import { InspectorContent } from '@/features/editor/templates/primary/Inspector';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
} from '../../../../../../renderer/__tests__/render-core/delta/_deltaDecodeV2';
import { createTauriRenderCoreHost } from '../../../../../../../apps/native/src/host/tauriRenderCoreHost';
import { FRAME_RECORD } from '../../../../../../../apps/native/src/host/render-core/nativeFrameCodec';
import { inertTextMeasurement } from '../../../../../../../apps/native/__tests__/host/_inertTextMeasurement';
import { usePublishCanvasViewportRect } from '@/features/editor/templates/primary/shell/usePublishCanvasViewportRect';
import { useZoomKeyboard } from '@/features/editor/core/hooks/useZoomKeyboard';

const documents: WorkspaceDoc[] = [];
const originalAdapter = axios.defaults.adapter;
const originalElementFromPoint = Object.getOwnPropertyDescriptor(
  document,
  'elementFromPoint',
);
const originalRangeRects = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getClientRects',
);
const originalRangeBounds = Object.getOwnPropertyDescriptor(
  Range.prototype,
  'getBoundingClientRect',
);
const nativeWork: {
  budgets: number[];
  discards: number;
  renders: number;
  deltas: number;
  selection: number;
  assets: Uint8Array[];
  sizes: [number, number][];
  active: boolean[];
  rects: Parameters<NonNullable<NativeRenderCoreHost['setCanvasRect']>>[0][];
  closed: boolean;
}[] = [];
const nativeScenes: DecodedPoolV2[] = [];
const nativeBoundary: { owner: number; command: string; args: unknown }[] = [];
let pendingQuotaReply: {
  entered: (owner: number) => void;
  reply: Promise<void>;
} | null = null;
let prepareNativeHost = () => Promise.resolve();
let useRealNativeTransport = false;
let useProductionResourceBudget = false;
let pendingSideFrame: { entered: () => void; reply: Promise<number> } | null =
  null;
const nativeViewportCalls: Parameters<NativeRenderCoreHost['setViewport']>[][] =
  [];

beforeEach(() => {
  editorStorage.remove(`${EDITOR_STORAGE_KEYS.editorSpace}:test-user`);
  __resetForMeasurement();
  useProductionResourceBudget = false;
  nativeViewportCalls.length = 0;
  nativeScenes.length = 0;
  nativeBoundary.length = 0;
  pendingQuotaReply = null;
  nativeWork.length = 0;
  prepareNativeHost = () => Promise.resolve();
  useRealNativeTransport = false;
  pendingSideFrame = null;
  // Existing PM DOM fixture seam: jsdom omits browser text geometry. Native
  // observations supply actual geometry; this fixture only permits real PM input.
  if (typeof document.elementFromPoint !== 'function')
    Object.defineProperty(document, 'elementFromPoint', {
      configurable: true,
      value: () => null,
    });
  if (typeof Range.prototype.getClientRects !== 'function')
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value: () => document.createElement('span').getClientRects(),
    });
  if (typeof Range.prototype.getBoundingClientRect !== 'function')
    Object.defineProperty(Range.prototype, 'getBoundingClientRect', {
      configurable: true,
      value: () => new DOMRect(),
    });
  // Real font bytes through the network I/O seam; bootstrap/font registration stay real.
  axios.defaults.adapter = async (config) => {
    const name = config.url?.split('/').at(-1)?.split('?')[0];
    if (!name?.endsWith('.ttf'))
      throw new Error(`Unexpected network request: ${config.url}`);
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
        const viewports: Parameters<NativeRenderCoreHost['setViewport']>[] = [];
        nativeViewportCalls.push(viewports);
        const scene = new DecodedPoolV2();
        nativeScenes.push(scene);
        const work: (typeof nativeWork)[number] = {
          budgets: [],
          discards: 0,
          renders: 0,
          deltas: 0,
          selection: 0,
          assets: [],
          sizes: [],
          active: [],
          rects: [],
          closed: false,
        };
        nativeWork.push(work);
        let resourceRevision = 0;
        let resourceTarget = 512 * 1024 * 1024;
        const resourceSnapshot = () => ({
          hostInstance: `io-fixture-${nativeWork.indexOf(work)}`,
          revision: resourceRevision,
          referenceTargetBytes: 512 * 1024 * 1024,
          representableMinimumBytes: 1024 * 1024,
          configuredTargetBytes: resourceTarget,
          cacheLimitBytes: 0,
          tilePoolBytes: 0,
          cpuDecodedLimitBytes: 0,
          retainedTextLimitBytes: 0,
          contextBudgetedBytes: 0,
          contextPurgeableBytes: 0,
          externalEffectBytes: 0,
          cpuEncodedBytesEstimate: 0,
          cpuRgbaBytesEstimate: 0,
          deviceResidentBytes: null,
          pinnedBytes: null,
          inFlightBytes: null,
          reclaimedBytes: null,
          gpuCompleted: null,
        });
        if (useRealNativeTransport)
          return {
            ...createTauriRenderCoreHost({
              textMeasurement: inertTextMeasurement(),
              invoke: async (command, args) => {
                nativeBoundary.push({
                  owner: nativeWork.indexOf(work),
                  command,
                  args,
                });
                if (
                  useProductionResourceBudget &&
                  [
                    'claim_canvas_resource_budget',
                    'read_canvas_resource_budget',
                    'set_canvas_resource_budget',
                    'discard_canvas_derived_resources',
                  ].includes(command)
                ) {
                  if (command === 'set_canvas_resource_budget') {
                    const intent = args as {
                      revision: number;
                      targetBytes: number;
                    };
                    resourceRevision = intent.revision;
                    resourceTarget = intent.targetBytes;
                    work.budgets.push(resourceTarget);
                    if (pendingQuotaReply) {
                      const pending = pendingQuotaReply;
                      pendingQuotaReply = null;
                      pending.entered(nativeWork.indexOf(work));
                      await pending.reply;
                    }
                  }
                  if (command === 'discard_canvas_derived_resources')
                    work.discards++;
                  return resourceSnapshot();
                }
                if (command === 'resize_surface') {
                  const dimensions = args as { width: number; height: number };
                  work.sizes.push([dimensions.width, dimensions.height]);
                } else if (command === 'set_canvas_output_rect') {
                  const { rect } = args as {
                    rect: (typeof work.rects)[number];
                  };
                  if (rect.width <= 0 || rect.height <= 0)
                    throw new Error('invalid canvas output geometry');
                  work.rects.push(rect);
                } else if (command === 'set_canvas_active') {
                  work.active.push((args as { active: boolean }).active);
                } else if (command === 'frame_commit') {
                  const bytes = args as Uint8Array;
                  const data = new DataView(
                    bytes.buffer,
                    bytes.byteOffset,
                    bytes.byteLength,
                  );
                  let offset = 12;
                  for (
                    let index = 0;
                    index < data.getUint16(6, true);
                    index++
                  ) {
                    const tag = data.getUint8(offset);
                    const length = data.getUint32(offset + 4, true);
                    const body = bytes.subarray(
                      offset + 8,
                      offset + 8 + length,
                    );
                    const value = new DataView(
                      body.buffer,
                      body.byteOffset,
                      body.byteLength,
                    );
                    if (tag === FRAME_RECORD.APPLY_DELTAS) {
                      work.deltas++;
                      applyDeltaV2ToPool(scene, body.slice().buffer);
                    } else if (tag === FRAME_RECORD.SET_VIEWPORT)
                      viewports.push([
                        value.getFloat32(0, true),
                        value.getFloat32(4, true),
                        value.getFloat32(8, true),
                        value.getFloat32(12, true),
                        value.getFloat32(16, true),
                        value.getFloat32(20, true),
                      ]);
                    else if (tag === FRAME_RECORD.SET_CHROME)
                      work.selection = value.getUint16(0, true);
                    offset += 8 + length;
                  }
                  work.renders++;
                  if (nativeWork.indexOf(work) === 1 && pendingSideFrame) {
                    const pending = pendingSideFrame;
                    pendingSideFrame = null;
                    pending.entered();
                    return pending.reply;
                  }
                  return 0;
                }
                return undefined;
              },
            }),
            whenReady: prepareNativeHost,
          } satisfies NativeRenderCoreHost;
        return {
          whenReady: prepareNativeHost,
          applyDeltas: (buffer) => {
            work.deltas++;
            applyDeltaV2ToPool(scene, buffer);
            return 0;
          },
          setViewport: (...viewport) => viewports.push(viewport),
          setChrome(bytes) {
            work.selection = new DataView(
              bytes.buffer,
              bytes.byteOffset,
              bytes.byteLength,
            ).getUint16(0, true);
          },
          setBackground() {},
          resizeSurface(width, height) {
            work.sizes.push([width, height]);
          },
          setCanvasRect(rect) {
            work.rects.push(rect);
          },
          setModifier() {},
          setModifierBox() {},
          setModifierCorner() {},
          cleanModifiers() {},
          registerFont() {},
          registerAsset(_id, bytes) {
            work.assets.push(bytes.slice());
          },
          render: () => {
            work.renders++;
            return 0;
          },
          isContextLost: () => false,
          layoutSnapshot: () => null,
          samplePixel: () => null,
          setCanvasActive(active) {
            work.active.push(active);
          },
          teardown() {
            work.closed = true;
          },
        } satisfies NativeRenderCoreHost;
      },
    },
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600);
  const captures = new WeakMap<HTMLElement, number>();
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: {
      configurable: true,
      value: function (this: HTMLElement, id: number) {
        captures.set(this, id);
      },
    },
    hasPointerCapture: {
      configurable: true,
      value: function (this: HTMLElement, id: number) {
        return captures.get(this) === id;
      },
    },
    releasePointerCapture: {
      configurable: true,
      value: function (this: HTMLElement) {
        captures.delete(this);
      },
    },
  });
  vi.spyOn(
    HTMLCanvasElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(() => new DOMRect(0, 0, 800, 600));
  document.documentElement.style.setProperty('--selection', '#0099ff');
  document.documentElement.style.setProperty('--canvas-dot', '#e0e0e0');
});

afterEach(async () => {
  cleanup();
  axios.defaults.adapter = originalAdapter;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  for (const [owner, key, original] of [
    [document, 'elementFromPoint', originalElementFromPoint],
    [Range.prototype, 'getClientRects', originalRangeRects],
    [Range.prototype, 'getBoundingClientRect', originalRangeBounds],
  ] as const) {
    if (original) Object.defineProperty(owner, key, original);
    else Reflect.deleteProperty(owner, key);
  }
  for (const name of [
    'setPointerCapture',
    'hasPointerCapture',
    'releasePointerCapture',
  ])
    Reflect.deleteProperty(HTMLElement.prototype, name);
  for (const doc of documents.splice(0)) await doc.destroy();
  __resetForMeasurement();
});

function DocumentEditor(props: {
  doc: WorkspaceDoc;
  canonical?: boolean;
  children?: ReactNode;
  layers?: ReactNode;
  geometry?: boolean;
}) {
  const existing = useWorkspaceRealtimeConfiguration();
  // Isolated Main publication tests keep the provided document in their caller lifetime.
  return props.canonical === false || existing ? (
    <ReadyDocumentEditor {...props} />
  ) : (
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
  layers = <SharedLayers />,
  geometry = false,
}: {
  doc: WorkspaceDoc;
  children?: ReactNode;
  layers?: ReactNode;
  geometry?: boolean;
}) {
  useZoomKeyboard();
  const boot = useBootstrapWorkspace(doc.id, doc);
  if (boot.state !== 'ready') return <p>Opening {doc.id}</p>;
  return (
    <WorkspaceDocProvider value={doc}>
      <WorkspaceSurfaceProvider value={boot.surface}>
        <Editor.Provider>
          <p>Ready {doc.id}</p>
          {children}
          {geometry ? <MeasuredCanvasWorkArea /> : null}
          <PageTabWorkSurfaceBridge canvasColor='#242424'>
            <TopBarPages />
          </PageTabWorkSurfaceBridge>
          <PrimaryToolbar />
          <EditorCanvases main={<Editor.Canvas />} />
          {layers}
          <InspectorContent />
        </Editor.Provider>
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

function MeasuredCanvasWorkArea() {
  const ref = usePublishCanvasViewportRect(0);
  return <div aria-label='Canvas work area' ref={ref} />;
}

/** jsdom has no layout. This supplies only measured DOM geometry at the host I/O boundary. */
function measuredSplitGeometry() {
  const observers = new Set<{
    target: Element;
    callback: ResizeObserverCallback;
    width: number | null;
    height: number | null;
  }>();
  class GeometryObserver implements ResizeObserver {
    private readonly callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    observe(target: Element) {
      observers.add({
        target,
        callback: this.callback,
        width: null,
        height: null,
      });
    }
    unobserve(target: Element) {
      for (const entry of observers)
        if (entry.target === target && entry.callback === this.callback)
          observers.delete(entry);
    }
    disconnect() {
      for (const entry of observers)
        if (entry.callback === this.callback) observers.delete(entry);
    }
  }
  vi.stubGlobal('ResizeObserver', GeometryObserver);
  const bounds = (element: Element): DOMRect => {
    if (element.getAttribute('aria-label') === 'Canvas work area')
      return new DOMRect(12, 18, 900, 600);
    const pane = element.closest<HTMLElement>(
      '[aria-label="Side canvas pane"], [aria-label="Main canvas pane"]',
    );
    if (!pane) return new DOMRect(0, 0, 800, 600);
    if (pane.getAttribute('aria-label') === 'Main canvas pane') {
      const width =
        pane.style.right === '100%'
          ? 0
          : pane.style.right.startsWith('calc(')
            ? Number(pane.style.right.match(/([\d.]+)px/)?.[1])
            : window.innerWidth;
      return new DOMRect(0, 0, width, window.innerHeight);
    }
    const isContent =
      element.hasAttribute('data-canvas-view') ||
      element instanceof HTMLCanvasElement;
    return new DOMRect(
      Number.parseFloat(pane.style.left),
      Number.parseFloat(pane.style.top) + (isContent ? 36 : 0),
      Number.parseFloat(pane.style.width),
      Number.parseFloat(pane.style.height) - (isContent ? 36 : 0),
    );
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return bounds(this);
    },
  );
  vi.spyOn(
    HTMLCanvasElement.prototype,
    'getBoundingClientRect',
  ).mockImplementation(function (this: HTMLElement) {
    return bounds(this);
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(
    function (this: HTMLElement) {
      return bounds(this).width;
    },
  );
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return bounds(this).height;
    },
  );
  return () =>
    act(() => {
      for (const observation of [...observers]) {
        const rect = bounds(observation.target);
        if (
          observation.width === rect.width &&
          observation.height === rect.height
        )
          continue;
        observation.width = rect.width;
        observation.height = rect.height;
        observation.callback(
          [
            {
              target: observation.target,
              contentRect: rect,
            } as ResizeObserverEntry,
          ],
          {} as ResizeObserver,
        );
      }
    });
}

function ActualSharedSidebar() {
  const value = useWorkSpaceValue({
    open: false,
    toggle: () => {},
    availableModels: [],
  });
  return (
    <WorkSpaceContext value={value}>
      <SidebarHomeView />
    </WorkSpaceContext>
  );
}

function DeferredDocumentEditor({ doc }: { doc: WorkspaceDoc }) {
  const boot = useBootstrapWorkspace(doc.id, doc);
  const [visible, show] = useState(false);
  if (boot.state !== 'ready') return <p>Opening {doc.id}</p>;
  return (
    <WorkspaceDocProvider value={doc}>
      <WorkspaceSurfaceProvider value={boot.surface}>
        <p>Ready {doc.id}</p>
        <button onClick={() => show(true)}>Show replacement canvas</button>
        {visible ? (
          <Editor.Provider>
            <PrimaryToolbar />
            <Editor.Canvas />
            <InspectorContent />
          </Editor.Provider>
        ) : (
          <p>Preparing replacement canvas</p>
        )}
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

function ReplacingEditor({
  previous,
  current,
  deferCurrent = false,
}: {
  previous: WorkspaceDoc;
  current: WorkspaceDoc;
  deferCurrent?: boolean;
}) {
  const [replacing, replace] = useState(false);
  const [retainPrevious, retain] = useState(true);
  return (
    <>
      <input aria-label='Clipboard source' defaultValue='image' />
      <button onClick={() => replace(true)}>Open replacement workspace</button>
      <button onClick={() => retain(false)}>Close previous editor</button>
      {retainPrevious ? (
        <section hidden={replacing} aria-label='Previous editor'>
          <DocumentEditor doc={previous} canonical={false} />
        </section>
      ) : null}
      {replacing ? (
        <section aria-label='Current editor'>
          {deferCurrent ? (
            <DeferredDocumentEditor doc={current} />
          ) : (
            <DocumentEditor doc={current} canonical={false} />
          )}
        </section>
      ) : null}
    </>
  );
}

async function deferredImageClipboard(
  user: ReturnType<typeof userEvent.setup>,
  imageName = 'bg.png',
) {
  // Obtain the public clipboard data object through a normal browser copy action.
  await user.click(screen.getByRole('textbox', { name: 'Clipboard source' }));
  await user.keyboard('{Control>}a{/Control}');
  const clipboard = await user.copy();
  if (!clipboard) throw new Error('Browser clipboard did not supply data');
  clipboard.items.clear();
  let release = () => {};
  let entered = () => {};
  const inFlight = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const fileRead = new Promise<void>((resolve) => {
    release = resolve;
  });
  const bytes = await readFile(
    resolve(process.cwd(), 'src/assets/img', imageName),
  );
  const file = new File([bytes], imageName, {
    type: imageName.endsWith('.jpg') ? 'image/jpeg' : 'image/png',
  });
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => {
      entered();
      await fileRead;
      return bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
      );
    },
  });
  clipboard.items.add(file);
  return { clipboard, inFlight, release, bytes };
}

it.each([false, true])(
  'keeps the replacement canvas editable when the previous editor releases its resources (StrictMode: %s)',
  async (strict) => {
    const previous = await WorkspaceTesting.open({
      workspaceId: 'previous-main',
    });
    const current = await WorkspaceTesting.open({
      workspaceId: 'current-main',
    });
    documents.push(previous, current);
    const user = userEvent.setup();
    const content = <ReplacingEditor previous={previous} current={current} />;
    render(strict ? <StrictMode>{content}</StrictMode> : content);
    await screen.findByText('Ready previous-main');
    await user.click(
      screen.getByRole('button', { name: 'Open replacement workspace' }),
    );
    await screen.findByText('Ready current-main');
    await user.click(
      screen.getByRole('button', { name: 'Close previous editor' }),
    );
    const editor = screen.getByRole('region', { name: 'Current editor' });
    await user.click(within(editor).getByRole('button', { name: 'Shapes' }));
    const canvas = editor.querySelector('canvas');
    if (!canvas) throw new Error('The real canvas did not mount');
    await user.pointer([
      {
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 200, clientY: 150 },
      },
    ]);
    await waitFor(() =>
      expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    expect(previous.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
    expect(
      document.documentElement.classList.contains('native-canvas-active'),
    ).toBe(true);
  },
);

it.each([false, true])(
  'keeps an image paste and its queued component command in their originating view (same document: %s)',
  async (sameDocument) => {
    const previous = await WorkspaceTesting.open({
      workspaceId: 'queued-main',
    });
    const current = sameDocument
      ? previous
      : await WorkspaceTesting.open({ workspaceId: 'replacement-main' });
    documents.push(previous);
    if (current !== previous) documents.push(current);
    const user = userEvent.setup();
    render(<ReplacingEditor previous={previous} current={current} />);
    await screen.findByText('Ready queued-main');
    const { clipboard, inFlight, release, bytes } =
      await deferredImageClipboard(user);
    const editor = screen.getByRole('region', { name: 'Previous editor' });
    await user.click(within(editor).getByRole('button', { name: 'Shapes' }));
    const canvas = editor.querySelector('canvas');
    if (!canvas) throw new Error('The real canvas did not mount');
    await user.pointer([
      {
        keys: '[MouseLeft]',
        target: canvas,
        coords: { clientX: 200, clientY: 150 },
      },
    ]);
    await waitFor(() =>
      expect(previous.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await user.paste(clipboard);
    await inFlight;
    try {
      await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
      await user.click(
        screen.getByRole('button', { name: 'Open replacement workspace' }),
      );
      await within(
        screen.getByRole('region', { name: 'Current editor' }),
      ).findByText(`Ready ${current.id}`);
    } finally {
      release();
    }
    await waitFor(() => {
      const authored = [
        ...previous.getPages()[0]!.sceneGraph.getAllNodes().values(),
      ];
      expect(
        authored.some((node) => node.components.componentSet !== undefined),
      ).toBe(true);
      expect(
        authored.some((node) =>
          node.components.fills?.fills.some(
            (fill) => fill.paint.type === 'image',
          ),
        ),
      ).toBe(true);
    });
    const paint = [...previous.getPages()[0]!.sceneGraph.getAllNodes().values()]
      .flatMap((node) => node.components.fills?.fills ?? [])
      .find((fill) => fill.paint.type === 'image')?.paint;
    if (paint?.type !== 'image')
      throw new Error('Original image paint missing');
    expect(previous.getImage(paint.imageHash)).toEqual(new Uint8Array(bytes));
    if (!sameDocument) expect(current.getImage(paint.imageHash)).toBeNull();
    await awaitWorkspaceActionsIdle(previous);
    const replacementRoots = sameDocument ? 1 : 0;
    expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(
      replacementRoots,
    );
    const currentEditor = screen.getByRole('region', {
      name: 'Current editor',
    });
    if (sameDocument)
      expect(
        within(currentEditor).getByRole('button', {
          name: 'Rename selected layer',
        }).textContent,
      ).toBe('Rectangle');
    else
      expect(
        within(currentEditor).queryByRole('button', {
          name: 'Rename selected layer',
        }),
      ).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'Close previous editor' }),
    );
    const replacement = screen.getByRole('region', { name: 'Current editor' });
    await user.click(
      within(replacement).getByRole('button', { name: 'Shapes' }),
    );
    const replacementCanvas = replacement.querySelector('canvas');
    if (!replacementCanvas) throw new Error('Replacement canvas did not mount');
    await user.pointer([
      {
        keys: '[MouseLeft]',
        target: replacementCanvas,
        coords: { clientX: 300, clientY: 250 },
      },
    ]);
    await waitFor(() =>
      expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(
        replacementRoots + 1,
      ),
    );
    expect(
      within(replacement).getByRole('button', { name: 'Rename selected layer' })
        .textContent,
    ).toBe('Rectangle');
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() =>
      expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(
        replacementRoots,
      ),
    );
    expect(
      previous.getPages()[0]!.sceneGraph.getAllNodes().size,
    ).toBeGreaterThan(1);
  },
);

it('keeps pending image and keyboard edits on their original page after public page navigation', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'pending-page' });
  documents.push(doc);
  const original = doc.getPages()[0]!;
  const secondId = doc.addPage('Second page');
  const second = doc.getPage(secondId)!;
  const user = userEvent.setup();
  render(
    <>
      <input aria-label='Clipboard source' defaultValue='image' />
      <DocumentEditor doc={doc} />
    </>,
  );
  await screen.findByText('Ready pending-page');
  const { clipboard, inFlight, release } = await deferredImageClipboard(user);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  const canvas = document.querySelector('canvas');
  if (!canvas) throw new Error('Real canvas did not mount');
  await user.pointer([
    {
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 200, clientY: 150 },
    },
  ]);
  await waitFor(() => expect(original.sceneGraph.getRootIds()).toHaveLength(1));
  await user.paste(clipboard);
  await inFlight;
  try {
    await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
    await user.click(
      within(screen.getByRole('tablist', { name: 'Pages' })).getByRole('tab', {
        name: 'Second page',
      }),
    );
    expect(
      screen
        .getByRole('tab', { name: 'Second page' })
        .getAttribute('aria-selected'),
    ).toBe('true');
  } finally {
    release();
  }
  await waitFor(() => {
    const authored = [...original.sceneGraph.getAllNodes().values()];
    expect(
      authored.some((node) => node.components.componentSet !== undefined),
    ).toBe(true);
    expect(
      authored.some((node) =>
        node.components.fills?.fills.some(
          (fill) => fill.paint.type === 'image',
        ),
      ),
    ).toBe(true);
  });
  expect(second.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer([
    {
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 300, clientY: 250 },
    },
  ]);
  await waitFor(() => expect(second.sceneGraph.getRootIds()).toHaveLength(1));
  expect(
    screen.getByRole('button', { name: 'Rename selected layer' }).textContent,
  ).toBe('Rectangle');
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(second.sceneGraph.getRootIds()).toHaveLength(0));
  expect(original.sceneGraph.getAllNodes().size).toBeGreaterThan(1);
});

it('rejects old native readiness after replacement bootstrap and before replacement canvas registration', async () => {
  const previous = await WorkspaceTesting.open({
    workspaceId: 'preparing-native',
  });
  const current = await WorkspaceTesting.open({
    workspaceId: 'deferred-native',
  });
  documents.push(previous, current);
  let release = () => {};
  let entered = () => {};
  const requested = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const preparation = new Promise<void>((resolve) => {
    release = resolve;
  });
  // A real host's public readiness receipt, not a feature-internal callback.
  prepareNativeHost = () => {
    entered();
    return preparation;
  };
  const user = userEvent.setup();
  render(
    <ReplacingEditor previous={previous} current={current} deferCurrent />,
  );
  await screen.findByText('Ready preparing-native');
  await requested;
  prepareNativeHost = () => Promise.resolve();
  await user.click(
    screen.getByRole('button', { name: 'Open replacement workspace' }),
  );
  await screen.findByText('Ready deferred-native');
  expect(screen.getByText('Preparing replacement canvas')).toBeTruthy();
  release();
  // The engine installed its .then before this await: its completion has run.
  await preparation;
  expect(
    document.documentElement.classList.contains('native-canvas-active'),
  ).toBe(false);
  await user.click(
    screen.getByRole('button', { name: 'Show replacement canvas' }),
  );
  const replacement = screen.getByRole('region', { name: 'Current editor' });
  await user.click(within(replacement).getByRole('button', { name: 'Shapes' }));
  const canvas = replacement.querySelector('canvas');
  if (!canvas) throw new Error('Replacement canvas did not mount');
  await user.pointer([
    {
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 200, clientY: 150 },
    },
  ]);
  await waitFor(() =>
    expect(current.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  expect(previous.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(
    screen.getByRole('button', { name: 'Close previous editor' }),
  );
  expect(
    document.documentElement.classList.contains('native-canvas-active'),
  ).toBe(true);
});

it('opens another Page beside main, creates independently with one toolbar, and closes only the view', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-pages' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-pages');
  const originalMainCanvas = document.querySelector('canvas');
  if (!originalMainCanvas) throw new Error('Main canvas must mount');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector(
    '[data-canvas-view="main-canvas"] canvas',
  );
  expect(mainCanvas).toBe(originalMainCanvas);
  const canvases = [...document.querySelectorAll('canvas')];
  if (!mainCanvas || canvases.length !== 2)
    throw new Error('Both canvases must mount');
  const otherCanvas = canvases.find((canvas) => canvas !== mainCanvas)!;
  expect(screen.getAllByRole('button', { name: 'Shapes' })).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: otherCanvas,
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 300, clientY: 230 },
  });
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(1));
  expect(side.sceneGraph.getRootIds()).toHaveLength(1);
  await user.pointer({
    keys: '[MouseLeft]',
    target: otherCanvas,
    coords: { clientX: 600, clientY: 500 },
  });
  await user.keyboard(
    isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
  );
  await user.keyboard('{Delete}');
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(0));
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(1),
  );
  expect(document.querySelector('canvas')).toBe(originalMainCanvas);
  expect(doc.getPage(side.id)?.sceneGraph.getRootIds()).toHaveLength(1);
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: originalMainCanvas,
    coords: { clientX: 350, clientY: 280 },
  });
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(2));
  expect(
    document.documentElement.classList.contains('native-canvas-active'),
  ).toBe(true);
});

it('edits side text through its own overlay and exits it when the other canvas receives input', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-text' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  await doc.addPage('Other');
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-text');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector(
    '[data-canvas-view="main-canvas"] canvas',
  )!;
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await user.click(screen.getByRole('button', { name: 'Text' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 160, clientY: 180 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const editor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  expect(
    editor.closest('[data-canvas-view]')?.getAttribute('data-canvas-view'),
  ).not.toBe('main-canvas');
  await waitFor(() => expect(document.activeElement).toBe(editor));
  await user.paste('Reference only');
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(
      [...side.sceneGraph.getAllNodes().values()].some((node) =>
        node.components.text?.doc.toString().includes('Reference only'),
      ),
    ).toBe(true),
  );
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(
    within(screen.getByRole('tablist', { name: 'Pages' })).getByRole('tab', {
      name: 'Other',
    }),
  );
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const remainingEditor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  await user.click(remainingEditor);
  await user.paste(' still side');
  await awaitWorkspaceActionsIdle(doc);
  expect(
    [...side.sceneGraph.getAllNodes().values()].some((node) =>
      node.components.text?.doc.toString().includes('still side'),
    ),
  ).toBe(true);
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 260, clientY: 240 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      0,
    ),
  );
  expect(
    [...side.sceneGraph.getAllNodes().values()].some((node) =>
      node.components.text?.doc.toString().includes('Reference only'),
    ),
  ).toBe(true);
});

it('restores one focused Side text editor when shared history reopens editing on a Page also shown in Main', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-shared-text' });
  documents.push(doc);
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-shared-text');
  const mainCanvas = document.querySelector('canvas')!;
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await user.click(screen.getByRole('button', { name: 'Text' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 160, clientY: 180 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const editor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  await waitFor(() => expect(document.activeElement).toBe(editor));
  await user.paste('Side before navigation');
  await awaitWorkspaceActionsIdle(doc);
  const editingNodeId = doc.getLocalEditingNodeId();
  expect(editingNodeId).not.toBeNull();
  await user.click(
    within(screen.getByRole('tablist', { name: 'Pages' })).getByRole('tab', {
      name: 'Reference',
    }),
  );
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  await user.click(
    document.querySelector<HTMLElement>('[contenteditable="true"]')!,
  );
  await user.paste(' continued Side');
  await awaitWorkspaceActionsIdle(doc);
  expect(
    side.sceneGraph
      .getNodeLive(editingNodeId!)
      ?.components.text?.doc.toString(),
  ).toContain('continued Side');
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      doc.getLocalEditingNodeId() ? 1 : 0,
    ),
  );
  await user.keyboard(
    isApplePlatform
      ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
      : '{Control>}{Shift>}z{/Shift}{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  expect(doc.getLocalEditingNodeId()).toBe(editingNodeId);
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const restoredEditor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  expect(
    restoredEditor
      .closest('[data-canvas-view]')
      ?.getAttribute('data-canvas-view'),
  ).not.toBe('main-canvas');
  await user.click(restoredEditor);
  await user.paste('Owned after redo');
  await awaitWorkspaceActionsIdle(doc);
  expect(
    side.sceneGraph
      .getNodeLive(editingNodeId!)
      ?.components.text?.doc.toString(),
  ).toContain('Owned after redo');
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 260, clientY: 240 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      0,
    ),
  );
  await awaitWorkspaceActionsIdle(doc);
  expect(
    side.sceneGraph
      .getNodeLive(editingNodeId!)
      ?.components.text?.doc.toString(),
  ).toContain('Owned after redo');
});

it('preserves a side image paste target through other-canvas focus and retains canonical bytes after close', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-image' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(
    <>
      <input aria-label='Clipboard source' defaultValue='image' />
      <DocumentEditor doc={doc} />
    </>,
  );
  await screen.findByText('Ready split-image');
  const { clipboard, inFlight, release, bytes } =
    await deferredImageClipboard(user);
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector(
    '[data-canvas-view="main-canvas"] canvas',
  )!;
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 400, clientY: 300 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  await user.paste(clipboard);
  await inFlight;
  try {
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 400, clientY: 300 },
    });
  } finally {
    release();
  }
  await waitFor(() =>
    expect(
      [...side.sceneGraph.getAllNodes().values()].some((node) =>
        node.components.fills?.fills.some(
          (fill) => fill.paint.type === 'image',
        ),
      ),
    ).toBe(true),
  );
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  const image = [...side.sceneGraph.getAllNodes().values()]
    .flatMap((node) => node.components.fills?.fills ?? [])
    .map((fill) => fill.paint)
    .find((paint) => paint.type === 'image');
  if (!image || image.type !== 'image')
    throw new Error('Side image paint must exist');
  expect(doc.getImage(image.imageHash)).toEqual(new Uint8Array(bytes));
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  expect(doc.getPage(side.id)?.sceneGraph.getRootIds()).toHaveLength(1);
  expect(doc.getImage(image.imageHash)).toEqual(new Uint8Array(bytes));
});

it('places a resource chosen once in the shared toolbar on the clicked side Page', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-picker' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#ff0000"/></svg>';
  const file = new File([svg], 'reference.svg', { type: 'image/svg+xml' });
  Object.defineProperty(file, 'text', { value: async () => svg });
  vi.spyOn(platform.getClientHost().files, 'pickFiles').mockResolvedValueOnce({
    status: 'selected',
    files: [{ name: file.name, toFile: async () => file }],
  });
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-picker');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  await user.click(screen.getByRole('button', { name: 'Shapes menu' }));
  await user.click(await screen.findByRole('menuitemradio', { name: 'Image' }));
  await screen.findByText('Click where you want to place · Escape to cancel');
  const sideRoot = document.querySelector<HTMLElement>(
    '[data-canvas-view]:not([data-canvas-view="main-canvas"])',
  )!;
  await user.pointer({
    keys: '[MouseLeft]',
    target: within(sideRoot).getByRole('button', {
      name: 'Place image on canvas',
    }),
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  expect(doc.getPage(side.id)?.sceneGraph.getRootIds()).toHaveLength(1);
});

it('routes keyboard zoom to the clicked canvas camera while keeping Main unchanged', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'split-keyboard-zoom',
  });
  documents.push(doc);
  await doc.addPage('Reference');
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-keyboard-zoom');
  const mainCanvas = document.querySelector('canvas')!;
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await waitFor(() => expect(nativeViewportCalls).toHaveLength(2));
  const mainCalls = nativeViewportCalls[0]!;
  const sideCalls = nativeViewportCalls[1]!;
  await waitFor(() =>
    expect(mainCalls.length > 0 && sideCalls.length > 0).toBe(true),
  );
  const mainScale = mainCalls.at(-1)![2];
  const sideScale = sideCalls.at(-1)![2];
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas,
    coords: { clientX: 200, clientY: 250 },
  });
  await user.keyboard('+');
  await waitFor(() => expect(sideCalls.at(-1)![2]).toBeGreaterThan(sideScale));
  expect(mainCalls.at(-1)![2]).toBe(mainScale);
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(sideCalls.at(-1)![2]).toBe(1));
  expect(mainCalls.at(-1)![2]).toBe(mainScale);
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 200, clientY: 250 },
  });
  await user.keyboard('-');
  await waitFor(() => expect(mainCalls.at(-1)![2]).toBeLessThan(mainScale));
  expect(sideCalls.at(-1)![2]).toBe(1);
});

it('accepts public file drops into either unfocused canvas and focuses their receiving view', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'split-unfocused-drop',
  });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready split-unfocused-drop');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector<HTMLCanvasElement>(
    '[data-canvas-view="main-canvas"] canvas',
  )!;
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="24"><rect width="32" height="24" fill="#f00"/></svg>';
  const drop = (canvas: HTMLCanvasElement, clientX = 200, clientY = 180) => {
    const file = new File([svg], 'external.svg', { type: 'image/svg+xml' });
    // jsdom lacks File.text/DragEvent. Keep the public file bytes and mouse
    // coordinates at the DOM I/O boundary; the actual importer/handler is real.
    if (typeof file.text !== 'function')
      Object.defineProperty(file, 'text', { value: async () => svg });
    const event = new MouseEvent('drop', {
      bubbles: true,
      cancelable: true,
      clientX,
      clientY,
    });
    Object.defineProperty(event, 'dataTransfer', {
      value: { types: ['Files'], files: [file] },
    });
    fireEvent(canvas, event);
  };
  // Warm the same public SVG intake while Main initially owns focus.
  drop(mainCanvas);
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(1));
  expect(side.sceneGraph.getRootIds()).toHaveLength(0);
  // No pointerdown precedes either receiving canvas's external drop.
  drop(sideCanvas);
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(1));
  expect(main.sceneGraph.getRootIds()).toHaveLength(1);
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1));
  expect(nativeViewportCalls[0]!.at(-1)![2]).toBe(1.25);
  // Drop on empty Main space, outside the earlier imported SVG container.
  drop(mainCanvas, 600, 500);
  await waitFor(() => expect(main.sceneGraph.getRootIds()).toHaveLength(2));
  expect(side.sceneGraph.getRootIds()).toHaveLength(1);
  await user.keyboard(
    isApplePlatform ? '{Meta>}0{/Meta}' : '{Control>}0{/Control}',
  );
  await waitFor(() => expect(nativeViewportCalls[0]!.at(-1)![2]).toBe(1));
  expect(nativeViewportCalls[1]!.at(-1)![2]).toBe(1);
});

it('updates both same-Page renderer mirrors for edits from either canvas and shared Undo/Redo', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'same-page-mirrors' });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready same-page-mirrors');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: page.name },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  const expectMirrors = async (count: number) => {
    await waitFor(() =>
      expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
        count,
        count,
      ]),
    );
  };
  await expectMirrors(0);
  for (const [index, canvas] of canvases.entries()) {
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 200 + index * 300, clientY: 180 + index * 200 },
    });
    await waitFor(() =>
      expect(page.sceneGraph.getRootIds()).toHaveLength(index + 1),
    );
    await expectMirrors(index + 1);
  }
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  await expectMirrors(1);
  await user.keyboard(
    isApplePlatform
      ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
      : '{Control>}{Shift>}z{/Shift}{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  await expectMirrors(2);
  await waitFor(() =>
    expect(nativeWork.map((work) => work.selection)).toEqual([1, 1]),
  );
  const width = screen.getByLabelText('Width');
  await user.clear(width);
  await user.type(width, '175{Enter}');
  const hasWidth = (scene: DecodedPoolV2) =>
    scene.sortedIds().some((id) => scene.get(id)?.w === 175);
  await waitFor(() => expect(nativeScenes.map(hasWidth)).toEqual([true, true]));
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[0]!,
    coords: { clientX: 700, clientY: 550 },
  });
  await waitFor(() =>
    expect(nativeWork.map((work) => work.selection)).toEqual([0, 1]),
  );
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() =>
    expect(nativeScenes.map(hasWidth)).toEqual([false, false]),
  );
  await user.keyboard(
    isApplePlatform
      ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
      : '{Control>}{Shift>}z{/Shift}{/Control}',
  );
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() => expect(nativeScenes.map(hasWidth)).toEqual([true, true]));
  await doc.addPage('Other');
  await user.click(
    within(screen.getByRole('tablist', { name: 'Pages' })).getByRole('tab', {
      name: 'Other',
    }),
  );
  await waitFor(() =>
    expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
      0, 2,
    ]),
  );
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: { clientX: 650, clientY: 470 },
  });
  await waitFor(() =>
    expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
      0, 3,
    ]),
  );
  await user.click(
    within(screen.getByRole('tablist', { name: 'Pages' })).getByRole('tab', {
      name: page.name,
    }),
  );
  await expectMirrors(3);
});

it('delivers text edits from both same-Page overlays to both renderer mirrors', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'same-page-text' });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready same-page-text');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: page.name },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  const texts = (scene: DecodedPoolV2) =>
    scene
      .sortedIds()
      .flatMap(
        (id) =>
          scene
            .get(id)
            ?.text?.paragraphs.flatMap((paragraph) =>
              paragraph.spans.map((span) => span.text),
            ) ?? [],
      )
      .join('');
  for (const [index, canvas] of [canvases[1]!, canvases[0]!].entries()) {
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
        'button',
        { name: 'Text' },
      ),
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 160 + index * 300, clientY: 180 + index * 200 },
    });
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
    );
    const editor = document.querySelector<HTMLElement>(
      '[contenteditable="true"]',
    )!;
    await waitFor(() => expect(document.activeElement).toBe(editor));
    await user.paste(index === 0 ? 'Side text' : 'Main text');
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() => {
      for (const scene of nativeScenes)
        expect(texts(scene)).toContain(index === 0 ? 'Side text' : 'Main text');
    });
    if (index === 1) {
      expect(
        [...page.sceneGraph.getAllNodes().values()].some((node) =>
          node.components.text?.doc.toString().includes('Main text'),
        ),
      ).toBe(true);
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await awaitWorkspaceActionsIdle(doc);
      await waitFor(() =>
        expect(
          [...page.sceneGraph.getAllNodes().values()].some((node) =>
            node.components.text?.doc.toString().includes('Main text'),
          ),
        ).toBe(false),
      );
      await waitFor(() => {
        for (const scene of nativeScenes)
          expect(texts(scene)).not.toContain('Main text');
      });
      await user.keyboard(
        isApplePlatform
          ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
          : '{Control>}{Shift>}z{/Shift}{/Control}',
      );
      await awaitWorkspaceActionsIdle(doc);
      await waitFor(() => {
        for (const scene of nativeScenes)
          expect(texts(scene)).toContain('Main text');
      });
    }
    await user.keyboard('{Escape}');
    await awaitWorkspaceActionsIdle(doc);
  }
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(1),
  );
  await user.click(
    within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
      'button',
      { name: 'Text' },
    ),
  );
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[0]!,
    coords: { clientX: 600, clientY: 450 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  const remainingEditor = document.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  )!;
  await waitFor(() => expect(document.activeElement).toBe(remainingEditor));
  await user.paste('After close');
  await awaitWorkspaceActionsIdle(doc);
  await waitFor(() => expect(texts(nativeScenes[0]!)).toContain('After close'));
  expect(nativeWork[1]!.closed).toBe(true);
});

it('keeps the settled peer asleep through same-Page zoom and pan on either camera', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'same-page-camera' });
  documents.push(doc);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready same-page-camera');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: doc.getPages()[0]!.name },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  for (const [index, canvas] of canvases.entries()) {
    const peer = 1 - index;
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 700, clientY: 550 },
    });
    await waitFor(() =>
      expect(nativeViewportCalls[index]!.length).toBeGreaterThan(0),
    );
    // Frame barriers let pending host-independent rendering settle. No sleeps
    // or manual refresh: the production scheduler drives all work.
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const peerWork = {
      renders: nativeWork[peer]!.renders,
      deltas: nativeWork[peer]!.deltas,
      camera: nativeViewportCalls[peer]!.at(-1),
    };
    const scale = nativeViewportCalls[index]!.at(-1)![2];
    await user.keyboard('++++');
    await waitFor(() =>
      expect(nativeViewportCalls[index]!.at(-1)![2]).toBeGreaterThan(scale),
    );
    const camera = nativeViewportCalls[index]!.at(-1)!;
    await user.pointer([
      {
        keys: '[MouseMiddle>]',
        target: canvas,
        coords: { clientX: 700, clientY: 500 },
      },
      { target: canvas, coords: { clientX: 740, clientY: 530 } },
      { keys: '[/MouseMiddle]', target: canvas },
    ]);
    await waitFor(() =>
      expect(nativeViewportCalls[index]!.at(-1)![0]).not.toBe(camera[0]),
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    expect({
      renders: nativeWork[peer]!.renders,
      deltas: nativeWork[peer]!.deltas,
      camera: nativeViewportCalls[peer]!.at(-1),
    }).toEqual(peerWork);
  }
});

it('delivers shared image resources to both hosts and completes another paste after the peer closes', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'same-page-resources',
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const user = userEvent.setup();
  render(
    <>
      <input aria-label='Clipboard source' defaultValue='image' />
      <DocumentEditor doc={doc} />
    </>,
  );
  await screen.findByText('Ready same-page-resources');
  const first = await deferredImageClipboard(user);
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: page.name },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector('canvas')!;
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 400, clientY: 300 },
  });
  await user.paste(first.clipboard);
  await first.inFlight;
  first.release();
  await waitFor(() => {
    for (const work of nativeWork)
      expect(work.assets).toContainEqual(new Uint8Array(first.bytes));
  });
  await waitFor(() =>
    expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
      1, 1,
    ]),
  );
  const second = await deferredImageClipboard(user, 'sample-profile.jpg');
  let retiredWork: { renders: number; deltas: number; assets: number };
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 700, clientY: 550 },
  });
  await user.paste(second.clipboard);
  await second.inFlight;
  try {
    await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
    await waitFor(() => expect(nativeWork[1]!.closed).toBe(true));
    retiredWork = {
      renders: nativeWork[1]!.renders,
      deltas: nativeWork[1]!.deltas,
      assets: nativeWork[1]!.assets.length,
    };
  } finally {
    second.release();
  }
  await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(2));
  await waitFor(() => expect(nativeScenes[0]!.sortedIds()).toHaveLength(2));
  const imageCount = (scene: DecodedPoolV2) =>
    scene
      .sortedIds()
      .filter((id) =>
        scene.get(id)?.fills.some((fill) => 'assetId' in fill.paint),
      ).length;
  await waitFor(() => expect(nativeScenes.map(imageCount)).toEqual([2, 1]));
  await waitFor(() =>
    expect(nativeWork[0]!.assets).toContainEqual(new Uint8Array(second.bytes)),
  );
  expect(nativeWork[1]!.assets).not.toContainEqual(
    new Uint8Array(second.bytes),
  );
  expect({
    renders: nativeWork[1]!.renders,
    deltas: nativeWork[1]!.deltas,
    assets: nativeWork[1]!.assets.length,
  }).toEqual(retiredWork!);
  const secondImage = page.sceneGraph.getNode(page.sceneGraph.getRootIds()[1]!)
    ?.components.fills?.fills[0]?.paint;
  if (!secondImage || secondImage.type !== 'image')
    throw new Error('Completed image must remain canonical');
  expect(doc.getImage(secondImage.imageHash)).toEqual(
    new Uint8Array(second.bytes),
  );
  expect(nativeWork[0]!.closed).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 650, clientY: 400 },
  });
  await waitFor(() => expect(nativeScenes[0]!.sortedIds()).toHaveLength(3));
});

function renderWorkspacePair(
  main: WorkspaceDoc,
  side: WorkspaceDoc,
  options: {
    openSide?: () => Promise<WorkspaceDoc>;
    createClient?: WorkspaceRealtimeProviderClientFactory;
    children?: ReactNode;
  } = {},
) {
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
  catalog.listWorkspaces = async (query) =>
    query.kind === 'project'
      ? entries.filter((entry) => entry.location.projectId === query.projectId)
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
          ...createLocalProductServices().workspaceCatalog,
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
              return workspaceId === main.id
                ? main
                : options.openSide
                  ? options.openSide()
                  : side;
            }}
            createClient={
              options.createClient ??
              (({ document }) => ({
                start: async () => {
                  connections.push(document.id);
                },
                dispose: async () => {
                  retired.push(document.id);
                },
                retryConnection: async () => undefined,
              }))
            }
          >
            <input aria-label='Clipboard source' defaultValue='image' />
            <DocumentEditor doc={main}>
              <TopBarWorkspace panelCloseVisible={false} />
              {options.children}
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

it('opens another project through the workspace menu and routes creation, Delete and independent Undo to its clicked canvas', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'cross-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'cross-side' });
  documents.push(main, side);
  const pair = renderWorkspacePair(main, side);
  const user = userEvent.setup();
  await screen.findByText('Ready cross-main');
  const mainCanvas = document.querySelector('canvas')!;
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  const mainPage = main.getPages()[0]!;
  const sidePage = side.getPages()[0]!;
  for (const canvas of [mainCanvas, sideCanvas]) {
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 210, clientY: 190 },
    });
  }
  await waitFor(() =>
    expect([
      mainPage.sceneGraph.getRootIds().length,
      sidePage.sceneGraph.getRootIds().length,
    ]).toEqual([1, 1]),
  );
  const sideNode = sidePage.sceneGraph.getRootIds()[0]!;
  await user.keyboard('{Delete}');
  await waitFor(() => expect(sidePage.sceneGraph.getRootIds()).toHaveLength(0));
  expect(mainPage.sceneGraph.getRootIds()).toHaveLength(1);
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() =>
    expect(sidePage.sceneGraph.getRootIds()).toEqual([sideNode]),
  );
  await user.keyboard('{Delete}');
  await waitFor(() => expect(sidePage.sceneGraph.getRootIds()).toHaveLength(0));
  // Undo restored the Side selection, so Delete applies again without a click.
  expect(mainPage.sceneGraph.getRootIds()).toHaveLength(1);
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 650, clientY: 500 },
  });
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() => expect(mainPage.sceneGraph.getRootIds()).toHaveLength(0));
  expect(sidePage.sceneGraph.getRootIds()).toHaveLength(0);
  expect(pair.opened).toEqual([main.id, side.id]);
  expect(pair.connections).toEqual([main.id, side.id]);
  expect(pair.navigation).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  await waitFor(() => expect(pair.retired).toEqual([side.id]));
  expect(nativeWork[0]!.closed).toBe(false);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 600, clientY: 400 },
  });
  await waitFor(() => expect(mainPage.sceneGraph.getRootIds()).toHaveLength(1));
});

it('retains text and cleans up empty text when switching between different workspace canvases', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'text-cross-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'text-cross-side' });
  documents.push(main, side);
  renderWorkspacePair(main, side);
  const user = userEvent.setup();
  await screen.findByText('Ready text-cross-main');
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  const textTool = () =>
    user.click(
      within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
        'button',
        { name: 'Text' },
      ),
    );
  for (const [index, canvas] of canvases.entries()) {
    await textTool();
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 160 + index * 300, clientY: 200 },
    });
    await waitFor(() =>
      expect(
        document.querySelectorAll('[contenteditable="true"]'),
      ).toHaveLength(1),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[contenteditable="true"]'),
      ),
    );
    await user.paste(index === 0 ? 'Main survives' : 'Side survives');
    if (index === 1) {
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await waitFor(() =>
        expect(
          [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
            .map((node) => node.components.text?.doc.toString() ?? '')
            .join(''),
        ).not.toContain('Side survives'),
      );
      expect(
        [...main.getPages()[0]!.sceneGraph.getAllNodes().values()]
          .map((node) => node.components.text?.doc.toString() ?? '')
          .join(''),
      ).toContain('Main survives');
      await user.keyboard(
        isApplePlatform
          ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
          : '{Control>}{Shift>}z{/Shift}{/Control}',
      );
      await waitFor(() =>
        expect(
          [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
            .map((node) => node.components.text?.doc.toString() ?? '')
            .join(''),
        ).toContain('Side survives'),
      );
    }
  }
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[0]!,
    coords: { clientX: 700, clientY: 550 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      0,
    ),
  );
  const text = (doc: WorkspaceDoc) =>
    [...doc.getPages()[0]!.sceneGraph.getAllNodes().values()]
      .map((node) => node.components.text?.doc.toString() ?? '')
      .join('');
  expect(text(main)).toContain('Main survives');
  expect(text(side)).toContain('Side survives');
  await textTool();
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: { clientX: 650, clientY: 400 },
  });
  await waitFor(() =>
    expect(document.querySelectorAll('[contenteditable="true"]')).toHaveLength(
      1,
    ),
  );
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[0]!,
    coords: { clientX: 700, clientY: 550 },
  });
  await waitFor(() =>
    expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  expect(text(side)).toContain('Side survives');
  // Re-enter Side and exercise its PM-consumed history. Main's text stays intact.
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: { clientX: 700, clientY: 550 },
  });
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(side);
  expect(text(main)).toContain('Main survives');
});

it('leaves Main alive during a failed Side acquisition and deduplicates opening Main beside itself', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'failure-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'failure-side' });
  documents.push(main, side);
  let fail!: (error: Error) => void;
  const pending = new Promise<WorkspaceDoc>((_resolve, reject) => {
    fail = reject;
  });
  const pair = renderWorkspacePair(main, side, { openSide: () => pending });
  const user = userEvent.setup();
  await screen.findByText('Ready failure-main');
  const canvas = document.querySelector('canvas')!;
  await openWorkspaceMenu(user);
  await screen.findByText('Opening side workspace…');
  expect(document.querySelector('canvas')).toBe(canvas);
  fail(new Error('Side load denied'));
  await screen.findByRole('alert');
  expect(document.querySelector('canvas')).toBe(canvas);
  expect(nativeWork[0]!.closed).toBe(false);
  expect(pair.navigation).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  await openWorkspaceMenu(user, 'Main document');
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  expect(pair.opened).toEqual([main.id, side.id]);
  expect(pair.connections).toEqual([main.id]);
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  expect(pair.retired).toEqual([]);
  expect(nativeWork[0]!.closed).toBe(false);
});

async function verifyRecoveredSideAndMainHistory(
  user: ReturnType<typeof userEvent.setup>,
  main: WorkspaceDoc,
  side: WorkspaceDoc,
  page: ReturnType<WorkspaceDoc['getPages']>[number],
  shape: ReturnType<typeof createNode>,
  mainCanvas: Element,
) {
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Recovered shape' },
    ),
  );
  await user.clear(screen.getByRole('textbox', { name: 'Width' }));
  await user.type(screen.getByRole('textbox', { name: 'Width' }), '321{Enter}');
  await waitFor(() =>
    expect(page.sceneGraph.getNode(shape.id)?.components.transform.width).toBe(
      321,
    ),
  );
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(side);
  await waitFor(() =>
    expect(page.sceneGraph.getNode(shape.id)?.components.transform.width).toBe(
      215,
    ),
  );
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 700, clientY: 550 },
  });
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await awaitWorkspaceActionsIdle(main);
  await waitFor(() =>
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
  );
  expect(page.sceneGraph.getNode(shape.id)?.components.transform.width).toBe(
    215,
  );
  await user.keyboard(
    isApplePlatform
      ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
      : '{Control>}{Shift>}z{/Shift}{/Control}',
  );
  await awaitWorkspaceActionsIdle(main);
  await waitFor(() =>
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
}

it.each(['close', 'retry'] as const)(
  'retries shared Side acquisition while retained failed siblings remain (%s old sibling)',
  async (oldSibling) => {
    const main = await WorkspaceTesting.open({
      workspaceId: `retry-main-${oldSibling}`,
    });
    const side = await WorkspaceTesting.open({
      workspaceId: `retry-side-${oldSibling}`,
    });
    documents.push(main, side);
    const page = side.getPages()[0]!;
    const shape = createNode('rect', {
      transform: { width: 215, height: 100 },
    });
    shape.name = 'Recovered shape';
    page.sceneGraph.addNode(shape);
    let rejectOpen!: (error: Error) => void;
    const pending = new Promise<WorkspaceDoc>((_, reject) => {
      rejectOpen = reject;
    });
    let recovered = false;
    const destroy = vi.spyOn(side, 'destroy');
    const pair = renderWorkspacePair(main, side, {
      openSide: () => (recovered ? Promise.resolve(side) : pending),
    });
    const user = userEvent.setup();
    await screen.findByText(`Ready ${main.id}`);
    const mainCanvas = document.querySelector('canvas')!;
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 650, clientY: 400 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await openWorkspaceMenu(user);
    await screen.findByText('Opening side workspace…');
    await openWorkspaceMenu(user);
    const strip = () =>
      within(screen.getByRole('tablist', { name: 'Side canvases' }));
    const tabs = strip().getAllByRole('tab', { name: 'Side document' });
    expect(tabs).toHaveLength(2);
    expect(pair.opened).toEqual([main.id, side.id]);
    act(() => rejectOpen(new Error('Temporary document open failure')));
    await screen.findByText('Temporary document open failure');
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    recovered = true;
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(strip().getAllByRole('tab', { name: 'Side document' })).toEqual(
      tabs,
    );
    expect(pair.opened).toEqual([main.id, side.id, side.id]);
    expect(pair.connections).toEqual([main.id, side.id]);
    if (oldSibling === 'close') {
      await user.click(
        strip().getAllByRole('button', {
          name: 'Close Side document view',
        })[0]!,
      );
    } else {
      await user.click(tabs[0]!);
      await screen.findByText('Temporary document open failure');
      await user.click(
        screen.getByRole('button', { name: 'Retry connection' }),
      );
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
      expect(pair.opened).toEqual([main.id, side.id, side.id]);
      await user.click(
        strip().getAllByRole('button', {
          name: 'Close Side document view',
        })[1]!,
      );
    }
    expect(strip().getAllByRole('tab')).toHaveLength(1);
    expect(pair.retired).toEqual([]);
    expect(destroy).not.toHaveBeenCalled();
    expect(nativeWork[0]!.closed).toBe(false);
    await verifyRecoveredSideAndMainHistory(
      user,
      main,
      side,
      page,
      shape,
      mainCanvas,
    );
    await user.click(
      strip().getByRole('button', { name: 'Close Side document view' }),
    );
    await waitFor(() => expect(pair.retired).toEqual([side.id]));
    expect(destroy).toHaveBeenCalledOnce();
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    expect(nativeWork[0]!.closed).toBe(false);
  },
);

it.each(['close', 'retry'] as const)(
  'retries shared Side authority while retained failed siblings remain (%s old sibling)',
  async (oldSibling) => {
    const main = await WorkspaceTesting.open({
      workspaceId: `authority-main-${oldSibling}`,
    });
    const side = await WorkspaceTesting.open({
      workspaceId: `authority-side-${oldSibling}`,
      onFreshDocument: async () => 'await-authority',
    });
    documents.push(main, side);
    const authoritative = await WorkspaceTesting.open({
      workspaceId: `authority-source-${oldSibling}`,
    });
    documents.push(authoritative);
    const shape = createNode('rect', {
      transform: { width: 215, height: 100 },
    });
    shape.name = 'Recovered shape';
    authoritative.getPages()[0]!.sceneGraph.addNode(shape);
    let rejectAuthority!: () => void;
    let roomRecovered = false;
    const retries: string[] = [];
    const starts: string[] = [];
    const retired: string[] = [];
    const destroy = vi.spyOn(side, 'destroy');
    const pair = renderWorkspacePair(main, side, {
      createClient: ({ document, head }) => ({
        start: async () => {
          starts.push(document.id);
          if (document === side) {
            await new Promise<void>((resolve) => {
              rejectAuthority = () => {
                head.setConnectivity('failed', 'document-integrity');
                resolve();
              };
            });
          }
        },
        retryConnection: async () => {
          retries.push(document.id);
          head.setConnectivity('connecting');
          await Promise.resolve();
          if (!roomRecovered) {
            head.setConnectivity('failed', 'document-integrity');
            return;
          }
          Y.applyUpdate(
            document.ydoc,
            authoritative.captureSnapshot().update,
            'remote-authority',
          );
          head.publishApplied({
            generation: 1,
            serverSequence: 1,
            stateHash: `sha256:${'a'.repeat(64)}`,
            lastDesignAgentReceipt: null,
          });
        },
        dispose: async () => {
          retired.push(document.id);
        },
      }),
    });
    const user = userEvent.setup();
    await screen.findByText(`Ready ${main.id}`);
    const mainCanvas = document.querySelector('canvas')!;
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas,
      coords: { clientX: 650, clientY: 400 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
    await openWorkspaceMenu(user);
    await screen.findByText('Opening side workspace…');
    await openWorkspaceMenu(user);
    const strip = () =>
      within(screen.getByRole('tablist', { name: 'Side canvases' }));
    const tabs = strip().getAllByRole('tab', { name: 'Side document' });
    expect(tabs).toHaveLength(2);
    expect(pair.opened).toEqual([main.id, side.id]);
    act(() => rejectAuthority());
    await screen.findByText('Could not load this workspace from the server.');
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    await screen.findByText('Could not load this workspace from the server.');
    expect(retries).toEqual([side.id]);
    expect(pair.opened).toEqual([main.id, side.id]);
    roomRecovered = true;
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(strip().getAllByRole('tab', { name: 'Side document' })).toEqual(
      tabs,
    );
    expect(pair.opened).toEqual([main.id, side.id]);
    expect(starts).toEqual([main.id, side.id]);
    expect(retries).toEqual([side.id, side.id]);
    const page = side.getPages()[0]!;
    if (oldSibling === 'close') {
      await user.click(
        strip().getAllByRole('button', {
          name: 'Close Side document view',
        })[0]!,
      );
    } else {
      await user.click(tabs[0]!);
      await screen.findByText('Could not load this workspace from the server.');
      await user.click(
        screen.getByRole('button', { name: 'Retry connection' }),
      );
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(2),
      );
      expect(pair.opened).toEqual([main.id, side.id]);
      expect(retries).toEqual([side.id, side.id]);
      await user.click(
        strip().getAllByRole('button', {
          name: 'Close Side document view',
        })[1]!,
      );
    }
    expect(strip().getAllByRole('tab')).toHaveLength(1);
    expect(retired).toEqual([]);
    expect(destroy).not.toHaveBeenCalled();
    expect(nativeWork[0]!.closed).toBe(false);
    await verifyRecoveredSideAndMainHistory(
      user,
      main,
      side,
      page,
      shape,
      mainCanvas,
    );
    await user.click(
      strip().getByRole('button', { name: 'Close Side document view' }),
    );
    await waitFor(() => expect(retired).toEqual([side.id]));
    expect(destroy).toHaveBeenCalledOnce();
    expect(document.querySelector('canvas')).toBe(mainCanvas);
    expect(nativeWork[0]!.closed).toBe(false);
  },
);

it('keeps a delayed Side image paste and queued command in their document after Main receives focus', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'async-cross-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'async-cross-side' });
  documents.push(main, side);
  renderWorkspacePair(main, side);
  const user = userEvent.setup();
  await screen.findByText('Ready async-cross-main');
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
  const image = await deferredImageClipboard(user);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas!,
    coords: { clientX: 200, clientY: 180 },
  });
  await user.paste(image.clipboard);
  await image.inFlight;
  try {
    await user.keyboard('{Control>}{Alt>}k{/Alt}{/Control}');
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas!,
      coords: { clientX: 650, clientY: 500 },
    });
  } finally {
    image.release();
  }
  await waitFor(() =>
    expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  await awaitWorkspaceActionsIdle(side);
  expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  const authored = [...side.getPages()[0]!.sceneGraph.getAllNodes().values()];
  expect(
    authored.some((node) => node.components.componentSet !== undefined),
  ).toBe(true);
  const paint = authored
    .flatMap((node) => node.components.fills?.fills ?? [])
    .find((fill) => fill.paint.type === 'image')?.paint;
  if (!paint || paint.type !== 'image')
    throw new Error('The completed paste must retain its image');
  expect(side.getImage(paint.imageHash)).toEqual(new Uint8Array(image.bytes));
  expect(main.getImage(paint.imageHash)).toBeNull();
  await waitFor(() =>
    expect(nativeWork[1]!.assets).toContainEqual(new Uint8Array(image.bytes)),
  );
  expect(nativeWork[0]!.assets).not.toContainEqual(new Uint8Array(image.bytes));
});

it('uses the existing Side authorization failure policy without routing or tearing down Main', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'permission-main' });
  const side = await WorkspaceTesting.open({
    workspaceId: 'permission-side',
    onFreshDocument: async () => 'await-authority',
  });
  documents.push(main, side);
  const pair = renderWorkspacePair(main, side, {
    createClient: ({ document, head, roomId }) => ({
      start: async () => {
        expect(roomId).toBeUndefined();
        if (document === side) head.setConnectivity('revoked');
      },
      dispose: async () => undefined,
      retryConnection: async () => undefined,
    }),
  });
  const user = userEvent.setup();
  await screen.findByText('Ready permission-main');
  const mainCanvas = document.querySelector('canvas')!;
  await openWorkspaceMenu(user);
  await screen.findByText("You don't have access to this workspace.");
  expect(document.querySelectorAll('canvas')).toHaveLength(1);
  expect(document.querySelector('canvas')).toBe(mainCanvas);
  expect(pair.navigation).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas,
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() =>
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
});

it('drains a Side document that resolves after close without mounting a canvas or starting its connection', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'late-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'late-side' });
  documents.push(main, side);
  let resolveSide!: (document: WorkspaceDoc) => void;
  const pending = new Promise<WorkspaceDoc>((resolve) => {
    resolveSide = resolve;
  });
  const pair = renderWorkspacePair(main, side, { openSide: () => pending });
  const user = userEvent.setup();
  await screen.findByText('Ready late-main');
  await openWorkspaceMenu(user);
  await screen.findByText('Opening side workspace…');
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  resolveSide(side);
  await waitFor(() => expect(pair.retired).toEqual([side.id]));
  expect(pair.connections).toEqual([main.id]);
  expect(document.querySelectorAll('canvas')).toHaveLength(1);
  expect(nativeWork).toHaveLength(1);
  expect(nativeWork[0]!.closed).toBe(false);
});

it('keeps Undo on Side while its cancelled image intake settles after focus moves to Main', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'settlement-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'settlement-side' });
  documents.push(main, side);
  renderWorkspacePair(main, side);
  const user = userEvent.setup();
  await screen.findByText('Ready settlement-main');
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: mainCanvas!,
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() =>
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  const image = await deferredImageClipboard(user);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas!,
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() =>
    expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  await user.paste(image.clipboard);
  await image.inFlight;
  try {
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas!,
      coords: { clientX: 650, clientY: 500 },
    });
  } finally {
    image.release();
  }
  await awaitWorkspaceActionsIdle(side);
  await waitFor(() => expect(side.undo.canRedo()).toBe(true));
  await waitFor(() =>
    expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
  );
  expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas!,
    coords: { clientX: 700, clientY: 550 },
  });
  await user.keyboard(
    isApplePlatform
      ? '{Meta>}{Shift>}z{/Shift}{/Meta}'
      : '{Control>}{Shift>}z{/Shift}{/Control}',
  );
  await waitFor(() =>
    expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
  );
  await user.keyboard('{Delete}');
  await waitFor(() =>
    expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
  );
  expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
});

it('renders colliding token paths through each workspace own canonical token context', async () => {
  const main = await WorkspaceTesting.open({
    workspaceId: 'tokens-cross-main',
  });
  const side = await WorkspaceTesting.open({
    workspaceId: 'tokens-cross-side',
  });
  documents.push(main, side);
  const id = parseTokenId('width-token');
  for (const [index, doc] of [main, side].entries()) {
    doc.tokenStore.addSet({ id: 'tokens', name: 'Tokens', tokens: {} });
    doc.tokenStore.setTokenSetStatus('tokens', 'enabled');
    doc.tokenStore.setToken('tokens', id, {
      id,
      setId: 'tokens',
      path: 'size',
      name: 'size',
      type: 'number',
      value: { type: 'number', source: String(index === 0 ? 140 : 280) },
    });
    const node = createNode('rect', {
      transform: {
        x: 100,
        y: 100,
        width: index === 0 ? 140 : 280,
        height: 20,
        rotation: 0,
      },
    });
    node.id = 'same-node-id';
    node.components.valueSources = {
      sources: { 'transform:width': { source: '{size}' } },
    };
    doc.getPages()[0]!.sceneGraph.addNode(node);
  }
  renderWorkspacePair(main, side);
  const user = userEvent.setup();
  await screen.findByText('Ready tokens-cross-main');
  await openWorkspaceMenu(user);
  await waitFor(() => expect(nativeScenes).toHaveLength(2));
  await waitFor(() =>
    expect(
      nativeScenes.map((scene) =>
        scene.sortedIds().map((id) => scene.get(id)?.w),
      ),
    ).toEqual([[140], [280]]),
  );
  await runWorkspaceAction(side, 'Canonical token update', (mutation) => {
    mutation.tokens().setToken('tokens', id, {
      id,
      setId: 'tokens',
      path: 'size',
      name: 'size',
      type: 'number',
      value: { type: 'number', source: '320' },
    });
    propagateValueSources(side, mutation, new Set(['size']));
  });
  await waitFor(() =>
    expect(
      nativeScenes.map((scene) =>
        scene.sortedIds().map((id) => scene.get(id)?.w),
      ),
    ).toEqual([[140], [320]]),
  );
});

it('persists the Side workspace independently while keeping Main canonical data and Undo alive', async () => {
  const main = await WorkspaceDoc.open({
    workspaceId: 'persistent-cross-main',
  });
  const side = await WorkspaceDoc.open({
    workspaceId: 'persistent-cross-side',
  });
  const sideReleased = new Promise<void>((resolve) =>
    side.ydoc.once('destroy', () => resolve()),
  );
  const pair = renderWorkspacePair(main, side);
  const user = userEvent.setup();
  await screen.findByText('Ready persistent-cross-main');
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
  for (const canvas of [mainCanvas!, sideCanvas!]) {
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: canvas,
      coords: { clientX: 210, clientY: 180 },
    });
  }
  await waitFor(() =>
    expect([
      main.getPages()[0]!.sceneGraph.getRootIds().length,
      side.getPages()[0]!.sceneGraph.getRootIds().length,
    ]).toEqual([1, 1]),
  );
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  await sideReleased;
  expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
  const reopened = await WorkspaceDoc.open({ workspaceId: side.id });
  try {
    expect(reopened).not.toBe(side);
    expect(reopened.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
    expect(pair.connections).toEqual([main.id, side.id]);
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
    );
    expect(reopened.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1);
  } finally {
    await reopened.destroy();
    pair.unmount();
  }
});

it.each([false, true])(
  'restores the invoking PM view after queued Undo settles across focus (same document: %s)',
  async (sameDocument) => {
    const main = await WorkspaceTesting.open({
      workspaceId: `pm-queue-main-${sameDocument}`,
    });
    const side = sameDocument
      ? main
      : await WorkspaceTesting.open({ workspaceId: 'pm-queue-side' });
    documents.push(main);
    if (side !== main) documents.push(side);
    renderWorkspacePair(main, side);
    const user = userEvent.setup();
    await screen.findByText(`Ready ${main.id}`);
    await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
        'button',
        { name: 'Text' },
      ),
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: sideCanvas!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector('[contenteditable="true"]'),
      ),
    );
    await user.paste('Keep ');
    side.undo.stopCapturing();
    await user.paste('Undo');
    const text = () =>
      [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
        .map((node) => node.components.text?.doc.toString() ?? '')
        .join('');
    await waitFor(() => expect(text()).toContain('Keep Undo'));
    // Exercise the public canonical action queue while its application-owned
    // operation awaits external I/O. No history/selection/editor module is mocked.
    let releaseIO!: () => void;
    let enteredIO!: () => void;
    const externalIO = new Promise<void>((resolve) => {
      releaseIO = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      enteredIO = resolve;
    });
    const pending = runWorkspaceAction(
      side,
      'Wait for external I/O',
      async () => {
        enteredIO();
        await externalIO;
      },
    );
    await entered;
    try {
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await user.pointer({
        keys: '[MouseLeft]',
        target: sideCanvas!,
        coords: { clientX: 700, clientY: 550 },
      });
      await user.pointer({
        keys: '[MouseLeft]',
        target: mainCanvas!,
        coords: { clientX: 700, clientY: 550 },
      });
      await waitFor(() =>
        expect(nativeWork.map((work) => work.selection)).toEqual([0, 0]),
      );
    } finally {
      releaseIO();
    }
    await pending;
    await awaitWorkspaceActionsIdle(side);
    await waitFor(() => expect(side.undo.canRedo()).toBe(true));
    // The queued exit is the latest tracked boundary. Undo retains typed text
    // while selection restoration must still belong to its invoking Side view.
    expect(text()).toContain('Keep Undo');
    // This host I/O fixture has no text-layout readback: point-created text
    // may retain zero bounds, so a chrome-outline count cannot observe selection.
    // A navigation click focuses Side without clearing selection; Delete must
    // then remove the text selected by the completed PM history operation.
    await user.pointer({
      keys: '[MouseMiddle]',
      target: sideCanvas!,
      coords: { clientX: 650, clientY: 500 },
    });
    await user.keyboard('{Delete}');
    await waitFor(() =>
      expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
    );
  },
);

it('restores the invoking view after two PM requests queued behind external I/O', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'pm-multiple-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'pm-multiple-side' });
  documents.push(main, side);
  renderWorkspacePair(main, side);
  const user = userEvent.setup();
  await screen.findByText(`Ready ${main.id}`);
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const [mainCanvas, sideCanvas] = [...document.querySelectorAll('canvas')];
  await user.click(
    within(screen.getByRole('toolbar', { name: 'Editor tools' })).getByRole(
      'button',
      { name: 'Text' },
    ),
  );
  await user.pointer({
    keys: '[MouseLeft]',
    target: sideCanvas!,
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(
      document.querySelector('[contenteditable="true"]'),
    ),
  );
  await user.paste('Keep ');
  side.undo.stopCapturing();
  await user.paste('Undo');
  let releaseFirst!: () => void;
  let enteredFirst!: () => void;

  const firstIO = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const firstEntered = new Promise<void>((resolve) => {
    enteredFirst = resolve;
  });

  const first = runWorkspaceAction(side, 'First external I/O', async () => {
    enteredFirst();
    await firstIO;
  });
  await firstEntered;
  try {
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await user.pointer({
      keys: '[MouseLeft]',
      target: sideCanvas!,
      coords: { clientX: 700, clientY: 550 },
    });
    await user.pointer({
      keys: '[MouseLeft]',
      target: mainCanvas!,
      coords: { clientX: 700, clientY: 550 },
    });
  } finally {
    releaseFirst();
  }
  await first;
  const text = () =>
    [...side.getPages()[0]!.sceneGraph.getAllNodes().values()]
      .map((node) => node.components.text?.doc.toString() ?? '')
      .join('');
  await waitFor(() => expect(text()).not.toContain('Undo'));
  expect(text()).toContain('Keep');
  await user.pointer({
    keys: '[MouseMiddle]',
    target: sideCanvas!,
    coords: { clientX: 650, clientY: 500 },
  });
  await user.keyboard('{Delete}');
  await waitFor(() =>
    expect(side.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0),
  );
});

it('keeps shared Properties field edits on the clicked Page and returns to Main after Side closes', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'shared-properties-pages',
  });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(await doc.addPage('Reference'))!;
  const mainShape = createNode('rect');
  mainShape.id = 'main-shape';
  mainShape.name = 'Main shape';
  main.sceneGraph.addNode(mainShape);
  const sideShape = createNode('rect');
  sideShape.id = 'side-shape';
  sideShape.name = 'Side shape';
  side.sceneGraph.addNode(sideShape);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready shared-properties-pages');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const mainCanvas = document.querySelector(
    '[data-canvas-view="main-canvas"] canvas',
  )!;
  const sideCanvas = [...document.querySelectorAll('canvas')].find(
    (canvas) => canvas !== mainCanvas,
  )!;
  await user.click(sideCanvas);
  await user.keyboard(
    isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
  );
  const width = await screen.findByRole('textbox', { name: 'Width' });
  await user.clear(width);
  await user.type(width, '240{Enter}');
  await waitFor(() =>
    expect(
      side.sceneGraph.getNode('side-shape')?.components.transform.width,
    ).toBe(240),
  );
  expect(
    main.sceneGraph.getNode('main-shape')?.components.transform.width,
  ).toBe(100);
  await user.click(mainCanvas);
  await user.keyboard(
    isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
  );
  await user.clear(screen.getByRole('textbox', { name: 'Width' }));
  await user.type(screen.getByRole('textbox', { name: 'Width' }), '180{Enter}');
  await waitFor(() =>
    expect(
      main.sceneGraph.getNode('main-shape')?.components.transform.width,
    ).toBe(180),
  );
  expect(
    side.sceneGraph.getNode('side-shape')?.components.transform.width,
  ).toBe(240);
  await user.click(sideCanvas);
  await user.click(screen.getByRole('button', { name: 'Close side canvas' }));
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Width' })).toHaveProperty(
      'value',
      '180',
    ),
  );
});

it.each([false, true])(
  'captures shared Properties scrub and queued fields while switching canvas target (same workspace: %s)',
  async (sameWorkspace) => {
    const mainDoc = await WorkspaceTesting.open({
      workspaceId: `inspector-main-${sameWorkspace}`,
    });
    const sideDoc = sameWorkspace
      ? mainDoc
      : await WorkspaceTesting.open({ workspaceId: 'inspector-side' });
    documents.push(mainDoc);
    if (!sameWorkspace) documents.push(sideDoc);
    const mainPage = mainDoc.getPages()[0]!;
    const sidePage = sameWorkspace
      ? sideDoc.getPage(await sideDoc.addPage('Reference'))!
      : sideDoc.getPages()[0]!;
    for (const [page, name] of [
      [mainPage, 'Main shape'],
      [sidePage, 'Side shape'],
    ] as const) {
      const node = createNode('rect');
      node.id = 'colliding-shape';
      node.name = name;
      page.sceneGraph.addNode(node);
    }
    addTestSet(mainDoc.tokenStore, {
      id: 'core',
      name: 'Main tokens',
      tokens: {
        'space.seed': {
          name: 'space.seed',
          type: 'spacing',
          value: { type: 'spacing', source: '8' },
        },
      },
    });
    if (!sameWorkspace)
      addTestSet(sideDoc.tokenStore, {
        id: 'core',
        name: 'Side tokens',
        tokens: {
          'space.seed': {
            name: 'space.seed',
            type: 'spacing',
            value: { type: 'spacing', source: '16' },
          },
        },
      });
    const user = userEvent.setup();
    if (sameWorkspace)
      render(
        <DocumentEditor doc={mainDoc}>
          <WorkSpaceTokens />
        </DocumentEditor>,
      );
    else
      renderWorkspacePair(mainDoc, sideDoc, { children: <WorkSpaceTokens /> });
    await screen.findByText(`Ready inspector-main-${sameWorkspace}`);
    if (sameWorkspace) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Pages' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open beside main' }),
      );
    } else await openWorkspaceMenu(user);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    expect(screen.queryByRole('tree', { name: 'Side layers' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Show side layers' }));
    const mainTree = screen.getByRole('tree', { name: 'Main layers' });
    const sideTree = screen.getByRole('tree', { name: 'Side layers' });
    await user.click(
      within(mainTree).getByRole('treeitem', { name: 'Main shape' }),
    );
    await waitFor(() =>
      expect(nativeViewportCalls[0]?.length).toBeGreaterThan(0),
    );
    // Observe camera commands at the existing renderer I/O boundary.
    const mainCamera = [...nativeViewportCalls[0]!.at(-1)!];
    await user.click(
      within(sideTree).getByRole('treeitem', { name: 'Side shape' }),
    );
    expect(
      within(mainTree)
        .getByRole('treeitem', { name: 'Main shape' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    const requestLock = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'requestPointerLock',
    );
    const exitLock = Object.getOwnPropertyDescriptor(
      document,
      'exitPointerLock',
    );
    Object.defineProperty(HTMLElement.prototype, 'requestPointerLock', {
      configurable: true,
      value: () => {},
    });
    Object.defineProperty(document, 'exitPointerLock', {
      configurable: true,
      value: () => {},
    });
    try {
      await user.pointer({
        keys: '[MouseLeft>]',
        target: screen.getByText('W'),
      });
      // Browser pointer-lock movement is a host event userEvent cannot synthesize.
      const move = new MouseEvent('mousemove', { bubbles: true });
      Object.defineProperty(move, 'movementX', { value: 25 });
      fireEvent(window, move);
      expect(
        sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
          .width,
      ).toBe(100);
      expect(
        mainPage.sceneGraph.getNode('colliding-shape')?.components.transform
          .width,
      ).toBe(100);
      expect(screen.getByRole('textbox', { name: 'Width' })).toHaveProperty(
        'value',
        '125',
      );
      await user.pointer({
        keys: '[/MouseLeft]',
        target: screen.getByText('W'),
      });
      // Model the ui-kit scrub's pointer-lock release at the browser host boundary.
      fireEvent.mouseUp(window);
      await waitFor(() =>
        expect(
          sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
            .width,
        ).toBe(125),
      );
    } finally {
      if (requestLock)
        Object.defineProperty(
          HTMLElement.prototype,
          'requestPointerLock',
          requestLock,
        );
      else Reflect.deleteProperty(HTMLElement.prototype, 'requestPointerLock');
      if (exitLock)
        Object.defineProperty(document, 'exitPointerLock', exitLock);
      else Reflect.deleteProperty(document, 'exitPointerLock');
    }
    let finishHostWork!: () => void;
    const pendingHostWork = runWorkspaceAction(
      sideDoc,
      'External I/O',
      async () => {
        await new Promise<void>((resolve) => {
          finishHostWork = resolve;
        });
      },
    );
    await waitFor(() => expect(finishHostWork).toBeTypeOf('function'));
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '333{Enter}',
    );
    await user.dblClick(
      within(sideTree).getByRole('treeitem', { name: 'Side shape' }),
    );
    const layerName = screen.getByRole('textbox', { name: 'Layer name' });
    await user.clear(layerName);
    await user.type(layerName, 'Renamed side{Enter}');
    await user.click(
      within(mainTree).getByRole('treeitem', { name: 'Main shape' }),
    );
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '180{Enter}',
    );
    finishHostWork();
    await pendingHostWork;
    await awaitWorkspaceActionsIdle(sideDoc);
    await awaitWorkspaceActionsIdle(mainDoc);
    await waitFor(() =>
      expect(
        mainPage.sceneGraph.getNode('colliding-shape')?.components.transform
          .width,
      ).toBe(180),
    );
    expect(
      sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
        .width,
    ).toBe(333);
    expect(sidePage.sceneGraph.getNode('colliding-shape')!.name).toBe(
      'Renamed side',
    );
    expect(mainPage.sceneGraph.getNode('colliding-shape')!.name).toBe(
      'Main shape',
    );
    expect(nativeViewportCalls[0]!.at(-1)).toEqual(mainCamera);
    expect(
      within(mainTree)
        .getByRole('treeitem', { name: 'Main shape' })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await user.click(
      within(sideTree).getByRole('treeitem', { name: 'Renamed side' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Token binding: Corner radius' }),
    );
    await screen.findByRole('dialog', { name: 'Token picker' });
    expect(
      screen.queryByRole('button', { name: 'Create token from this value' }),
    ).toBeNull();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Add token' }));
    const dialog = await screen.findByRole('dialog', { name: 'New Token' });
    await user.click(within(dialog).getByRole('radio', { name: 'Spacing' }));
    await user.type(within(dialog).getByLabelText('Name'), 'space.main');
    await user.type(within(dialog).getByLabelText('Value'), '24');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    await waitFor(() =>
      expect(mainDoc.tokenStore.getTokenAtPath('core', 'space.main').kind).toBe(
        'Found',
      ),
    );
    if (!sameWorkspace)
      expect(
        sideDoc.tokenStore.getTokenAtPath('core', 'space.main').kind,
      ).not.toBe('Found');
    expect(
      sidePage.sceneGraph.getNode('colliding-shape')?.components.transform
        .width,
    ).toBe(333);
  },
);

it('reveals Side layers while Main is empty and selects the Side row for subsequent Properties edits', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'empty-main-layers' });
  documents.push(doc);
  const page = doc.getPage(await doc.addPage('Reference'))!;
  const node = createNode('rect');
  node.name = 'Reference shape';
  page.sceneGraph.addNode(node);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} layers={<ActualSharedSidebar />} />);
  await screen.findByText('Ready empty-main-layers');
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Show side layers' }),
  );
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Reference shape' },
    ),
  );
  await user.clear(screen.getByRole('textbox', { name: 'Width' }));
  await user.type(screen.getByRole('textbox', { name: 'Width' }), '222{Enter}');
  await waitFor(() =>
    expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
      222,
    ),
  );
  expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
});

it('retains the auto-layout field owner through another action awaiting external I/O', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'layout-field-pending',
  });
  documents.push(doc);
  const page = doc.getPages()[0]!;
  const node = createNode('frame', {
    children: {
      clipContent: true,
      flexLayout: {
        ...DEFAULT_FLEX_LAYOUT,
        distribution: { mode: 'packed', gap: 8 },
      },
    },
  });
  node.id = 'layout-frame';
  node.name = 'Layout frame';
  page.sceneGraph.addNode(node);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready layout-field-pending');
  await user.click(
    within(screen.getByRole('tree', { name: 'Main layers' })).getByRole(
      'treeitem',
      { name: 'Layout frame' },
    ),
  );
  const gap = await screen.findByRole('textbox', { name: 'Gap' });
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = runWorkspaceAction(doc, 'External I/O', () => hold);
  try {
    await user.clear(gap);
    await user.type(gap, '24{Enter}');
    expect(
      page.sceneGraph.getNode(node.id)!.components.children!.flexLayout!
        .distribution.gap,
    ).toBe(8);
    release();
    await pending;
    await waitFor(() =>
      expect(
        page.sceneGraph.getNode(node.id)!.components.children!.flexLayout!
          .distribution.gap,
      ).toBe(24),
    );
  } finally {
    release();
    await pending;
  }
});

const queuedPropertyActions = [
  'align',
  'distribute',
  'component',
  'preset',
] as const;
it.each(
  queuedPropertyActions.flatMap((action) =>
    [false, true].map((sameWorkspace) => ({ action, sameWorkspace })),
  ),
)(
  'captures pending Properties $action owner and Undo selection (same workspace: $sameWorkspace)',
  async ({ action, sameWorkspace }) => {
    const mainDoc = await WorkspaceTesting.open({
      workspaceId: `queued-ui-main-${action}-${sameWorkspace}`,
    });
    const sideDoc = sameWorkspace
      ? mainDoc
      : await WorkspaceTesting.open({
          workspaceId: `queued-ui-side-${action}`,
        });
    documents.push(mainDoc);
    if (!sameWorkspace) documents.push(sideDoc);
    const mainPage = mainDoc.getPages()[0]!;
    const sidePage = sameWorkspace
      ? sideDoc.getPage(await sideDoc.addPage('Reference'))!
      : sideDoc.getPages()[0]!;
    const mainNode = createNode('rect');
    mainNode.id = 'queued-shape-0';
    mainNode.name = 'Main shape';
    mainPage.sceneGraph.addNode(mainNode);
    for (let index = 0; index < 3; index++) {
      const node = createNode('rect', {
        transform: {
          x: [10, 60, 400][index]!,
          y: [10, 80, 200][index]!,
          width: 40,
          height: 40,
        },
      });
      node.id = `queued-shape-${index}`;
      node.name = `Side shape ${index}`;
      sidePage.sceneGraph.addNode(node);
    }
    const user = userEvent.setup();
    if (sameWorkspace) render(<DocumentEditor doc={mainDoc} />);
    else renderWorkspacePair(mainDoc, sideDoc);
    await screen.findByText(`Ready queued-ui-main-${action}-${sameWorkspace}`);
    if (sameWorkspace) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Pages' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open beside main' }),
      );
    } else await openWorkspaceMenu(user);
    await user.click(
      await screen.findByRole('button', { name: 'Show side layers' }),
    );
    const mainTree = screen.getByRole('tree', { name: 'Main layers' });
    const sideTree = screen.getByRole('tree', { name: 'Side layers' });
    await user.click(
      within(mainTree).getByRole('treeitem', { name: 'Main shape' }),
    );
    await user.click(
      within(sideTree).getByRole('treeitem', { name: 'Side shape 0' }),
    );
    if (action !== 'component') {
      await user.keyboard('{Shift>}');
      await user.click(
        within(sideTree).getByRole('treeitem', { name: 'Side shape 1' }),
      );
      await user.click(
        within(sideTree).getByRole('treeitem', { name: 'Side shape 2' }),
      );
      await user.keyboard('{/Shift}');
    }
    const selectedCount = action === 'component' ? 1 : 3;
    for (let index = 0; index < selectedCount; index++)
      expect(
        within(sideTree)
          .getByRole('treeitem', { name: `Side shape ${index}` })
          .getAttribute('aria-selected'),
      ).toBe('true');
    if (action === 'preset') await user.keyboard('f');
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = runWorkspaceAction(sideDoc, 'External I/O', () => hold);
    try {
      const label =
        action === 'align'
          ? 'Align left'
          : action === 'distribute'
            ? 'Distribute vertical'
            : action === 'component'
              ? 'Create component'
              : 'iPhone 16 393 × 852';
      await user.click(await screen.findByRole('button', { name: label }));
      if (action === 'preset') await user.keyboard('v');
      await user.click(
        within(mainTree).getByRole('treeitem', { name: 'Main shape' }),
      );
      expect(sidePage.sceneGraph.getRootIds()).toHaveLength(3);
      release();
      await pending;
      await awaitWorkspaceActionsIdle(sideDoc);
      if (action === 'align')
        await waitFor(() =>
          expect(
            sidePage.sceneGraph.getNode('queued-shape-1')!.components.transform
              .x,
          ).toBe(10),
        );
      if (action === 'distribute')
        await waitFor(() =>
          expect(
            sidePage.sceneGraph.getNode('queued-shape-1')!.components.transform
              .y,
          ).toBe(105),
        );
      if (action === 'component')
        await waitFor(() =>
          expect(sidePage.sceneGraph.getRootIds()).not.toContain(
            'queued-shape-0',
          ),
        );
      if (action === 'preset')
        await waitFor(() =>
          expect(sidePage.sceneGraph.getRootIds()).toHaveLength(4),
        );
      expect(mainPage.sceneGraph.getRootIds()).toEqual(['queued-shape-0']);
      expect(
        mainPage.sceneGraph.getNode('queued-shape-0')!.components.transform.x,
      ).toBe(0);
      expect(
        within(mainTree)
          .getByRole('treeitem', { name: 'Main shape' })
          .getAttribute('aria-selected'),
      ).toBe('true');
      const sideCanvas = [...document.querySelectorAll('canvas')].find(
        (canvas) =>
          canvas !==
          document.querySelector('[data-canvas-view="main-canvas"] canvas'),
      )!;
      await user.pointer({
        keys: '[MouseLeft]',
        target: sideCanvas,
        coords: { clientX: 700, clientY: 550 },
      });
      await user.keyboard('{Escape}');
      for (let index = 0; index < selectedCount; index++)
        expect(
          within(sideTree)
            .getByRole('treeitem', { name: `Side shape ${index}` })
            .getAttribute('aria-selected'),
        ).toBe('false');
      await user.keyboard(
        isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
      );
      await waitFor(() => expect(sideDoc.undo.canRedo()).toBe(true));
      await waitFor(() => {
        for (let index = 0; index < selectedCount; index++)
          expect(
            within(sideTree)
              .getByRole('treeitem', { name: `Side shape ${index}` })
              .getAttribute('aria-selected'),
          ).toBe('true');
      });
      expect(mainPage.sceneGraph.getRootIds()).toEqual(['queued-shape-0']);
    } finally {
      release();
      await pending;
    }
  },
);

it.each([false, true])(
  'renames with F2 from the actual SidebarHomeView Main owner (Side visible: %s)',
  async (showSide) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: `sidebar-f2-${showSide}`,
    });
    documents.push(doc);
    const mainPage = doc.getPages()[0]!;
    const main = createNode('rect');
    main.name = 'Main rename';
    mainPage.sceneGraph.addNode(main);
    const sidePage = showSide ? doc.getPage(doc.addPage('Reference'))! : null;
    const side = createNode('rect');
    side.name = 'Side rename';
    sidePage?.sceneGraph.addNode(side);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} layers={<ActualSharedSidebar />} />);
    await screen.findByText(`Ready sidebar-f2-${showSide}`);
    if (showSide) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Pages' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open beside main' }),
      );
      await user.click(
        await screen.findByRole('button', { name: 'Show side layers' }),
      );
    }
    const mainTree = screen.getByRole('tree', { name: 'Main layers' });
    await user.click(
      within(mainTree).getByRole('treeitem', { name: 'Main rename' }),
    );
    await user.keyboard('{F2}');
    const input = await within(mainTree).findByRole('textbox', {
      name: 'Layer name',
    });
    await user.clear(input);
    await user.type(input, 'Main renamed{Enter}');
    await awaitWorkspaceActionsIdle(doc);
    expect(mainPage.sceneGraph.getNode(main.id)?.name).toBe('Main renamed');
    if (showSide) {
      const sideTree = screen.getByRole('tree', { name: 'Side layers' });
      await user.click(
        within(sideTree).getByRole('treeitem', { name: 'Side rename' }),
      );
      await user.keyboard('{F2}');
      const sideInput = await within(sideTree).findByRole('textbox', {
        name: 'Layer name',
      });
      expect(
        within(mainTree).queryByRole('textbox', { name: 'Layer name' }),
      ).toBeNull();
      await user.clear(sideInput);
      await user.type(sideInput, 'Side renamed{Enter}');
      await awaitWorkspaceActionsIdle(doc);
      expect(sidePage!.sceneGraph.getNode(side.id)?.name).toBe('Side renamed');
      expect(mainPage.sceneGraph.getNode(main.id)?.name).toBe('Main renamed');
    }
  },
);

it.each(
  [false, true].flatMap((sameWorkspace) =>
    [false, true].map((pendingIO) => ({ sameWorkspace, pendingIO })),
  ),
)(
  'detaches the bound Side text range on its captured source (same workspace: $sameWorkspace; I/O pending: $pendingIO)',
  async ({ sameWorkspace, pendingIO }) => {
    const mainDoc = await WorkspaceTesting.open({
      workspaceId: `text-detach-main-${sameWorkspace}-${pendingIO}`,
    });
    const sideDoc = sameWorkspace
      ? mainDoc
      : await WorkspaceTesting.open({
          workspaceId: `text-detach-side-${pendingIO}`,
        });
    documents.push(mainDoc);
    if (!sameWorkspace) documents.push(sideDoc);
    const mainPage = mainDoc.getPages()[0]!;
    const sidePage = sameWorkspace
      ? sideDoc.getPage(sideDoc.addPage('Reference'))!
      : sideDoc.getPages()[0]!;
    const mainId = 'bound-text';
    const sideId = sameWorkspace ? mainId : 'side-bound-text';
    for (const doc of new Set([mainDoc, sideDoc]))
      addTestSet(doc.tokenStore, {
        id: 'weights',
        name: 'Weights',
        tokens: {
          'weight.seed': {
            name: 'weight.seed',
            type: 'fontWeight',
            value: { type: 'fontWeight', source: '400' },
          },
        },
      });
    for (const [doc, page, id, name] of [
      [mainDoc, mainPage, mainId, 'Main bound text'],
      [sideDoc, sidePage, sideId, 'Side bound text'],
    ] as const) {
      const node = createNode('text', {
        transform: { x: 100, y: 100, width: 200, height: 40, rotation: 0 },
      });
      node.id = id;
      node.name = name;
      node.components.text!.doc = buildTextDocFragment([
        {
          runs: [
            {
              text: 'Hello',
              marks: [
                {
                  type: 'fontFamily',
                  attrs: { value: 'Inter', tokenRef: null },
                },
                { type: 'fontWeight', attrs: { value: 400, tokenRef: null } },
                { type: 'fontSize', attrs: { value: 16, tokenRef: null } },
              ],
            },
          ],
        },
      ]);
      page.sceneGraph.addNode(node);
      expect(
        (
          await setNumericPropertySource({
            doc,
            pageId: page.id,
            sceneTarget: { kind: 'node', nodeId: id },
            target: { kind: 'text', field: 'fontWeight' },
            text: '{weight.seed}',
          })
        ).ok,
      ).toBe(true);
    }
    const binding = (page: typeof mainPage, id: string) =>
      page.sceneGraph.getNode(id)?.components.valueSources?.sources[
        'text:fontWeight'
      ]?.source;
    const weight = () =>
      textFragmentToPmJson(
        sidePage.sceneGraph.getNode(sideId)!.components.text!.doc,
      ).content?.[0]?.content?.[0]?.marks?.find(
        (mark: { type: string; attrs?: Record<string, unknown> }) =>
          mark.type === 'fontWeight',
      )?.attrs?.value;
    const user = userEvent.setup();
    if (sameWorkspace) render(<DocumentEditor doc={mainDoc} />);
    else renderWorkspacePair(mainDoc, sideDoc);
    await screen.findByText(
      `Ready text-detach-main-${sameWorkspace}-${pendingIO}`,
    );
    if (sameWorkspace) {
      await user.pointer({
        keys: '[MouseRight]',
        target: within(
          screen.getByRole('tablist', { name: 'Pages' }),
        ).getByRole('tab', { name: 'Reference' }),
      });
      await user.click(
        await screen.findByRole('menuitem', { name: 'Open beside main' }),
      );
    } else await openWorkspaceMenu(user);
    await user.click(
      await screen.findByRole('button', { name: 'Show side layers' }),
    );
    const mainTree = screen.getByRole('tree', { name: 'Main layers' });
    const sideTree = screen.getByRole('tree', { name: 'Side layers' });
    await user.click(
      within(mainTree).getByRole('treeitem', { name: 'Main bound text' }),
    );
    await user.click(
      within(sideTree).getByRole('treeitem', { name: 'Side bound text' }),
    );
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(getActiveTextEditingContext()?.view.hasFocus()).toBe(true),
    );
    expect(getActiveTextEditingContext()?.fragment).toBe(
      sidePage.sceneGraph.getNode(sideId)!.components.text!.doc,
    );
    await user.keyboard(
      isApplePlatform ? '{Meta>}a{/Meta}' : '{Control>}a{/Control}',
    );
    expect(getActiveTextEditingContext()?.view.state.selection.empty).toBe(
      false,
    );
    await awaitWorkspaceActionsIdle(sideDoc);
    let release!: () => void;
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pending = pendingIO
      ? runWorkspaceAction(sideDoc, 'External I/O', () => hold)
      : Promise.resolve();
    try {
      await user.click(
        await screen.findByRole('combobox', { name: 'Font weight' }),
      );
      await user.click(
        await screen.findByRole('option', { name: 'Semi Bold' }),
      );
      if (pendingIO) {
        expect(binding(sidePage, sideId)).toBe('{weight.seed}');
        expect(weight()).toBe(400);
      }
      await user.click(
        within(mainTree).getByRole('treeitem', { name: 'Main bound text' }),
      );
      release();
      await pending;
      await awaitWorkspaceActionsIdle(sideDoc);
      expect(binding(mainPage, mainId)).toBe('{weight.seed}');
      await waitFor(() => expect(binding(sidePage, sideId)).toBeUndefined());
      await waitFor(() => expect(weight()).toBe(600));
      expect(
        within(mainTree)
          .getByRole('treeitem', { name: 'Main bound text' })
          .getAttribute('aria-selected'),
      ).toBe('true');
      const sideCanvas = [...document.querySelectorAll('canvas')].find(
        (canvas) =>
          canvas !==
          document.querySelector('[data-canvas-view="main-canvas"] canvas'),
      )!;
      await user.pointer({
        keys: '[MouseLeft]',
        target: sideCanvas,
        coords: { clientX: 700, clientY: 550 },
      });
      await user.keyboard('{Escape}');
      const undo = async () => {
        await user.keyboard(
          isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
        );
        await awaitWorkspaceActionsIdle(sideDoc);
      };
      if (sideDoc.undo.peekUndoLabel() === 'Exit editing') await undo();
      await undo();
      await waitFor(() => expect(weight()).toBe(400));
      expect(binding(sidePage, sideId)).toBeUndefined();
      expect(sideDoc.undo.peekUndoLabel()).toBe('Unbind token');
      expect(
        sideDoc.undo.manager.undoStack.at(-1)?.meta.get(SELECTION_KEY),
      ).toMatchObject({
        targets: [{ kind: 'node', nodeId: sideId }],
      });
      await undo();
      await waitFor(() =>
        expect(binding(sidePage, sideId)).toBe('{weight.seed}'),
      );
      expect(binding(mainPage, mainId)).toBe('{weight.seed}');
      await waitFor(() =>
        expect(
          within(sideTree)
            .getByRole('treeitem', { name: 'Side bound text' })
            .getAttribute('aria-selected'),
        ).toBe('true'),
      );
    } finally {
      release();
      await pending;
    }
  },
);

it('retains several Side Page views through Main Page navigation, hide, reopen and closing only views', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'durable-side-pages',
  });
  documents.push(doc);
  const first = doc.getPages()[0]!;
  const reference = doc.getPage(doc.addPage('Reference'))!;
  const detail = doc.getPage(doc.addPage('Detail'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready durable-side-pages');
  for (const name of ['Reference', 'Detail', 'Reference']) {
    await user.pointer({
      keys: '[MouseRight]',
      target: screen
        .getAllByRole('tab', { name })
        .find((tab) => !tab.closest('[aria-label="Side canvases"]'))!,
    });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open beside main' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
  }
  const strip = screen.getByRole('tablist', { name: 'Side canvases' });
  expect(within(strip).getAllByRole('tab')).toHaveLength(3);
  await user.click(within(strip).getByRole('tab', { name: 'Detail' }));
  await user.click(
    screen
      .getAllByRole('tab', { name: 'Reference' })
      .find((tab) => !strip.contains(tab))!,
  );
  expect(within(strip).getAllByRole('tab')).toHaveLength(3);
  await user.click(screen.getByRole('button', { name: 'Hide side panel' }));
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(1),
  );
  await user.click(screen.getByRole('button', { name: 'Show side panel' }));
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const restored = screen.getByRole('tablist', { name: 'Side canvases' });
  expect(
    within(restored)
      .getByRole('tab', { name: 'Detail' })
      .getAttribute('aria-selected'),
  ).toBe('true');
  await user.click(
    within(restored).getByRole('button', { name: 'Close Detail view' }),
  );
  expect(within(restored).getAllByRole('tab')).toHaveLength(2);
  for (const close of within(restored).getAllByRole('button', {
    name: 'Close Reference view',
  }))
    await user.click(close);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(1),
  );
  expect(screen.queryByRole('tablist', { name: 'Side canvases' })).toBeNull();
  expect(doc.getPages().map((page) => page.id)).toEqual([
    first.id,
    reference.id,
    detail.id,
  ]);
});

it('keeps the real ProductApp Side lifetime across Main workspace navigation and drains pending edits after the final close', async () => {
  const main = await WorkspaceTesting.open({
    workspaceId: 'product-tabs-main',
  });
  const next = await WorkspaceTesting.open({
    workspaceId: 'product-tabs-next',
  });
  documents.push(main, next);
  const page = main.getPage(main.addPage('Reference'))!;
  const node = createNode('rect');
  node.name = 'Retained shape';
  page.sceneGraph.addNode(node);
  const { catalog } = createFakeWorkspaceCatalog();
  const entries: WorkspaceSummary[] = [main, next].map((doc, index) => ({
    id: doc.id as WorkspaceId,
    name: index === 0 ? 'Main document' : 'Next document',
    location: { kind: 'project', teamId: fakeTeamId, projectId: fakeProjectId },
    sortKey: doc.id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: 1,
  }));
  catalog.listWorkspaces = async () => entries;
  catalog.listProjects = async () => [
    {
      id: fakeProjectId,
      teamId: fakeTeamId,
      name: 'Main project',
      sortKey: 'a',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    },
  ];
  vi.spyOn(WorkspaceDoc, 'open').mockImplementation(async ({ workspaceId }) =>
    workspaceId === main.id ? main : next,
  );
  // The I/O boundary stays offline; canonical acquisition, hydration and providers are real.
  class OfflineSocket extends EventTarget {
    readyState = 0;
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  vi.stubGlobal('WebSocket', OfflineSocket);
  const user = userEvent.setup();
  const local = createLocalProductServices();
  function RoutedEditor() {
    const doc = useWorkspaceDoc();
    return (
      <DocumentEditor doc={doc}>
        <TopBarWorkspace panelCloseVisible={false} />
      </DocumentEditor>
    );
  }
  window.history.replaceState(null, '', `/editor/${main.id}`);
  const destroy = vi.spyOn(main, 'destroy');
  render(
    <ProductApp
      composition={{
        screens: { editor: RoutedEditor },
        services: {
          ...local,
          auth: signedInProductAuth(),
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: {
            ...local.workspacePreview,
            createRenderer: () => null,
          },
        },
      }}
    />,
  );
  await screen.findByText(`Ready ${main.id}`);
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name: 'Reference' },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Retained shape' },
    ),
  );
  await user.clear(screen.getByRole('textbox', { name: 'Width' }));
  await user.type(screen.getByRole('textbox', { name: 'Width' }), '123{Enter}');
  await waitFor(() =>
    expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
      123,
    ),
  );
  const before = document
    .querySelector('[data-canvas-view]:not([data-canvas-view="main-canvas"])')
    ?.getAttribute('data-canvas-view');
  await user.click(
    await screen.findByRole('button', { name: 'Main project / Main document' }),
  );
  await user.click(
    await screen.findByRole('menuitemradio', { name: 'Next document' }),
  );
  await screen.findByText(`Ready ${next.id}`);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  expect(destroy).not.toHaveBeenCalled();
  expect(
    document
      .querySelector('[data-canvas-view]:not([data-canvas-view="main-canvas"])')
      ?.getAttribute('data-canvas-view'),
  ).toBe(before);
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Retained shape' },
    ),
  );
  expect(
    screen.getByRole('textbox', { name: 'Width' }).getAttribute('value'),
  ).toBe('123');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = runWorkspaceAction(main, 'External I/O', () => held);
  try {
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '234{Enter}',
    );
    await user.click(
      screen.getByRole('button', { name: 'Close Reference view' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    expect(destroy).not.toHaveBeenCalled();
    release();
    await pending;
    await awaitWorkspaceActionsIdle(main);
    await waitFor(() =>
      expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
        234,
      ),
    );
    await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
    expect(next.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  } finally {
    release();
    await pending;
    vi.unstubAllGlobals();
  }
});

it('restores independent camera and validated selection for two retained views of the same Page', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: 'same-page-retained-tabs',
  });
  documents.push(doc);
  const page = doc.getPage(doc.addPage('Reference'))!;
  const node = createNode('rect');
  node.name = 'Reference shape';
  page.sceneGraph.addNode(node);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready same-page-retained-tabs');
  const open = async () => {
    const tab = screen
      .getAllByRole('tab', { name: 'Reference' })
      .find((value) => !value.closest('[aria-label="Side canvases"]'))!;
    await user.pointer({ keys: '[MouseRight]', target: tab });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open beside main' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
  };
  await open();
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Reference shape' },
    ),
  );
  await waitFor(() =>
    expect(nativeViewportCalls[1]?.length).toBeGreaterThan(0),
  );
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const firstCamera = nativeViewportCalls[1]!.at(-1)!;
  await open();
  await waitFor(() =>
    expect(nativeViewportCalls[2]?.length).toBeGreaterThan(0),
  );
  expect(nativeViewportCalls[2]!.at(-1)![2]).toBe(1.25);
  expect(
    within(screen.getByRole('tree', { name: 'Side layers' }))
      .getByRole('treeitem', { name: 'Reference shape' })
      .getAttribute('aria-selected'),
  ).toBe('false');
  const tabs = within(
    screen.getByRole('tablist', { name: 'Side canvases' }),
  ).getAllByRole('tab', { name: 'Reference' });
  await user.click(tabs[0]!);
  await waitFor(() =>
    expect(nativeViewportCalls[3]?.at(-1)).toEqual(firstCamera),
  );
  expect(
    within(screen.getByRole('tree', { name: 'Side layers' }))
      .getByRole('treeitem', { name: 'Reference shape' })
      .getAttribute('aria-selected'),
  ).toBe('true');
  await user.click(tabs[1]!);
  // Actual canonical mutation while the first view has no mounted subscriptions.
  await runWorkspaceAction(doc, 'Delete retained selection', () =>
    page.sceneGraph.removeNode(node.id),
  );
  await user.click(tabs[0]!);
  await waitFor(() =>
    expect(nativeViewportCalls[5]?.at(-1)).toEqual(firstCamera),
  );
  expect(
    screen.queryByRole('treeitem', { name: 'Reference shape' }),
  ).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'Width' })).toBeNull();
  expect(nativeWork.filter((work) => !work.closed)).toHaveLength(2);
  expect(page.sceneGraph.getRootIds()).toHaveLength(0);
});

it.each([false, true])(
  'revalidates a retained Page after deletion and resource replacement with its camera (batched transactions: %s)',
  async (batched) => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'retained-page-restore',
    });
    documents.push(doc);
    const page = doc.getPage(doc.addPage('Reference'))!;
    const shape = createNode('rect');
    shape.name = 'Restored shape';
    page.sceneGraph.addNode(shape);
    const user = userEvent.setup();
    render(<DocumentEditor doc={doc} />);
    await screen.findByText('Ready retained-page-restore');
    const mainTab = () =>
      screen
        .getAllByRole('tab', { name: 'Reference' })
        .find((tab) => !tab.closest('[aria-label="Side canvases"]'))!;
    await user.pointer({ keys: '[MouseRight]', target: mainTab() });
    await user.click(
      await screen.findByRole('menuitem', { name: 'Open beside main' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    await user.click(screen.getByRole('button', { name: 'Show side layers' }));
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: 'Restored shape' },
      ),
    );
    await user.keyboard('+');
    await waitFor(() =>
      expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
    );
    const camera = nativeViewportCalls[1]!.at(-1)!;
    const restore = () => {
      const restored = doc.getPage(doc.addPage('Reference', { id: page.id }))!;
      const current = createNode('rect', {
        transform: { width: 246, height: 100 },
      });
      current.id = shape.id;
      current.name = 'Restored shape';
      restored.sceneGraph.addNode(current);
    };
    if (batched) {
      // Production missingUpdates may apply separate canonical transactions before React commits.
      act(() => {
        doc.removePage(page.id);
        restore();
      });
    } else {
      await user.pointer({ keys: '[MouseRight]', target: mainTab() });
      await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
      await screen.findByRole('alert');
      await waitFor(() =>
        expect(document.querySelectorAll('canvas')).toHaveLength(1),
      );
      await runWorkspaceAction(doc, 'Restore available Page', restore);
    }
    expect(doc.getPage(page.id)).not.toBe(page);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    await waitFor(() =>
      expect(nativeViewportCalls.at(-1)?.at(-1)).toEqual(camera),
    );
    if (!batched)
      await user.click(
        within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
          'treeitem',
          { name: 'Restored shape' },
        ),
      );
    else {
      await waitFor(() =>
        expect(
          nativeWork.filter((work) => !work.closed).at(-1)?.selection,
        ).toBe(1),
      );
      // Runtime detach uses the existing Main focus fallback. Refocus the tab without reselecting a shape.
      await user.click(
        within(
          screen.getByRole('tablist', { name: 'Side canvases' }),
        ).getByRole('tab', { name: 'Reference' }),
      );
    }
    // Batched replacement retains the valid selected ID without another row click.
    await waitFor(() =>
      expect(
        screen.getByRole('textbox', { name: 'Width' }).getAttribute('value'),
      ).toBe('246'),
    );
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '321{Enter}',
    );
    await waitFor(() =>
      expect(
        doc.getPage(page.id)!.sceneGraph.getNode(shape.id)?.components.transform
          .width,
      ).toBe(321),
    );
    await waitFor(() => {
      const liveSide = nativeScenes.filter(
        (_, index) => index > 0 && !nativeWork[index]!.closed,
      );
      expect(liveSide).toHaveLength(1);
      expect(
        liveSide[0]!.sortedIds().some((id) => liveSide[0]!.get(id)?.w === 321),
      ).toBe(true);
    });
    await user.keyboard(
      isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
    );
    await awaitWorkspaceActionsIdle(doc);
    await waitFor(() =>
      expect(
        doc.getPage(page.id)!.sceneGraph.getNode(shape.id)?.components.transform
          .width,
      ).toBe(246),
    );
    expect(doc.getPages()).toHaveLength(2);
  },
);

it('drains pending Properties edits before releasing the last local pooled Side lease', async () => {
  const main = await WorkspaceDoc.open({
    workspaceId: `local-main-${crypto.randomUUID()}`,
  });
  const side = await WorkspaceDoc.open({
    workspaceId: `local-side-${crypto.randomUUID()}`,
  });
  documents.push(main, side);
  const page = side.getPages()[0]!;
  const node = createNode('rect');
  node.name = 'Local retained shape';
  page.sceneGraph.addNode(node);
  const { catalog } = createFakeWorkspaceCatalog();
  const entries: WorkspaceSummary[] = [main, side].map((doc, index) => ({
    id: doc.id as WorkspaceId,
    name: index === 0 ? 'Main document' : 'Side document',
    location: { kind: 'project', teamId: fakeTeamId, projectId: fakeProjectId },
    sortKey: doc.id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: 1,
  }));
  catalog.listWorkspaces = async () => entries;
  catalog.listProjects = async () => [
    {
      id: fakeProjectId,
      teamId: fakeTeamId,
      name: 'Main project',
      sortKey: 'a',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    },
  ];
  const local = createLocalProductServices();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const user = userEvent.setup();
  render(
    <QueryClientProvider client={client}>
      <WorkspaceCatalogProvider
        service={{
          ...local.workspaceCatalog,
          createWorkspaceCatalog: async () => catalog,
        }}
      >
        <RouterProvider>
          <DocumentEditor doc={main} canonical={false}>
            <TopBarWorkspace panelCloseVisible={false} />
          </DocumentEditor>
        </RouterProvider>
      </WorkspaceCatalogProvider>
    </QueryClientProvider>,
  );
  await screen.findByText(`Ready ${main.id}`);
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  // The fixture's initial pool lease is released. The actual local content owns the last lease.
  await side.destroy();
  documents.splice(documents.indexOf(side), 1);
  const destroy = vi.spyOn(side, 'destroy');
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Local retained shape' },
    ),
  );
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const pending = runWorkspaceAction(side, 'External I/O', () => held);
  try {
    await user.clear(screen.getByRole('textbox', { name: 'Width' }));
    await user.type(
      screen.getByRole('textbox', { name: 'Width' }),
      '432{Enter}',
    );
    await user.click(
      screen.getByRole('button', { name: 'Close Side document view' }),
    );
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(1),
    );
    expect(destroy).not.toHaveBeenCalled();
    release();
    await pending;
    await awaitWorkspaceActionsIdle(side);
    await waitFor(() =>
      expect(page.sceneGraph.getNode(node.id)?.components.transform.width).toBe(
        432,
      ),
    );
    await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
    expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
  } finally {
    release();
    await pending;
  }
});

it('adjusts the split with pointer and keyboard without replacing either canvas or document', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: 'adjustable-split' });
  documents.push(doc);
  const page = doc.getPage(doc.addPage('Reference'))!;
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready adjustable-split');
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
  const initial = Number(separator.getAttribute('aria-valuenow'));
  for (let step = 0; step < 60 && document.activeElement !== separator; step++)
    await user.tab();
  expect(document.activeElement).toBe(separator);
  await user.keyboard('{ArrowLeft}');
  expect(Number(separator.getAttribute('aria-valuenow'))).toBe(initial + 8);
  await user.pointer([
    {
      keys: '[MouseLeft>]',
      target: separator,
      coords: { clientX: 500, clientY: 300 },
    },
    { target: separator, coords: { clientX: 420, clientY: 300 } },
    { keys: '[/MouseLeft]', target: separator },
  ]);
  expect(Number(separator.getAttribute('aria-valuenow'))).toBeCloseTo(
    initial + 88,
  );
  await user.keyboard('{Home}');
  expect(separator.getAttribute('aria-valuenow')).toBe(
    separator.getAttribute('aria-valuemin'),
  );
  await user.keyboard('{End}');
  expect(separator.getAttribute('aria-valuenow')).toBe(
    separator.getAttribute('aria-valuemax'),
  );
  expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
  expect(nativeWork).toHaveLength(2);
  expect(nativeWork.every((work) => !work.closed)).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: { clientX: 200, clientY: 180 },
  });
  await waitFor(() => expect(page.sceneGraph.getRootIds()).toHaveLength(1));
  expect(doc.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(0);
});

it('maximizes Side in the same window and restores its partition, cards, cameras and first edit', async () => {
  useRealNativeTransport = true;
  useProductionResourceBudget = true;
  const reconcile = measuredSplitGeometry();
  const doc = await WorkspaceTesting.open({ workspaceId: 'maximize-split' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(doc.addPage('Reference'))!;
  const shape = createNode('rect');
  shape.name = 'Reference shape';
  side.sceneGraph.addNode(shape);
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} />);
  await screen.findByText('Ready maximize-split');
  expect(nativeWork).toHaveLength(1);
  expect(nativeWork[0]!.budgets).toEqual([]);
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
  act(() => separator.focus());
  await user.keyboard('{ArrowLeft}');
  const partition = separator.getAttribute('aria-valuenow');
  reconcile();
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Reference shape' },
    ),
  );
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const camera = nativeViewportCalls[1]!.at(-1)!;
  await user.click(
    screen.getByRole('button', { name: 'Maximize side canvas' }),
  );
  await waitFor(() => expect(nativeWork[0]!.discards).toBe(1));
  expect(nativeWork[0]!.budgets.at(-1)).toBe(1024 * 1024);
  expect(
    nativeWork.every((work) =>
      work.budgets.every((bytes) => bytes <= 512 * 1024 * 1024),
    ),
  ).toBe(true);
  expect(
    screen.queryByRole('separator', { name: 'Resize side canvas' }),
  ).toBeNull();
  expect(screen.queryByRole('tree', { name: 'Main layers' })).toBeNull();
  expect(screen.getByRole('tree', { name: 'Side layers' })).toBeTruthy();
  expect(
    document
      .querySelector('[data-canvas-view="main-canvas"]')
      ?.closest('[inert]'),
  ).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'Width' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Restore split' }));
  expect(
    screen
      .getByRole('separator', { name: 'Resize side canvas' })
      .getAttribute('aria-valuenow'),
  ).toBe(partition);
  reconcile();
  await waitFor(() =>
    expect(nativeWork[0]!.budgets.at(-1)).toBeGreaterThan(1024 * 1024),
  );
  expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
  expect(nativeWork).toHaveLength(2);
  expect(nativeViewportCalls[1]!.at(-1)).toEqual(camera);
  expect(
    within(screen.getByRole('tablist', { name: 'Side canvases' }))
      .getByRole('tab', { name: 'Reference' })
      .getAttribute('aria-selected'),
  ).toBe('true');
  const width = screen.getByRole('textbox', { name: 'Width' });
  await user.clear(width);
  await user.type(width, '321{Enter}');
  await waitFor(() =>
    expect(side.sceneGraph.getNode(shape.id)?.components.transform?.width).toBe(
      321,
    ),
  );
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() =>
    expect(
      side.sceneGraph.getNode(shape.id)?.components.transform?.width,
    ).not.toBe(321),
  );
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
});

it('restores before a preceding quota reply and preserves admission, geometry and first edit Undo', async () => {
  useRealNativeTransport = true;
  useProductionResourceBudget = true;
  const reconcile = measuredSplitGeometry();
  const doc = await WorkspaceTesting.open({ workspaceId: 'quota-reply-split' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(doc.addPage('Reference'))!;
  const shape = createNode('rect');
  shape.name = 'Reference shape';
  side.sceneGraph.addNode(shape);
  const user = userEvent.setup();
  const spaces: NonNullable<ReturnType<typeof useEditorSpace>>[] = [];
  function ObserveSpace() {
    const space = useEditorSpace();
    if (!space) throw new Error('Missing actual editor space');
    spaces.splice(0, 1, space);
    return null;
  }
  render(
    <DocumentEditor doc={doc}>
      <ObserveSpace />
    </DocumentEditor>,
  );
  await screen.findByText('Ready quota-reply-split');
  expect(nativeWork).toHaveLength(1);
  expect(nativeWork[0]!.budgets).toEqual([]);
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const canvases = [...document.querySelectorAll('canvas')];
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
  reconcile();
  await waitFor(() =>
    expect(nativeWork.some((work) => work.budgets.length > 0)).toBe(true),
  );
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  await user.click(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Reference shape' },
    ),
  );
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const camera = nativeViewportCalls[1]!.at(-1)!;
  await spaces[0]!.resourceBudgets.whenIdle();
  expect(spaces[0]!.resourceBudgets.read().owners).toHaveLength(2);
  const canonical = JSON.stringify(
    doc.getPages().map((page) => [...page.sceneGraph.getAllNodes().values()]),
  );
  let releaseQuota = () => {};
  let quotaEntered = (_owner: number) => {};
  const entered = new Promise<number>((resolve) => {
    quotaEntered = resolve;
  });
  pendingQuotaReply = {
    entered: quotaEntered,
    reply: new Promise<void>((resolve) => {
      releaseQuota = resolve;
    }),
  };
  act(() => separator.focus());
  await user.keyboard('{ArrowLeft}');
  reconcile();
  const heldOwner = await entered;
  expect(nativeWork[heldOwner]!.budgets.length).toBeGreaterThan(0);
  const restoredPartition = separator.getAttribute('aria-valuenow');
  try {
    await user.click(
      screen.getByRole('button', { name: 'Maximize side canvas' }),
    );
    expect(
      nativeWork.every((work) =>
        work.budgets.every((bytes) => bytes <= 512 * 1024 * 1024),
      ),
    ).toBe(true);
    expect(
      screen.queryByRole('separator', { name: 'Resize side canvas' }),
    ).toBeNull();
    expect(screen.queryByRole('tree', { name: 'Main layers' })).toBeNull();
    expect(screen.getByRole('tree', { name: 'Side layers' })).toBeTruthy();
    expect(
      document
        .querySelector('[data-canvas-view="main-canvas"]')
        ?.closest('[inert]'),
    ).toBeTruthy();
    expect(screen.getByRole('textbox', { name: 'Width' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Restore split' }));
    expect(
      document
        .querySelector('[data-canvas-view="main-canvas"]')
        ?.closest('[inert]'),
    ).toBeNull();
  } finally {
    releaseQuota();
  }
  await waitFor(() =>
    expect(nativeWork[0]!.active.slice(-2)).toEqual([false, true]),
  );
  expect(
    screen
      .getByRole('separator', { name: 'Resize side canvas' })
      .getAttribute('aria-valuenow'),
  ).toBe(restoredPartition);
  reconcile();
  await waitFor(() =>
    expect(nativeWork[0]!.budgets.at(-1)).toBeGreaterThan(1024 * 1024),
  );
  expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
  expect(nativeWork).toHaveLength(2);
  expect(nativeViewportCalls[1]!.at(-1)!.slice(0, 3)).toEqual(
    camera.slice(0, 3),
  );
  expect(nativeWork[1]!.rects.at(-1)?.width).toBe(
    canvases[1]!.getBoundingClientRect().width,
  );
  expect(nativeWork[1]!.sizes.at(-1)).toEqual([
    Math.round(canvases[1]!.clientWidth),
    Math.round(canvases[1]!.clientHeight),
  ]);
  expect(
    within(screen.getByRole('tablist', { name: 'Side canvases' }))
      .getByRole('tab', { name: 'Reference' })
      .getAttribute('aria-selected'),
  ).toBe('true');
  const width = screen.getByRole('textbox', { name: 'Width' });
  await user.clear(width);
  await user.type(width, '321{Enter}');
  await waitFor(() =>
    expect(side.sceneGraph.getNode(shape.id)?.components.transform?.width).toBe(
      321,
    ),
  );
  await user.keyboard(
    isApplePlatform ? '{Meta>}z{/Meta}' : '{Control>}z{/Control}',
  );
  await waitFor(() =>
    expect(
      side.sceneGraph.getNode(shape.id)?.components.transform?.width,
    ).not.toBe(321),
  );
  await spaces[0]!.resourceBudgets.whenIdle();
  expect(main.sceneGraph.getRootIds()).toHaveLength(0);
  expect(
    JSON.stringify(
      doc.getPages().map((page) => [...page.sceneGraph.getAllNodes().values()]),
    ),
  ).toBe(canonical);
  const mainBoundary = nativeBoundary.filter((item) => item.owner === 0);
  const hiddenIndex = mainBoundary.findIndex(
    (item) =>
      item.command === 'set_canvas_active' &&
      (item.args as { active: boolean }).active === false,
  );
  const returnedIndex = mainBoundary.findIndex(
    (item, index) =>
      index > hiddenIndex &&
      item.command === 'set_canvas_active' &&
      (item.args as { active: boolean }).active === true,
  );
  expect(hiddenIndex).toBeGreaterThan(-1);
  expect(returnedIndex).toBeGreaterThan(hiddenIndex);
  expect(
    mainBoundary
      .slice(hiddenIndex + 1, returnedIndex)
      .some((item) => item.command === 'frame_commit'),
  ).toBe(false);
  expect(nativeWork.every((work) => !work.closed)).toBe(true);
  expect(
    spaces[0]!.resourceBudgets
      .read()
      .owners.every(
        (owner) =>
          owner.geometry.visible &&
          owner.failure === null &&
          owner.appliedBytes <= owner.reservationBytes,
      ),
  ).toBe(true);
  // Returning before the quota barrier resolves cancels the obsolete hidden trim.
  expect(nativeWork[0]!.discards).toBe(0);
});

it('publishes final split bounds and DPR through rapid reversal, maximize, restore and pending camera work', async () => {
  const reconcile = measuredSplitGeometry();
  vi.stubGlobal('devicePixelRatio', 2);
  const doc = await WorkspaceTesting.open({ workspaceId: 'split-geometry' });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(doc.addPage('Reference'))!;
  for (const page of [main, side])
    for (let index = 0; index < 100; index++) {
      const node = createNode('rect', {
        transform: {
          x: index * 100,
          y: 200,
          width: 80,
          height: 60,
          rotation: 0,
        },
      });
      node.name = `${page === main ? 'Main' : 'Reference'} shape ${index}`;
      page.sceneGraph.addNode(node);
    }
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} geometry />);
  await screen.findByText('Ready split-geometry');
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() => expect(nativeWork).toHaveLength(2));
  reconcile();
  expect(nativeWork[0]!.rects.at(-1)).toMatchObject({
    x: 0,
    y: 0,
    width: 612,
    height: 768,
    dpr: 2,
  });
  expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
    x: 612,
    y: 54,
    width: 300,
    height: 564,
    dpr: 2,
  });
  expect(nativeWork[1]!.sizes.at(-1)).toEqual([600, 1128]);
  const canvases = [...document.querySelectorAll('canvas')];
  const deltas = nativeWork.map((work) => work.deltas);
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
  expect(separator.getAttribute('aria-controls')).toBe('side-canvas-pane');
  await user.pointer({
    keys: '[MouseLeft>]',
    target: separator,
    coords: { clientX: 612, clientY: 300 },
  });
  for (const x of [112, 812, 212, 712, 412, 512, 412, 512, 612, 562]) {
    await user.pointer({
      target: separator,
      coords: { clientX: x, clientY: 300 },
    });
    reconcile();
  }
  await user.pointer({ keys: '[/MouseLeft]', target: separator });
  reconcile();
  expect(Number(separator.getAttribute('aria-valuenow'))).toBeCloseTo(350);
  expect(nativeWork[0]!.rects.at(-1)).toMatchObject({ width: 562, dpr: 2 });
  expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
    x: 562,
    width: 350,
    height: 564,
    dpr: 2,
  });
  expect(nativeWork[1]!.sizes.at(-1)).toEqual([700, 1128]);
  await user.pointer({
    keys: '[MouseMiddle>]',
    target: canvases[1]!,
    coords: { clientX: 700, clientY: 300 },
  });
  await user.pointer({
    target: canvases[1]!,
    coords: { clientX: 710, clientY: 320 },
  });
  await user.pointer({ keys: '[/MouseMiddle]', target: canvases[1]! });
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const camera = nativeViewportCalls[1]!.at(-1)!;
  await user.click(
    screen.getByRole('button', { name: 'Maximize side canvas' }),
  );
  reconcile();
  // Native output geometry requires a positive rect. Visibility owns suppression.
  expect(nativeWork[0]!.rects.at(-1)).toMatchObject({ width: 562 });
  expect(nativeWork[0]!.active.at(-1)).toBe(false);
  expect(nativeWork[1]!.active.at(-1)).toBe(true);
  expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
    x: 12,
    y: 54,
    width: 900,
    height: 564,
    dpr: 2,
  });
  expect(nativeWork[1]!.sizes.at(-1)).toEqual([1800, 1128]);
  await user.click(screen.getByRole('button', { name: 'Restore split' }));
  reconcile();
  expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
    x: 562,
    width: 350,
    dpr: 2,
  });
  expect(nativeWork[0]!.active.at(-1)).toBe(true);
  expect(nativeViewportCalls[1]!.at(-1)).toEqual(camera);
  expect(nativeWork.map((work) => work.deltas)).toEqual(deltas);
  expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
  expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
    100, 100,
  ]);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: { clientX: 700, clientY: 400 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(101));
  expect(main.sceneGraph.getRootIds()).toHaveLength(100);
});

it('explains Main-only Tokens during Side maximize and authors only Main after the public restore action', async () => {
  const main = await WorkspaceTesting.open({ workspaceId: 'max-tokens-main' });
  const side = await WorkspaceTesting.open({ workspaceId: 'max-tokens-side' });
  documents.push(main, side);
  for (const [doc, name] of [
    [main, 'Main tokens'],
    [side, 'Side tokens'],
  ] as const)
    addTestSet(doc.tokenStore, {
      id: 'core',
      name,
      tokens: {
        'space.seed': {
          name: 'space.seed',
          type: 'spacing',
          value: { type: 'spacing', source: '8' },
        },
      },
    });
  renderWorkspacePair(main, side, { children: <WorkSpaceTokens /> });
  const user = userEvent.setup();
  await screen.findByText('Ready max-tokens-main');
  await openWorkspaceMenu(user);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  expect(screen.getByRole('button', { name: 'Add token' })).toBeTruthy();
  await user.click(
    screen.getByRole('button', { name: 'Maximize side canvas' }),
  );
  expect(screen.getByRole('status').textContent).toContain(
    'Tokens belong to Main. Restore the split to edit tokens.',
  );
  expect(screen.queryByRole('button', { name: 'Add token' })).toBeNull();
  await user.click(
    screen.getByRole('button', { name: 'Restore split for Main Tokens' }),
  );
  await user.click(screen.getByRole('button', { name: 'Add token' }));
  const dialog = await screen.findByRole('dialog', { name: 'New Token' });
  await user.click(within(dialog).getByRole('radio', { name: 'Spacing' }));
  await user.type(within(dialog).getByLabelText('Name'), 'space.main');
  await user.type(within(dialog).getByLabelText('Value'), '24');
  await user.click(within(dialog).getByRole('button', { name: 'Create' }));
  await waitFor(() =>
    expect(main.tokenStore.getTokenAtPath('core', 'space.main').kind).toBe(
      'Found',
    ),
  );
  expect(side.tokenStore.getTokenAtPath('core', 'space.main').kind).not.toBe(
    'Found',
  );
});

it('reconciles rapid split resize through the real native transport while a camera frame is pending', async () => {
  useRealNativeTransport = true;
  const reconcile = measuredSplitGeometry();
  vi.stubGlobal('devicePixelRatio', 2);
  const doc = await WorkspaceTesting.open({
    workspaceId: 'actual-native-split-queue',
  });
  documents.push(doc);
  const main = doc.getPages()[0]!;
  const side = doc.getPage(doc.addPage('Reference'))!;
  for (const page of [main, side])
    for (let index = 0; index < 100; index++)
      page.sceneGraph.addNode(
        createNode('rect', {
          transform: {
            x: index * 100,
            y: 200,
            width: 80,
            height: 60,
            rotation: 0,
          },
        }),
      );
  const user = userEvent.setup();
  render(<DocumentEditor doc={doc} geometry />);
  await screen.findByText('Ready actual-native-split-queue');
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() => expect(nativeScenes[1]?.sortedIds().length).toBe(100));
  await waitFor(() =>
    expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
      100, 100,
    ]),
  );
  reconcile();
  const canvases = [...document.querySelectorAll('canvas')];
  await user.click(canvases[1]!);
  let enter = () => {};
  let release = (_value: number) => {};
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  const reply = new Promise<number>((resolve) => {
    release = resolve;
  });
  pendingSideFrame = { entered: enter, reply };
  await user.keyboard('+');
  await entered;
  const surfaceStart = nativeWork[1]!.sizes.length;
  const rectStart = nativeWork[1]!.rects.length;
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
  await user.pointer({
    keys: '[MouseLeft>]',
    target: separator,
    coords: { clientX: 612, clientY: 300 },
  });
  for (const x of [112, 812, 212, 712, 412, 512, 412, 512, 612, 562]) {
    await user.pointer({
      target: separator,
      coords: { clientX: x, clientY: 300 },
    });
    reconcile();
  }
  await user.pointer({ keys: '[/MouseLeft]', target: separator });
  reconcile();
  expect(nativeWork[1]!.sizes).toHaveLength(surfaceStart);
  release(0);
  await waitFor(() =>
    expect(nativeWork[1]!.rects.at(-1)).toMatchObject({
      x: 562,
      width: 350,
      height: 564,
      dpr: 2,
    }),
  );
  expect(nativeWork[1]!.sizes.slice(surfaceStart)).toEqual([[700, 1128]]);
  expect(nativeWork[1]!.rects.slice(rectStart)).toHaveLength(1);
  expect(nativeScenes.map((scene) => scene.sortedIds().length)).toEqual([
    100, 100,
  ]);
  expect([...document.querySelectorAll('canvas')]).toEqual(canvases);
  await user.click(screen.getByRole('button', { name: 'Shapes' }));
  await user.pointer({
    keys: '[MouseLeft]',
    target: canvases[1]!,
    coords: { clientX: 700, clientY: 400 },
  });
  await waitFor(() => expect(side.sceneGraph.getRootIds()).toHaveLength(101));
  expect(main.sceneGraph.getRootIds()).toHaveLength(100);
});

/** Reload exercises a new product lifetime with the same real durable document pool. */
function persistedProduct(docs: readonly WorkspaceDoc[]) {
  const { catalog } = createFakeWorkspaceCatalog();
  catalog.listWorkspaces = async () =>
    docs.map((doc, index) => ({
      id: doc.id as WorkspaceId,
      name: index === 0 ? 'Main document' : 'Side document',
      location: {
        kind: 'project' as const,
        teamId: fakeTeamId,
        projectId: fakeProjectId,
      },
      sortKey: doc.id,
      thumbnail: null,
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
      lastOpenedAt: 1,
    }));
  catalog.listProjects = async () => [
    {
      id: fakeProjectId,
      teamId: fakeTeamId,
      name: 'Main project',
      sortKey: 'a',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 1,
      trashedAt: null,
    },
  ];
  class OfflineSocket extends EventTarget {
    readyState = 0;
    send() {}
    close() {
      this.readyState = 3;
    }
  }
  vi.stubGlobal('WebSocket', OfflineSocket);
  const local = createLocalProductServices();
  function RoutedEditor() {
    const doc = useWorkspaceDoc();
    return (
      <DocumentEditor doc={doc}>
        <TopBarWorkspace panelCloseVisible={false} />
      </DocumentEditor>
    );
  }
  return (
    <ProductApp
      composition={{
        screens: { editor: RoutedEditor },
        services: {
          ...local,
          auth: signedInProductAuth(),
          workspaceCatalog: {
            ...local.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: {
            ...local.workspacePreview,
            createRenderer: () => null,
          },
        },
      }}
    />
  );
}

it('restores actual ProductApp cards, active canvas, split partition and camera in a new product lifetime', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `restart-main-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const page = doc.getPage(doc.addPage('Restart reference'))!;
  const node = createNode('rect');
  node.name = 'Current canonical shape';
  page.sceneGraph.addNode(node);
  const user = userEvent.setup();
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const product = persistedProduct([doc]);
  const first = render(product);
  await screen.findByText(`Ready ${doc.id}`);
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('tab', { name: 'Restart reference' }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  const separator = screen.getByRole('separator', {
    name: 'Resize side canvas',
  });
  act(() => separator.focus());
  await user.keyboard('{ArrowLeft}');
  const partition = separator.getAttribute('aria-valuenow');
  await user.click(document.querySelectorAll('canvas')[0]!);
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[0]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const mainCamera = nativeViewportCalls[0]!.at(-1)!.slice(0, 3);
  await user.click(document.querySelectorAll('canvas')[1]!);
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const camera = nativeViewportCalls[1]!.at(-1)!.slice(0, 3);
  const viewId = document
    .querySelector('[data-canvas-view]:not([data-canvas-view="main-canvas"])')!
    .getAttribute('data-canvas-view');
  first.unmount();
  await doc.destroy();
  documents.splice(documents.indexOf(doc), 1);
  await waitFor(() => expect(doc.ydoc.isDestroyed).toBe(true));
  __resetForMeasurement();
  nativeViewportCalls.length = 0;
  // Destroy every lease and reopen from the real durable document store, as a fresh process would.
  const restarted = await WorkspaceDoc.open({ workspaceId: doc.id });
  documents.push(restarted);
  expect(restarted).not.toBe(doc);
  const currentPage = restarted.getPage(page.id)!;
  expect(currentPage.sceneGraph.getNode(node.id)).toBeTruthy();
  // A reload must resolve the CURRENT canonical Page, never a persisted content snapshot.
  currentPage.sceneGraph.updateNode(node.id, {
    name: 'Updated while the editor was closed',
  });
  render(persistedProduct([restarted]));
  await screen.findByText(`Ready ${doc.id}`);
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
  expect(
    screen
      .getByRole('separator', { name: 'Resize side canvas' })
      .getAttribute('aria-valuenow'),
  ).toBe(partition);
  expect(
    document
      .querySelector(
        '[data-canvas-view]:not([data-canvas-view="main-canvas"])',
      )!
      .getAttribute('data-canvas-view'),
  ).toBe(viewId);
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)!.slice(0, 3)).toEqual(camera),
  );
  await waitFor(() =>
    expect(nativeViewportCalls[0]!.at(-1)!.slice(0, 3)).toEqual(mainCamera),
  );
  await user.click(screen.getByRole('button', { name: 'Show side layers' }));
  expect(
    within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
      'treeitem',
      { name: 'Updated while the editor was closed' },
    ),
  ).toBeTruthy();
});

async function openRestartPage(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.pointer({
    keys: '[MouseRight]',
    target: within(screen.getByRole('tablist', { name: 'Pages' })).getByRole(
      'tab',
      { name },
    ),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open beside main' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
}

it.each(['maximized', 'hidden', 'closed'] as const)(
  'restores %s organization after a StrictMode product restart without changing Main Tokens ownership',
  async (organization) => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `restart-${organization}-${crypto.randomUUID()}`,
    });
    documents.push(doc);
    doc.addPage('Reference');
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = <StrictMode>{persistedProduct([doc])}</StrictMode>;
    const first = render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await openRestartPage(user, 'Reference');
    const action =
      organization === 'maximized'
        ? 'Maximize side canvas'
        : organization === 'hidden'
          ? 'Hide side panel'
          : 'Close Reference view';
    await user.click(screen.getByRole('button', { name: action }));
    first.unmount();
    __resetForMeasurement();
    render(product);
    await screen.findByText(`Ready ${doc.id}`);
    if (organization === 'maximized') {
      await screen.findByRole('button', { name: 'Restore split' });
      expect(
        screen.queryByRole('separator', { name: 'Resize side canvas' }),
      ).toBeNull();
      expect(
        document
          .querySelector('[data-canvas-view="main-canvas"]')
          ?.closest('[inert]'),
      ).toBeTruthy();
      await user.click(screen.getByRole('button', { name: 'Restore split' }));
      await screen.findByRole('separator', { name: 'Resize side canvas' });
    } else if (organization === 'hidden') {
      await screen.findByRole('button', { name: 'Show side panel' });
      expect(document.querySelectorAll('canvas')).toHaveLength(1);
      await user.click(screen.getByRole('button', { name: 'Show side panel' }));
      await screen.findByRole('tablist', { name: 'Side canvases' });
    } else {
      expect(
        screen.queryByRole('tablist', { name: 'Side canvases' }),
      ).toBeNull();
      expect(
        screen.queryByRole('button', { name: 'Show side panel' }),
      ).toBeNull();
    }
    expect(doc.getPages()).toHaveLength(2);
  },
);

it('restores ordered cards with their active view and separate same-Page cameras', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `restart-two-cameras-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  doc.addPage('Reference');
  const user = userEvent.setup();
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const product = persistedProduct([doc]);
  const first = render(product);
  await screen.findByText(`Ready ${doc.id}`);
  await openRestartPage(user, 'Reference');
  await user.click(document.querySelectorAll('canvas')[1]!);
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const firstCamera = nativeViewportCalls[1]!.at(-1)!.slice(0, 3);
  await openRestartPage(user, 'Reference');
  await user.click(document.querySelectorAll('canvas')[1]!);
  await user.keyboard('++');
  await waitFor(() =>
    expect(nativeViewportCalls[2]!.at(-1)![2]).toBeGreaterThan(2),
  );
  const secondCamera = nativeViewportCalls[2]!.at(-1)!.slice(0, 3);
  first.unmount();
  __resetForMeasurement();
  nativeViewportCalls.length = 0;
  render(product);
  await screen.findByText(`Ready ${doc.id}`);
  const tabs = within(
    await screen.findByRole('tablist', { name: 'Side canvases' }),
  ).getAllByRole('tab');
  expect(tabs).toHaveLength(2);
  expect(tabs.map((tab) => tab.getAttribute('aria-selected'))).toEqual([
    'false',
    'true',
  ]);
  await waitFor(() =>
    expect(nativeViewportCalls[1]!.at(-1)!.slice(0, 3)).toEqual(secondCamera),
  );
  await user.click(tabs[0]!);
  await waitFor(() =>
    expect(nativeViewportCalls[2]!.at(-1)!.slice(0, 3)).toEqual(firstCamera),
  );
});

it('returns from the real dashboard to the retained cards and current Main Page with its camera', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `dashboard-restore-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const pageId = doc.addPage('Reference');
  const user = userEvent.setup();
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  render(persistedProduct([doc]));
  await screen.findByText(`Ready ${doc.id}`);
  await openRestartPage(user, 'Reference');
  await user.click(
    within(screen.getByRole('tablist', { name: 'Pages' })).getByRole('tab', {
      name: 'Reference',
    }),
  );
  await user.click(document.querySelectorAll('canvas')[0]!);
  await user.keyboard('+');
  await waitFor(() =>
    expect(nativeViewportCalls[0]!.at(-1)![2]).toBeGreaterThan(1.25),
  );
  const camera = nativeViewportCalls[0]!.at(-1)!.slice(0, 3);
  await user.click(screen.getByRole('button', { name: 'Go to dashboard' }));
  const returnLink = await screen.findByRole('link', {
    name: /Open Main document/,
  });
  const restoredMainHost = nativeViewportCalls.length;
  await user.click(returnLink);
  await screen.findByText(`Ready ${doc.id}`);
  await screen.findByRole('tablist', { name: 'Side canvases' });
  expect(
    within(screen.getByRole('tablist', { name: 'Pages' }))
      .getByRole('tab', { name: 'Reference' })
      .getAttribute('aria-selected'),
  ).toBe('true');
  await waitFor(() =>
    expect(nativeViewportCalls[restoredMainHost]!.at(-1)!.slice(0, 3)).toEqual(
      camera,
    ),
  );
  expect(doc.getPage(pageId)).toBeTruthy();
});

it('keeps a deleted restored Page unavailable instead of resurrecting its content or binding another Page', async () => {
  const doc = await WorkspaceDoc.open({
    workspaceId: `deleted-restore-${crypto.randomUUID()}`,
  });
  documents.push(doc);
  const pageId = doc.addPage('Deleted reference');
  const user = userEvent.setup();
  window.history.replaceState(null, '', `/editor/${doc.id}`);
  const product = persistedProduct([doc]);
  const first = render(product);
  await screen.findByText(`Ready ${doc.id}`);
  await openRestartPage(user, 'Deleted reference');
  first.unmount();
  __resetForMeasurement();
  doc.removePage(pageId);
  render(product);
  await screen.findByText(`Ready ${doc.id}`);
  await screen.findByText('This workspace has no available Page.');
  expect(document.querySelectorAll('canvas')).toHaveLength(1);
  expect(
    within(screen.getByRole('tablist', { name: 'Side canvases' })).getByRole(
      'tab',
      { name: 'Deleted reference' },
    ),
  ).toBeTruthy();
  expect(doc.getPage(pageId)).toBeUndefined();
});

it.each([
  ['revoked', "You don't have access to this workspace."],
  ['failed', 'Could not load this workspace from the server.'],
] as const)(
  'restores an unavailable workspace (%s) through existing authority rules while Main stays editable',
  async (connectivity, message) => {
    const main = await WorkspaceTesting.open({
      workspaceId: 'restored-authorized-main',
    });
    const side = await WorkspaceTesting.open({
      workspaceId: 'restored-unauthorized-side',
      onFreshDocument: async () => 'await-authority',
    });
    documents.push(main, side);
    createEditorSpaceStorage('restored-reader').write({
      version: 1,
      panes: [
        {
          id: 'side',
          activeViewId: 'saved-view',
          hidden: false,
          tabs: [
            {
              descriptor: {
                viewId: 'saved-view',
                paneId: 'side',
                resource: {
                  kind: 'canvas',
                  key: side.id,
                  workspaceId: side.id,
                },
              },
              title: 'Access changed',
              viewState: null,
            },
          ],
        },
      ],
      layout: { shares: { main: 2 / 3, side: 1 / 3 }, maximizedPaneId: null },
      mainViews: [],
    });
    const user = userEvent.setup();
    render(
      <WorkspaceRealtimeScope
        configuration={{
          endpoint: 'wss://crystal.test/realtime/workspace',
          webSocketProtocols: ['crystal-workspace-v2'],
          openDocument: async () => side,
          createClient: ({ head }) => ({
            start: async () => {
              head.setConnectivity(connectivity);
            },
            dispose: async () => {},
            retryConnection: async () => {},
          }),
        }}
      >
        <EditorSpaceProvider
          persistence={{
            ownerId: 'restored-reader',
            content: {
              canvas: (tab) =>
                restoreWorkspaceCanvasContent(tab, (request) => (
                  <WorkspaceCanvas request={request} />
                )),
            },
          }}
        >
          <DocumentEditor doc={main} />
        </EditorSpaceProvider>
      </WorkspaceRealtimeScope>,
    );
    await screen.findByText(`Ready ${main.id}`);
    await screen.findByText(message);
    expect(document.querySelectorAll('canvas')).toHaveLength(1);
    expect(side.isAwaitingAuthority()).toBe(true);
    await user.click(screen.getByRole('button', { name: 'Shapes' }));
    await user.pointer({
      keys: '[MouseLeft]',
      target: document.querySelector('canvas')!,
      coords: { clientX: 200, clientY: 180 },
    });
    await waitFor(() =>
      expect(main.getPages()[0]!.sceneGraph.getRootIds()).toHaveLength(1),
    );
  },
);

it.each(['workspace', 'page'] as const)(
  'rejects a saved %s identity mismatch even when canonical Page and selection IDs collide',
  async (mismatch) => {
    const doc = await WorkspaceDoc.open({
      workspaceId: `identity-main-${crypto.randomUUID()}`,
    });
    const foreign = await WorkspaceDoc.open({
      workspaceId: `identity-foreign-${crypto.randomUUID()}`,
    });
    documents.push(doc, foreign);
    const page = doc.getPage(
      doc.addPage('Reference', { id: 'colliding-page' }),
    )!;
    const otherPage = doc.getPage(doc.addPage('Other Page'))!;
    const foreignPage = foreign.getPage(
      foreign.addPage('Foreign Page', { id: page.id }),
    )!;
    const node = createNode('rect');
    node.name = 'Protected canonical shape';
    page.sceneGraph.addNode(node);
    otherPage.sceneGraph.addNode({ ...createNode('rect'), id: node.id });
    foreignPage.sceneGraph.addNode({ ...createNode('rect'), id: node.id });
    const user = userEvent.setup();
    window.history.replaceState(null, '', `/editor/${doc.id}`);
    const product = persistedProduct([doc, foreign]);
    const first = render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await openRestartPage(user, 'Reference');
    await user.click(screen.getByRole('button', { name: 'Show side layers' }));
    await user.click(
      within(screen.getByRole('tree', { name: 'Side layers' })).getByRole(
        'treeitem',
        { name: node.name },
      ),
    );
    expect(screen.getByRole('textbox', { name: 'Width' })).toBeTruthy();
    first.unmount();
    __resetForMeasurement();
    const storage = createEditorSpaceStorage('test-user');
    const saved = storage.read();
    if (!saved) throw new Error('The public restart checkpoint must exist');
    const wrongSnapshot = {
      workspaceId: mismatch === 'workspace' ? foreign.id : doc.id,
      pageId: mismatch === 'workspace' ? page.id : otherPage.id,
      camera: { x: 300, y: 400, scale: 6 },
      selection: {
        targets: [{ kind: 'node', nodeId: node.id }],
        primaryKey: JSON.stringify(['node', node.id]),
      },
    };
    storage.write({
      ...saved,
      panes: saved.panes.map((pane) => ({
        ...pane,
        tabs: pane.tabs.map((tab) => ({
          ...tab,
          viewState: { pageId: page.id, snapshot: wrongSnapshot },
        })),
      })),
    });
    render(product);
    await screen.findByText(`Ready ${doc.id}`);
    await waitFor(() =>
      expect(document.querySelectorAll('canvas')).toHaveLength(2),
    );
    // Focus through the card without hit-testing a rectangle at the canvas origin.
    await user.click(
      within(screen.getByRole('tablist', { name: 'Side canvases' })).getByRole(
        'tab',
        { name: 'Reference' },
      ),
    );
    expect(screen.queryByRole('textbox', { name: 'Width' })).toBeNull();
    await user.keyboard('{Delete}');
    expect(page.sceneGraph.getNode(node.id)).toBeTruthy();
    expect(otherPage.sceneGraph.getNode(node.id)).toBeTruthy();
    expect(foreignPage.sceneGraph.getNode(node.id)).toBeTruthy();
  },
);
