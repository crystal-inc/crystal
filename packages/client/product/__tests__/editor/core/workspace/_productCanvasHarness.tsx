import { createTestProductComposition } from '../../../features/product-access/_testProductComposition';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { createFakeAgentSessionService } from '../../../features/agent/_fakeAgentSessionService';
import '../../../features/onboarding/_existingAccountRpc';
import * as resourceOrigins from '@/features/editor/core/workspace/createEditorResourceOrigin';
import { createTestProductServices } from '../../../features/product-access/_testProductComposition';
import { useZoomKeyboard } from '@/features/editor/core/hooks/useZoomKeyboard';
import { useEditorTabsOwner } from '@/features/editor/core/hooks/useEditorTabs';
import { usePages } from '@/features/editor/core/hooks/usePage';
import { useEditorSpace } from '@/features/editor/core/workspace/EditorSpaceContext';
import { SECOND_PANEL_SPACE_PANE } from '@/features/editor/core/editor-space/panelSpacePanes';
import {
  EDITOR_STORAGE_KEYS,
  editorStorage,
} from '@/features/editor/core/storage/editorStorage';
import { useBootstrapWorkspace } from '@/features/editor/core/workspace/useBootstrapWorkspace';
import {
  WorkspaceDocProvider,
  useWorkspaceDoc,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  WorkspaceRealtimeProvider,
  useWorkspaceRealtimeConfiguration,
  type WorkspaceRealtimeProviderClientFactory,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { WorkspaceSurfaceProvider } from '@/features/editor/core/workspace/WorkspaceSurfaceProvider';
import { InspectorContent } from '@/features/editor/templates/primary/Inspector';
import { PageTabWorkSurfaceBridge } from '@/features/editor/templates/primary/page-tabs/PageTabWorkSurfaceBridge';
import { SharedLayers } from '@/features/editor/templates/primary/SharedLayers';
import { usePublishCanvasViewportRect } from '@/features/editor/templates/primary/shell/usePublishCanvasViewportRect';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import { PrimaryToolbar } from '@/features/editor/templates/primary/Toolbar';
import { DocumentPagesDialog } from '@/features/editor/templates/primary/page-tabs/DocumentPagesDialog';
import { TopBarPages } from '@/features/editor/templates/primary/TopBarPages';
import { TopBarWorkspace } from '@/features/editor/templates/primary/TopBarWorkspace';
import {
  WorkSpaceContext,
  useWorkSpaceValue,
} from '@/features/editor/templates/primary/WorkSpaceContext';
import { Editor } from '@/features/editor/ui/editor';
import { EditorCanvases } from '@/features/editor/ui/editor/components/EditorCanvases';
import { WorkspaceCatalogProvider } from '@/features/workspace-catalog';
import { RouterProvider } from '@/navigation/RouterProvider';
import * as platform from '@/platform';
import { ProductApp } from '@/ProductApp';
import { __resetForMeasurement } from '@/testing';
import {
  WorkspaceDoc,
  type ProjectId,
  type WorkspaceId,
  type WorkspaceSummary,
} from '@repo/workspace';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
  type RenderResult,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, vi, type MockInstance } from 'vitest';
import {
  DecodedPoolV2,
  applyDeltaV2ToPool,
} from '../../../../../../renderer/__tests__/render-core/delta/_deltaDecodeV2';
import { signedInProductAuth } from '../../../features/auth/_testProductRuntime';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../../features/workspace-catalog/_fakeCatalog';

const captureResourceOrigin = resourceOrigins.createEditorResourceOrigin;
export const documents: WorkspaceDoc[] = [];
const originalAdapter = axios.defaults.adapter;
const originalElementBounds = HTMLElement.prototype.getBoundingClientRect;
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
export const nativeWork: {
  budgets: number[];
  discards: number;
  renders: number;
  deltas: number;
  selection: number;
  assets: Uint8Array[];
  sizes: [number, number][];
  active: boolean[];
  rects: Parameters<
    NonNullable<platform.NativeRenderCoreHost['setCanvasRect']>
  >[0][];
  closed: boolean;
}[] = [];
export const nativeScenes: DecodedPoolV2[] = [];
export const nativeBoundary: {
  owner: number;
  command: string;
  args: unknown;
}[] = [];
export const fixture: {
  pendingQuotaReply: {
    entered: (owner: number) => void;
    reply: Promise<void>;
  } | null;
  prepareNativeHost: () => Promise<void>;
  awaitNativePresentation?: platform.NativeRenderCoreHost['awaitPresentedScene'];
  useProductionResourceBudget: boolean;
  pendingSideFrame: { entered: () => void; reply: Promise<number> } | null;
  textMetrics:
    | ((owner: number) => platform.NativeRenderCoreHost['textLayoutMetrics'])
    | null;
  hostDeaths: Array<(reason: string) => void>;
} = {
  pendingQuotaReply: null,
  prepareNativeHost: () => Promise.resolve(),
  useProductionResourceBudget: false,
  pendingSideFrame: null,
  textMetrics: null,
  hostDeaths: [],
};
export const nativeViewportCalls: Parameters<
  platform.NativeRenderCoreHost['setViewport']
>[][] = [];

export type ProductCanvasHostFactory = (input: {
  work: (typeof nativeWork)[number];
  scene: DecodedPoolV2;
  viewports: Parameters<platform.NativeRenderCoreHost['setViewport']>[];
  resourceSnapshot: () => import('@repo/renderer').ResourceBudgetObservation;
  setResourceTarget: (revision: number, target: number) => void;
}) => platform.NativeRenderCoreHost;

export function setupProductCanvasHarness(
  createHost?: ProductCanvasHostFactory,
) {
  beforeEach(() => {
    // These persisted UI fixtures seed the historical local document cache.
    // Mock only the external server capability/admission and socket boundary:
    // the real pooled resource still waits for room access and a verified head.
    vi.spyOn(resourceOrigins, 'createEditorResourceOrigin').mockImplementation(
      (session, workspaceId, linkId) => ({
        ...captureResourceOrigin(session, workspaceId, linkId),
        readAccess: async () => ({ kind: 'legacy-realtime' as const }),
        subscribeAccessChanges: () => () => {},
        createClient: ((options) => ({
          start: async () => {
            options.onRoomAccess?.('editor');
            options.head.publishApplied({
              generation: 1,
              serverSequence: 0,
              stateHash: `sha256:${'a'.repeat(64)}`,
            });
          },
          retryConnection: async () => {},
          dispose: async () => {},
        })) satisfies WorkspaceRealtimeProviderClientFactory,
      }),
    );
    editorStorage.remove(`${EDITOR_STORAGE_KEYS.editorSpace}:test-user`);
    editorStorage.remove(`${EDITOR_STORAGE_KEYS.editorTabs}:test-user`);
    editorStorage.remove(`${EDITOR_STORAGE_KEYS.editorTabs}:standalone`);
    __resetForMeasurement();
    fixture.useProductionResourceBudget = false;
    nativeViewportCalls.length = 0;
    nativeScenes.length = 0;
    nativeBoundary.length = 0;
    fixture.pendingQuotaReply = null;
    nativeWork.length = 0;
    fixture.prepareNativeHost = () => Promise.resolve();
    delete fixture.awaitNativePresentation;
    fixture.pendingSideFrame = null;
    fixture.textMetrics = null;
    fixture.hostDeaths.length = 0;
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
        resolve(import.meta.dirname, '../../../../src/assets/fonts', name),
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
        createHost: (options) => {
          fixture.hostDeaths.push(options.onHostDead);
          const viewports: Parameters<
            platform.NativeRenderCoreHost['setViewport']
          >[] = [];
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
          if (createHost)
            return createHost({
              work,
              scene,
              viewports,
              resourceSnapshot,
              setResourceTarget: (revision, target) => {
                resourceRevision = revision;
                resourceTarget = target;
              },
            });
          return {
            textLayoutMetrics: fixture.textMetrics?.(nativeWork.indexOf(work)),
            whenReady: fixture.prepareNativeHost,
            awaitPresentedScene: fixture.awaitNativePresentation,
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
            registerAnimationClip() {},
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
          } satisfies platform.NativeRenderCoreHost;
        },
      },
    });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
      function (this: HTMLElement) {
        return this.hasAttribute('data-canvas-view')
          ? new DOMRect(0, 0, 800, 600)
          : originalElementBounds.call(this);
      },
    );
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
}

export function DocumentEditor(props: {
  doc: WorkspaceDoc;
  canonical?: boolean;
  children?: ReactNode;
  layers?: ReactNode;
  geometry?: boolean;
  legacySidePages?: boolean;
}) {
  const existing = useWorkspaceRealtimeConfiguration();
  // Isolated Main publication tests keep the provided document in their caller lifetime.
  const content =
    props.canonical === false || existing ? (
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
  return existing ? content : <RouterProvider>{content}</RouterProvider>;
}
function ReadyDocumentEditor({
  doc,
  children,
  layers = <SharedLayers />,
  geometry = false,
  legacySidePages = false,
}: {
  doc: WorkspaceDoc;
  children?: ReactNode;
  layers?: ReactNode;
  geometry?: boolean;
  legacySidePages?: boolean;
}) {
  useZoomKeyboard();
  const boot = useBootstrapWorkspace(doc.id, doc);
  if (boot.state !== 'ready') return <p>Opening {doc.id}</p>;
  return (
    <WorkspaceDocProvider value={doc}>
      <WorkspaceSurfaceProvider value={boot.surface}>
        <Editor.Provider>
          <p>Ready {doc.id}</p>
          {legacySidePages ? <LegacySidePages /> : null}
          {children}
          {geometry ? <MeasuredCanvasWorkArea /> : null}
          <PageTabWorkSurfaceBridge canvasColor='#242424'>
            <TopBarPages />
          </PageTabWorkSurfaceBridge>
          <PrimaryToolbar />
          <DocumentPagesDialog />
          <EditorCanvases main={<Editor.Canvas />} />
          {layers}
          <InspectorContent />
        </Editor.Provider>
      </WorkspaceSurfaceProvider>
    </WorkspaceDocProvider>
  );
}

interface LegacySideTarget {
  readonly workspaceId: string;
  readonly pageId?: string;
  readonly title: string;
}

/** Mount a legacy canvas through its real factory and Side owner. */
function LegacySideOpeners({
  kind,
  targets,
}: {
  kind: 'page' | 'workspace';
  targets: readonly LegacySideTarget[];
}) {
  const { createCanvas } = useEditorTabsOwner();
  const editor = useEditorSpace();
  return (
    <div className='sr-only'>
      {targets.map(({ workspaceId, pageId, title }) => (
        <button
          key={pageId ?? workspaceId}
          type='button'
          onClick={() => {
            const canvas = createCanvas(
              workspaceId,
              pageId,
              title,
              undefined,
              'side',
            );
            if (!editor || !canvas)
              throw new Error('Missing legacy Side owner');
            editor.open(canvas);
          }}
        >
          Open legacy Side {kind} {title}
        </button>
      ))}
    </div>
  );
}

function LegacySidePages() {
  const doc = useWorkspaceDoc();
  const { pages } = usePages();
  return (
    <LegacySideOpeners
      kind='page'
      targets={pages.map(({ id, name }) => ({
        workspaceId: doc.id,
        pageId: id,
        title: name,
      }))}
    />
  );
}

export function LegacySideWorkspaces({
  main,
  side,
}: {
  main: WorkspaceDoc;
  side: WorkspaceDoc;
}) {
  return (
    <LegacySideOpeners
      kind='workspace'
      targets={[
        { workspaceId: main.id, title: 'Main document' },
        { workspaceId: side.id, title: 'Side document' },
      ]}
    />
  );
}

export async function openLegacySidePage(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.click(
    await screen.findByRole('button', {
      name: `Open legacy Side page ${name}`,
    }),
  );
}

export async function openLegacySideWorkspace(
  user: ReturnType<typeof userEvent.setup>,
  name = 'Side document',
) {
  await user.click(
    await screen.findByRole('button', {
      name: `Open legacy Side workspace ${name}`,
    }),
  );
}

function MeasuredCanvasWorkArea() {
  const ref = usePublishCanvasViewportRect(0);
  return <div aria-label='Canvas work area' ref={ref} />;
}

/** jsdom has no layout. This supplies only measured DOM geometry at the host I/O boundary. */
export function measuredSplitGeometry() {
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
    // jsdom has no layout. Model the actual viewport-sized renderer wrapper,
    // separately from its resizable opening, rather than treating both as a pane.
    if (element.closest('[data-canvas-surface="window"]'))
      return new DOMRect(0, 0, window.innerWidth, window.innerHeight);
    if (element.getAttribute('aria-label') === 'Canvas work area')
      return new DOMRect(12, 18, 900, 600);
    const pane = element.closest<HTMLElement>(
      '[aria-label="Side canvas pane"], [aria-label="Main canvas pane"]',
    );
    if (!pane) return new DOMRect(0, 0, 800, 600);
    // Both panes are nested in the work area and placed by their own box.
    return new DOMRect(
      Number.parseFloat(pane.style.left),
      Number.parseFloat(pane.style.top),
      Number.parseFloat(pane.style.width),
      Number.parseFloat(pane.style.height),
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

export function ActualSharedSidebar() {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  const [agent] = useState(() => createFakeAgentSessionService({ models: [] }));
  return (
    <QueryClientProvider client={client}>
      <AgentSessionProvider service={agent.service}>
        <ActualSharedSidebarContent />
      </AgentSessionProvider>
    </QueryClientProvider>
  );
}

function ActualSharedSidebarContent() {
  const doc = useWorkspaceDoc();
  const value = useWorkSpaceValue({
    open: false,
    toggle: () => {},
    documentId: doc.id,
  });
  return (
    <WorkSpaceContext value={value}>
      <SidebarHomeView />
    </WorkSpaceContext>
  );
}

export function DeferredDocumentEditor({ doc }: { doc: WorkspaceDoc }) {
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

export function ReplacingEditor({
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

export async function deferredImageClipboard(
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

export function renderWorkspacePair(
  main: WorkspaceDoc,
  side: WorkspaceDoc,
  options: {
    openSide?: () => Promise<WorkspaceDoc>;
    createClient?: WorkspaceRealtimeProviderClientFactory;
    children?: ReactNode;
  } = {},
): RenderResult & {
  opened: string[];
  connections: string[];
  retired: string[];
  navigation: MockInstance<platform.ClientHost['navigation']['push']>;
} {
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
              <LegacySideWorkspaces main={main} side={side} />
              {options.children}
            </DocumentEditor>
          </WorkspaceRealtimeProvider>
        </RouterProvider>
      </WorkspaceCatalogProvider>
    </QueryClientProvider>,
  );
  return { ...mounted, opened, connections, retired, navigation };
}

export async function openWorkspaceMenu(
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

export function persistedProduct(
  docs: readonly WorkspaceDoc[],
  {
    primaryLayout = false,
    legacySideFixture = false,
    children,
  }: {
    primaryLayout?: boolean;
    legacySideFixture?: boolean;
    children?: ReactNode;
  } = {},
) {
  const { catalog } = createFakeWorkspaceCatalog();
  const summaries: WorkspaceSummary[] = docs.map((doc, index) => ({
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
  catalog.getWorkspace = async (id) =>
    summaries.find((entry) => entry.id === id) ?? null;
  catalog.listWorkspaces = async () => summaries;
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
  const local = createTestProductServices();
  function RoutedEditor() {
    const doc = useWorkspaceDoc();
    return (
      <DocumentEditor doc={doc} legacySidePages={legacySideFixture}>
        <TopBarWorkspace panelCloseVisible={false} />
        {legacySideFixture && docs[0] && docs[1] ? (
          <LegacySideWorkspaces main={docs[0]} side={docs[1]} />
        ) : null}
        {children}
      </DocumentEditor>
    );
  }
  return (
    <ProductApp
      composition={createTestProductComposition({
        screens: primaryLayout ? {} : { editor: RoutedEditor },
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
      })}
    />
  );
}

export async function openRestartPage(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
) {
  await user.pointer({
    keys: '[MouseRight]',
    target: within(
      screen.getByRole('tablist', { name: 'Open views' }),
    ).getByRole('tab', { name }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Open in split' }),
  );
  await waitFor(() =>
    expect(document.querySelectorAll('canvas')).toHaveLength(2),
  );
}

/** Start two view requests through the actual pane owner. */
export function RetainedSideBorrowerOpeners({
  workspaceId,
}: {
  workspaceId: string;
}) {
  const tabsOwner = useEditorTabsOwner();
  const editor = useEditorSpace();
  return (
    <div className='sr-only'>
      <button
        type='button'
        tabIndex={-1}
        onClick={() => {
          if (!editor?.openCanvasBeside({ workspaceId }, 'Side document'))
            throw new Error('Expected to open the first Side borrower');
        }}
      >
        Open first Side borrower
      </button>
      <button
        type='button'
        tabIndex={-1}
        onClick={() => {
          if (
            !editor?.panelSpace?.some(
              (pane) => pane.id === SECOND_PANEL_SPACE_PANE,
            )
          )
            throw new Error('Expected the current Side panel');
          const content = tabsOwner.createCanvas(
            workspaceId,
            undefined,
            'Side document',
            undefined,
            SECOND_PANEL_SPACE_PANE,
          );
          if (!content || !editor.open(content))
            throw new Error('Expected to open a retained Side sibling');
        }}
      >
        Open second Side borrower
      </button>
    </div>
  );
}

/** Focus the split's second canvas the way a user does: press into it. */
export async function showSideLayers(user: ReturnType<typeof userEvent.setup>) {
  const pane = screen.getByRole('region', { name: 'Side canvas pane' });
  const canvas = pane.querySelector<HTMLElement>('[data-canvas-view]');
  await user.pointer({ keys: '[MouseLeft]', target: canvas ?? pane });
  return screen.findByRole('tree', { name: 'Side layers' });
}

export async function showMainLayers(user: ReturnType<typeof userEvent.setup>) {
  const tabs = screen.getByRole('tablist', { name: 'Open views' });
  await user.click(within(tabs).getByRole('tab', { selected: true }));
  return screen.findByRole('tree', { name: 'Main layers' });
}

/**
 * The floating list of several views beside one page. That model was replaced
 * by splits holding one view each; tests still on it are to be rewritten.
 */
export async function sideViewMenu(user: ReturnType<typeof userEvent.setup>) {
  if (!screen.queryByRole('dialog', { name: 'Side views' }))
    await user.click(screen.getByRole('button', { name: 'Side views' }));
  return within(await screen.findByRole('dialog', { name: 'Side views' }));
}

export async function selectSideView(
  user: ReturnType<typeof userEvent.setup>,
  name: string,
  index = 0,
) {
  const menu = await sideViewMenu(user);
  await user.click(menu.getAllByRole('button', { name })[index]!);
}

/** Close the split on screen, and with it the view beside Main. */
export async function closeActiveSideView(
  user: ReturnType<typeof userEvent.setup>,
) {
  const tabs = screen.getByRole('tablist', { name: 'Open views' });
  await user.pointer({
    keys: '[MouseRight]',
    target: within(tabs).getByRole('tab', { selected: true }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Close split' }),
  );
}

export async function manageDocumentPages(
  user: ReturnType<typeof userEvent.setup>,
) {
  const tabs = screen.getByRole('tablist', { name: 'Open views' });
  await user.pointer({
    keys: '[MouseRight]',
    target: within(tabs).getByRole('tab', { selected: true }),
  });
  await user.click(
    await screen.findByRole('menuitem', { name: 'Manage pages…' }),
  );
  return within(await screen.findByRole('dialog', { name: 'Pages' }));
}
