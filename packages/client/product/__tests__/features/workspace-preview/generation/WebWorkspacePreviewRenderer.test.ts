import { afterEach, describe, expect, it, vi } from 'vitest';
import { cssToRgb24 } from '@repo/paint';
import {
  WorkspaceDoc,
  installWorkspaceImageStoreProvider,
} from '@repo/workspace';
import { createNode } from '@repo/engine/nodes';
import { DEFAULT_FLEX_LAYOUT } from '@repo/engine/layout';
import { prepareCandidateRenderGeometryReadWithMetrics } from '@repo/renderer/render-core/candidateRenderGeometry';
import { LocalScene } from '@repo/engine/scene';
import {
  DeltaSerializerV2,
  type InstanceOverrideResolutionContext,
} from '@repo/renderer/render-core/delta/DeltaSerializerV2';
import { computeImageHash } from '@repo/shared';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { localLibraryFixture } from '../../workspace-runtime/_library';
import { collectPreviewResources } from '@/features/workspace-preview/generation/collectPreviewResources';
import { workspacePreviewCheckpoint } from '@/features/workspace-preview/lifecycle/connectWorkspacePreviewLifecycle';
import { createProductServices } from '@/createProductServices';
import { installClientHost } from '@/platform';
import { registerImportedWorkspace } from '@/features/workspace-catalog/application/registerImportedWorkspace';
import { DefaultWorkspacePreviewGenerator } from '@/features/workspace-preview/generation/DefaultWorkspacePreviewGenerator';
import { createWorkspacePreviewSource } from '@/features/workspace-preview/generation/workspacePreviewSource';
import { createRenderCoreExportChannel } from '@repo/renderer';
import {
  WebWorkspacePreviewRenderer,
  type WebWorkspacePreviewRendererDependencies,
} from '@/features/workspace-preview/generation/WebWorkspacePreviewRenderer';
import { createPreviewHostLease } from '@/features/workspace-preview/generation/PreviewHostLease';
import {
  renderPreviewPage,
  renderWorkspacePreviewJob,
} from '@/features/workspace-preview/generation/renderWorkspacePreviewJob';
import type { PreviewResources } from '@/features/workspace-preview/generation/types';
import {
  WORKSPACE_PREVIEW_HEIGHT,
  WORKSPACE_PREVIEW_HOST_IDLE_MS,
  WORKSPACE_PREVIEW_WIDTH,
} from '@/features/workspace-preview/config';

const snapshot = {
  workspaceId: 'workspace-1',
  update: new Uint8Array(),
  revision: 'r1',
};
const BACKGROUND = '#fafafa';
const request = {
  snapshot,
  width: WORKSPACE_PREVIEW_WIDTH,
  height: WORKSPACE_PREVIEW_HEIGHT,
  fillRatio: 0.88,
  maxScale: 2,
  background: BACKGROUND,
};
const JPEG_MAGIC = [0xff, 0xd8, 0xff, 0xdb];

function createFixture(
  overrides: Partial<WebWorkspacePreviewRendererDependencies> = {},
) {
  const heap = new Uint8Array(128);
  heap.set(JPEG_MAGIC, 16);
  // A region bake is a budgeted job: the region call STARTS it, `_export_step`
  // reports Full, and `_export_take` hands the encoded bytes over.
  const takeLen = { value: JPEG_MAGIC.length };
  let nextRequestId = 0;
  const statuses = new Map<number, number>();
  const beginExport = () => {
    const id = nextRequestId++;
    statuses.set(id, 1);
    return id;
  };
  const completeQueued = () => {
    for (const id of statuses.keys()) statuses.set(id, 3);
  };
  const host = {
    applyDeltas: vi.fn((_delta: ArrayBuffer) => 0),
    rasterExport: {
      _export_node: vi.fn(beginExport),
      _export_region: vi.fn(beginExport),
      _export_region_png: vi.fn(beginExport),
      _export_step: vi.fn(() => {
        completeQueued();
        return 0;
      }),
      _export_status: vi.fn((id: number) => statuses.get(id) ?? 0),
      _export_cancel: vi.fn((id: number) => statuses.set(id, 5)),
      _export_take: vi.fn((id: number) => {
        statuses.delete(id);
        return 16;
      }),
      _export_take_geometry: () => 0,
      _export_take_len: vi.fn(() => takeLen.value),
      _export_node_pdf: vi.fn(() => 16),
      _export_node_pdf_begin: vi.fn(() => 0x80000000),
      _export_node_pdf_job_status: vi.fn(() => 3),
      _export_node_pdf_take: vi.fn(() => 16),
      _export_node_pdf_cancel: vi.fn(),
      _export_node_pdf_status: vi.fn(() => 3),
      _export_node_pdf_len: vi.fn(() => 4),
      // No degradation report published: a zero pointer + zero length is what
      // render-core reports when an export degraded nothing.
      _export_node_pdf_report: vi.fn(() => 0),
      _export_node_pdf_report_len: vi.fn(() => 0),
      HEAPU8: heap,
    },
    textLayoutMetrics: vi.fn(
      (
        _document: Uint8Array,
        width: number,
        height: number,
        revision: number,
      ) => {
        const bytes = new Uint8Array(28);
        const view = new DataView(bytes.buffer);
        view.setUint32(0, 1, true);
        view.setUint32(4, revision, true);
        view.setFloat32(8, width, true);
        view.setFloat32(12, height, true);
        return bytes;
      },
    ),
    isContextLost: vi.fn(() => false),
    registerAsset: vi.fn(),
    registerFont: vi.fn(),
    teardown: vi.fn(),
  };
  const serializer = {
    serializeBulk: vi.fn(() => new ArrayBuffer(2)),
    resolveAssetId: vi.fn(() => 17),
    resolveFontId: vi.fn(() => 23),
    resolveFontFaceId: vi.fn(
      (
        _family: string,
        _weight: number,
        _italic: boolean,
        subsetTag?: string,
      ) => (subsetTag === 'cyrillic' ? 29 : 23),
    ),
    dispose: vi.fn(),
  };
  const clone = {
    getPages: vi.fn(() => [{ sceneGraph: { getAllNodes: () => new Map() } }]),
    getUserPages: vi.fn(() => [
      { sceneGraph: { getAllNodes: () => new Map() } },
    ]),
    destroy: vi.fn(() => Promise.resolve()),
  };
  const dependencies: WebWorkspacePreviewRendererDependencies = {
    createCanvas: () => ({ width: 0, height: 0 }) as HTMLCanvasElement,
    // The mock covers the export ABI the preview job actually calls; PreviewHost
    // types rasterExport as the whole wasm module, hence the same widening the
    // sibling dependencies below use.
    loadRenderCore: vi.fn(() => Promise.resolve(host as never)),
    createEphemeralFromSnapshot: vi.fn(() => Promise.resolve(clone as never)),
    createLocalScene: vi.fn((graph) => new LocalScene(graph)),
    prepareGeometry: vi.fn<
      WebWorkspacePreviewRendererDependencies['prepareGeometry']
    >((graph) => ({ ok: true, graph })),
    createSerializer: vi.fn(() => serializer as never),
    collectResources: vi.fn(async () => ({
      images: [{ src: 'image-1', bytes: new Uint8Array([1]) }],
      fonts: [
        {
          family: 'Inter',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([2]),
        },
      ],
    })),
    resolveViewport: vi.fn(() => ({ x: 10, y: 20, scale: 2 })),
    ...overrides,
  };
  return { host, serializer, clone, dependencies, takeLen, completeQueued };
}

/** render-core's own default (`render/engine/export/request.rs`). */
const DEFAULT_EXPORT_TEXT_WORKING_BYTES = 32 * 1024 * 1024;

afterEach(() => {
  vi.useRealTimers();
  installWorkspaceImageStoreProvider(null);
});

describe('WebWorkspacePreviewRenderer', () => {
  function nativeFixture() {
    return createFixture({
      createEphemeralFromSnapshot: WorkspaceDoc.createEphemeralFromSnapshot,
      prepareGeometry: prepareCandidateRenderGeometryReadWithMetrics,
      collectResources: (doc, page) =>
        collectPreviewResources(doc, page, {
          ensureResident: async () => {},
          findAll: () => [],
        }),
    });
  }
  it.each([false, true])(
    'renders component overrides after the source closes, cross-page=%s',
    async (crossPage) => {
      const doc = await WorkspaceDoc.createEphemeral({
        workspaceId: 'preview-component',
        backend: 'yjs',
      });
      const graph = doc.getPages()[0]!.sceneGraph;
      const variant = createNode('frame', {
        componentVariant: { coordinates: {} },
      });
      const set = createNode('frame', {
        componentSet: { defaultVariantId: variant.id, variantAxes: [] },
      });
      const instance = createNode('frame', {
        instance: { componentSetId: set.id, variantId: variant.id },
        instanceOverrides: {
          properties: [
            {
              layerPath: [],
              property: {
                kind: 'component-field',
                component: 'transform',
                path: ['width'],
              },
              value: { kind: 'value', value: 240 },
            },
          ],
        },
      });
      graph.addNode(set);
      graph.addNode(variant, set.id);
      const targetId = crossPage
        ? doc.addPage('Instances')
        : doc.getPages()[0]!.id;
      const target = doc.getPages().find((page) => page.id === targetId)!;
      target.sceneGraph.addNode(instance);
      const checkpoint = doc.captureSnapshot();
      const fixture = nativeFixture();
      fixture.dependencies.createLocalScene = (graph) => new LocalScene(graph);
      fixture.dependencies.createSerializer = (
        graph,
        local,
        resolution?: InstanceOverrideResolutionContext,
      ) => new DeltaSerializerV2(graph, local, resolution);
      const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
      try {
        let liveDelta: unknown;
        if (!crossPage) {
          await renderer.render({
            ...request,
            snapshot: {
              document: doc,
              workspaceId: doc.id,
              revision: doc.getRevision(),
            },
          });
          liveDelta = fixture.host.applyDeltas.mock.calls[0]?.[0];
          expect(liveDelta).toBeDefined();
          fixture.host.applyDeltas.mockClear();
        }
        await doc.destroy();
        await expect(
          renderer.render({
            ...request,
            snapshot: checkpoint,
            pageId: target.id,
          }),
        ).resolves.toMatchObject({ mimeType: 'image/jpeg' });
        expect(fixture.host.applyDeltas).toHaveBeenCalledOnce();
        if (!crossPage)
          expect(fixture.host.applyDeltas.mock.calls[0]?.[0]).toEqual(
            liveDelta,
          );
      } finally {
        await renderer.destroy();
      }
    },
  );

  it('frames the computed height of a hugging layout instead of its authored placeholder', async () => {
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'preview-hug',
      backend: 'yjs',
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    const root = createNode('frame', {
      transform: { width: 100, height: 10 },
      children: {
        clipContent: true,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        },
      },
    });
    graph.addNode(root);
    for (let i = 0; i < 2; i++)
      graph.addNode(
        createNode('rect', {
          transform: { width: 100, height: 80 },
        }),
        root.id,
      );
    const snapshot = doc.captureSnapshot();
    await doc.destroy();
    const fixture = nativeFixture();
    fixture.dependencies.createLocalScene = (graph) => new LocalScene(graph);
    fixture.dependencies.createSerializer = (graph, local, resolution) =>
      new DeltaSerializerV2(graph, local, resolution);
    fixture.dependencies.resolveViewport = (graph) => {
      expect(graph.getNode(root.id)!.components.transform.height).toBe(160);
      return { x: 0, y: 0, scale: 1 };
    };
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
    try {
      await renderer.render({ ...request, snapshot });
    } finally {
      await renderer.destroy();
    }
  });

  it('uses registered host fonts to prepare each bake without changing the document', async () => {
    const document = await WorkspaceDoc.createEphemeral({
      workspaceId: 'preview-fonts',
    });
    const page = document.getPages()[0]!;
    const graph = page.sceneGraph;
    const root = createNode('frame', {
      transform: { width: 100, height: 10 },
      children: {
        clipContent: true,
        flexLayout: {
          ...DEFAULT_FLEX_LAYOUT,
          direction: 'vertical',
          distribution: { mode: 'packed', gap: 0 },
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          sizing: { horizontal: 'fixed', vertical: 'hug' },
        },
      },
    });
    graph.addNode(root);
    const text = createNode('text', { transform: { width: 1, height: 1 } });
    text.components.text!.autoResize = 'auto-both';
    graph.addNode(text, root.id);
    const fixture = nativeFixture();
    fixture.dependencies.createSerializer = (
      graph,
      local,
      resolution,
      metrics,
    ) =>
      new DeltaSerializerV2(
        graph,
        local,
        resolution,
        undefined,
        undefined,
        metrics,
      );
    fixture.dependencies.collectResources = async () => ({
      images: [],
      fonts: [
        {
          family: 'Inter',
          weight: 400,
          italic: false,
          bytes: new Uint8Array([9]),
        },
      ],
    });
    fixture.host.textLayoutMetrics.mockImplementation(
      (_document, _width, _height, revision) => {
        expect(fixture.host.registerFont).toHaveBeenCalledWith(
          1,
          1,
          new Uint8Array([9]),
          { weight: 400, italic: false },
        );
        const bytes = new Uint8Array(28),
          view = new DataView(bytes.buffer);
        view.setUint32(0, 1, true);
        view.setUint32(4, revision, true);
        view.setFloat32(8, 100, true);
        view.setFloat32(12, 80, true);
        return bytes;
      },
    );
    fixture.dependencies.resolveViewport = (read) => {
      expect(read.getNode(root.id)!.components.transform.height).toBe(80);
      return { x: 0, y: 0, scale: 1 };
    };
    const lease = createPreviewHostLease(fixture.dependencies);
    const version = graph.getVersion();
    try {
      for (let bake = 0; bake < 2; bake++) {
        await renderPreviewPage({
          document,
          page,
          framing: request,
          background: request.background,
          dependencies: fixture.dependencies,
          hostLease: lease,
          signal: new AbortController().signal,
        });
        expect(graph.getVersion()).toBe(version);
        expect(graph.getNode(root.id)!.components.transform.height).toBe(10);
        expect(graph.getNode(text.id)!.components.transform.height).toBe(1);
      }
      expect(fixture.host.textLayoutMetrics).toHaveBeenCalled();
    } finally {
      lease.destroy();
      await document.destroy();
    }
  });

  it('renders a native checkpoint after its source closes without consulting cloud images of the same id', async () => {
    const lib = localLibraryFixture();
    const documents = createWorkspaceDocumentService({
      localLibrary: lib.host,
    });
    const opened = await documents.open(lib.ref, new AbortController().signal);
    const bytes = new Uint8Array([81, 82, 83]),
      key = computeImageHash(bytes);
    const fixture = nativeFixture(),
      renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
    const cloud = vi.fn(async () => new Uint8Array([99]));
    try {
      await opened.doc.atomic('Image', () => {
        opened.doc.addImage(key, bytes);
        opened.doc
          .getPages()[0]!
          .sceneGraph.addNode(
            createNode('image', { image: { src: key, fit: 'cover' } }),
          );
      });
      const checkpoint = workspacePreviewCheckpoint(opened.doc);
      await opened.close();
      installWorkspaceImageStoreProvider(() => ({
        peek: () => null,
        put: () => {},
        load: cloud,
      }));
      await renderer.render({ ...request, ...checkpoint });
      expect(fixture.host.registerAsset).toHaveBeenCalledWith(17, bytes);
      expect(cloud).not.toHaveBeenCalled();
    } finally {
      await renderer.destroy();
      await opened.close();
      await documents.flush();
    }
  });

  it('keeps the native image origin through the actual catalog repair generator and snapshot clone', async () => {
    const releaseHost = installClientHost({
      navigation: {
        currentPath: () => '/',
        currentQuery: () => '',
        currentHash: () => '',
        replace: () => {},
        push: () => {},
        back: () => {},
        forward: () => {},
        subscribe: () => () => {},
      },
      files: {
        save: async () => 'saved',
        pickFiles: async () => ({ status: 'cancelled' }),
      },
      renderer: {
        kind: 'native',
        createHost: () => {
          throw new Error(
            'The visible renderer must not serve catalog previews',
          );
        },
      },
      detachedRenderer: {
        createSession: () => {
          throw new Error(
            'The candidate renderer must not serve catalog previews',
          );
        },
      },
      configureViewport: () => () => {},
      sessionCarrier: { kind: 'cookie' },
    });
    const lib = localLibraryFixture(crypto.randomUUID(), false);
    const services = createProductServices({
      context: {
        kind: 'local-library',
        accountId: 'test-user',
        libraryId: lib.ref.origin.libraryId,
      },
      localLibraryHost: lib.host,
    });
    const catalog = await services.workspaceCatalog.createWorkspaceCatalog();
    const identity = await catalog.getLocalIdentity();
    const bytes = new Uint8Array([91, 92, 93]),
      key = computeImageHash(bytes);
    const fixture = nativeFixture(),
      renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
    const generator = new DefaultWorkspacePreviewGenerator({
      repository: catalog.previews,
      renderer,
      source: createWorkspacePreviewSource(services.documents!),
      reference: (id) => services.documents!.reference(id),
    });
    const cloud = vi.fn(async () => new Uint8Array([99]));
    let imported:
      Awaited<ReturnType<typeof registerImportedWorkspace>> | undefined;
    try {
      imported = await registerImportedWorkspace({
        catalog,
        workspaceId: 'same-id',
        workspaceName: 'Native preview',
        location: { kind: 'draft', userId: identity.userId },
        populate: async (doc) => {
          await doc.atomic('Image', () => {
            doc.addImage(key, bytes);
            doc
              .getPages()[0]!
              .sceneGraph.addNode(
                createNode('image', { image: { src: key, fit: 'cover' } }),
              );
          });
        },
      });
      await imported.dispose();
      const [workspace] = await catalog.listWorkspaces({
        kind: 'drafts',
        userId: identity.userId,
      });
      if (!workspace) throw Error('Missing imported workspace');
      installWorkspaceImageStoreProvider(() => ({
        peek: () => null,
        put: () => {},
        load: cloud,
      }));
      await generator.repair(workspace.id);
      expect(fixture.host.registerAsset).toHaveBeenCalledWith(17, bytes);
      expect(cloud).not.toHaveBeenCalled();
    } finally {
      await generator.close();
      await renderer.destroy();
      await imported?.dispose();
      await catalog.destroy();
      await services.dispose?.();
      releaseHost();
    }
  });
  it('publishes the clone through one serializer per JPEG and retains the host until idle', async () => {
    vi.useFakeTimers();
    const fixture = createFixture();
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
    const bake = async () => {
      const pending = renderer.render(request);
      // A budgeted bake advances on a macrotask even with a fake clock.
      await vi.advanceTimersByTimeAsync(0);
      return pending;
    };

    try {
      await expect(bake()).resolves.toEqual({
        bytes: new Uint8Array(JPEG_MAGIC),
        mimeType: 'image/jpeg',
      });
      expect(fixture.clone.getUserPages).toHaveBeenCalledOnce();
      expect(fixture.dependencies.createSerializer).toHaveBeenCalledOnce();
      expect(fixture.serializer.serializeBulk).toHaveBeenCalledOnce();
      expect(fixture.host.registerAsset).toHaveBeenCalledWith(
        17,
        new Uint8Array([1]),
      );
      expect(fixture.host.registerFont).toHaveBeenCalledWith(
        23,
        23,
        new Uint8Array([2]),
        { weight: 400, italic: false },
      );
      expect(fixture.serializer.dispose).toHaveBeenCalledOnce();
      expect(fixture.clone.destroy).toHaveBeenCalledOnce();
      expect(fixture.dependencies.resolveViewport).toHaveBeenCalledWith(
        expect.anything(),
        {
          width: WORKSPACE_PREVIEW_WIDTH,
          height: WORKSPACE_PREVIEW_HEIGHT,
          fillRatio: 0.88,
          maxScale: 2,
        },
      );
      // The order and packed background are part of the cross-language contract.
      expect(fixture.host.rasterExport._export_region).toHaveBeenCalledWith(
        10,
        20,
        2,
        WORKSPACE_PREVIEW_WIDTH,
        WORKSPACE_PREVIEW_HEIGHT,
        1,
        cssToRgb24(BACKGROUND),
        DEFAULT_EXPORT_TEXT_WORKING_BYTES,
      );

      await bake();
      await bake();
      expect(fixture.dependencies.createSerializer).toHaveBeenCalledTimes(3);
      expect(fixture.dependencies.loadRenderCore).toHaveBeenCalledOnce();
      expect(fixture.host.teardown).not.toHaveBeenCalled();

      // A visit to the dashboard must not pin the WebGL context and heap indefinitely.
      await vi.advanceTimersByTimeAsync(WORKSPACE_PREVIEW_HOST_IDLE_MS);
      expect(fixture.host.teardown).toHaveBeenCalledOnce();
      await bake();
      expect(fixture.dependencies.loadRenderCore).toHaveBeenCalledTimes(2);
    } finally {
      await renderer.destroy();
    }
  });

  it('registers unicode subsets as distinct physical faces of one logical family', async () => {
    const fixture = createFixture({
      collectResources: vi.fn(
        async () =>
          ({
            images: [],
            fonts: [
              {
                family: 'Roboto',
                weight: 400,
                italic: false,
                subsetTag: 'latin',
                bytes: new Uint8Array([1]),
              },
              {
                family: 'Roboto',
                weight: 400,
                italic: false,
                subsetTag: 'cyrillic',
                bytes: new Uint8Array([2]),
              },
            ],
          }) as never,
      ),
    });
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await renderer.render(request);

    expect(fixture.host.registerFont).toHaveBeenNthCalledWith(
      1,
      23,
      23,
      new Uint8Array([1]),
      { weight: 400, italic: false },
    );
    expect(fixture.host.registerFont).toHaveBeenNthCalledWith(
      2,
      23,
      29,
      new Uint8Array([2]),
      { weight: 400, italic: false },
    );
  });

  it('destroys the clone when serializer cleanup throws', async () => {
    const fixture = createFixture();
    fixture.serializer.dispose.mockImplementation(() => {
      throw new Error('serializer cleanup failed');
    });
    fixture.clone.destroy.mockRejectedValue(new Error('clone cleanup failed'));
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render(request)).rejects.toThrow(
      'serializer cleanup failed',
    );

    expect(fixture.clone.destroy).toHaveBeenCalledOnce();
  });

  it('asks the region export for the text budget a text-heavy page needs', async () => {
    // Past the default budget's ~500 paragraphs, the export refuses the whole page.
    const doc = await WorkspaceDoc.createEphemeral({
      workspaceId: 'preview-text-heavy',
      backend: 'yjs',
    });
    const graph = doc.getPages()[0]!.sceneGraph;
    for (let i = 0; i < 600; i++)
      graph.addNode(
        createNode('text', {
          transform: { x: 0, y: i * 20, width: 100, height: 16 },
        }),
      );
    const snapshot = doc.captureSnapshot();
    await doc.destroy();
    const fixture = nativeFixture();
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
    try {
      await renderer.render({ ...request, snapshot });
    } finally {
      await renderer.destroy();
    }
    const textWorkingBytes =
      fixture.host.rasterExport._export_region.mock.calls[0]!.at(-1);
    expect(textWorkingBytes).toBeGreaterThan(DEFAULT_EXPORT_TEXT_WORKING_BYTES);
  });

  it('opts into a transparent PNG without changing the default JPEG bake', async () => {
    const fixture = createFixture();
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
    try {
      const png = [0x89, 0x50, 0x4e, 0x47];
      fixture.host.rasterExport.HEAPU8.set(png, 16);
      expect(
        await renderer.render({ ...request, format: 'png' }),
      ).toMatchObject({ mimeType: 'image/png', bytes: Uint8Array.from(png) });
      expect(fixture.host.rasterExport._export_region_png).toHaveBeenCalledWith(
        10,
        20,
        2,
        WORKSPACE_PREVIEW_WIDTH,
        WORKSPACE_PREVIEW_HEIGHT,
        1,
        DEFAULT_EXPORT_TEXT_WORKING_BYTES,
      );
      expect(fixture.host.rasterExport._export_region).not.toHaveBeenCalled();

      fixture.host.rasterExport.HEAPU8.set(JPEG_MAGIC, 16);
      expect(await renderer.render(request)).toMatchObject({
        mimeType: 'image/jpeg',
        bytes: Uint8Array.from(JPEG_MAGIC),
      });
      expect(fixture.host.rasterExport._export_region).toHaveBeenCalledOnce();
    } finally {
      await renderer.destroy();
    }
  });

  it('serializes concurrent jobs and continues after a failed job', async () => {
    let calls = 0;
    const fixture = createFixture({
      resolveViewport: vi.fn(() => {
        calls += 1;
        if (calls === 1) throw new Error('framing failed');
        return { x: 10, y: 20, scale: 2 };
      }),
    });
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    const first = renderer.render(request);
    const second = renderer.render(request);

    await expect(first).rejects.toThrow('framing failed');
    await expect(second).resolves.toEqual({
      bytes: new Uint8Array(JPEG_MAGIC),
      mimeType: 'image/jpeg',
    });
    expect(calls).toBe(2);
  });

  it('refuses to export onto a lost drawing context', async () => {
    const fixture = createFixture();
    fixture.host.isContextLost.mockReturnValue(true);
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render(request)).rejects.toThrow('context was lost');
    expect(fixture.host.rasterExport._export_region).not.toHaveBeenCalled();
  });

  it('reports an empty export buffer instead of publishing a truncated image', async () => {
    const fixture = createFixture();
    fixture.takeLen.value = 0;
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render(request)).rejects.toThrow(
      'produced an empty buffer',
    );
  });

  it('drives the budgeted bake to completion before publishing the frame', async () => {
    // A region bake is resumable: render-core reports Partial until its work is
    // spent. Publishing on the first step would ship a half-painted card.
    const fixture = createFixture();
    let remaining = 3;
    fixture.host.rasterExport._export_step.mockImplementation(() => {
      remaining -= 1;
      if (remaining === 0) fixture.completeQueued();
      return remaining > 0 ? 1 : 0;
    });
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render(request)).resolves.toEqual({
      bytes: new Uint8Array(JPEG_MAGIC),
      mimeType: 'image/jpeg',
    });
    expect(fixture.host.rasterExport._export_step).toHaveBeenCalledTimes(3);
    // The take is the cancel too: taking mid-job would drop the bake.
    expect(fixture.host.rasterExport._export_take).toHaveBeenCalledTimes(1);
  });

  it('cancels an aborted preview ticket exactly once without spending another step', async () => {
    const fixture = createFixture();
    fixture.host.rasterExport._export_step.mockReturnValue(1);
    // The only writer is the `schedule` callback below, and the compiler cannot
    // see that it ever runs, so a bare token stays narrowed to `null` at
    // every read here and `step?.()` becomes a call on `null`. Reading through a
    // function returns the declared union instead of a narrowing, and the
    // take-then-clear it wraps is what this test does twice anyway.
    const scheduled: { current: (() => void) | null } = { current: null };
    const takeScheduled = (): (() => void) | null => {
      const step = scheduled.current;
      scheduled.current = null;
      return step;
    };
    const channel = createRenderCoreExportChannel(
      fixture.host.rasterExport,
      () => undefined,
      {
        schedule(step) {
          scheduled.current ??= step;
        },
        dispose() {
          scheduled.current = null;
        },
      },
    );
    const hostLease = {
      acquire: vi.fn(async () => ({ host: fixture.host as never, channel })),
      releaseWhenIdle: vi.fn(),
      destroy: vi.fn(),
    };
    const controller = new AbortController();
    const pending = renderWorkspacePreviewJob({
      input: request,
      dependencies: fixture.dependencies,
      hostLease,
      signal: controller.signal,
    });

    await vi.waitFor(() =>
      expect(fixture.host.rasterExport._export_region).toHaveBeenCalledOnce(),
    );
    takeScheduled()?.();
    expect(fixture.host.rasterExport._export_step).toHaveBeenCalledOnce();

    controller.abort(new Error('preview superseded'));
    await expect(pending).rejects.toThrow('preview superseded');

    expect(fixture.host.rasterExport._export_cancel).toHaveBeenCalledOnce();
    expect(fixture.host.rasterExport._export_take).toHaveBeenCalledOnce();
    takeScheduled()?.();
    expect(fixture.host.rasterExport._export_step).toHaveBeenCalledOnce();
    channel.dispose();
  });

  it('preserves the canonical export-channel detail when the region ABI is unavailable', async () => {
    const fixture = createFixture();
    delete (
      fixture.host.rasterExport as Omit<
        typeof fixture.host.rasterExport,
        '_export_region'
      > & {
        _export_region?: unknown;
      }
    )._export_region;
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(renderer.render(request)).rejects.toThrow(
      'render-core region export is unavailable',
    );
  });

  it('abandons the bake in flight on destroy instead of stepping it out', async () => {
    const fixture = createFixture();
    // A bake with steps left to spend: each one a macrotask that a hidden tab
    // clamps to ~1 s. `destroy` must not wait them out while holding a WebGL
    // context and a WASM heap; addressed cancellation is O(1).
    fixture.host.rasterExport._export_step.mockReturnValue(1);
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    const pending = renderer.render(request);
    const steps = fixture.host.rasterExport._export_step;
    while (steps.mock.calls.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const stepsBeforeDestroy = steps.mock.calls.length;

    const destroyed = renderer.destroy();
    await expect(pending).rejects.toThrow('renderer is destroyed');
    await destroyed;

    expect(fixture.host.rasterExport._export_take).toHaveBeenCalledTimes(1);
    expect(fixture.host.teardown).toHaveBeenCalledOnce();
    // The abandoned steps are never spent: the teardown did not drain them, and
    // the macrotask that would have run the next one is gone.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(steps).toHaveBeenCalledTimes(stepsBeforeDestroy);
  });

  it('abandons a bake that only reaches the scheduler after destroy', async () => {
    // The OTHER teardown window: `destroy` runs while the bake is still in its
    // async set-up, so there is no pending step for it to abandon, the step
    // arrives afterwards. `ensureHost`'s warm path has no destroyed check (the
    // cold path does), so a warm context is what opens it, and it is the common
    // case: the dashboard bakes one card after another through one host.
    const fixture = createFixture();
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);
    await renderer.render(request);
    const stepsAfterWarmUp =
      fixture.host.rasterExport._export_step.mock.calls.length;

    // Hold the next bake inside its set-up, so `destroy` lands while it is past
    // the queue and short of the export: the window, pinned rather than raced.
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gated = vi.fn(async () => {
      await held;
      return { images: [], fonts: [] };
    });
    fixture.dependencies.collectResources = gated as never;
    // A bake with steps left to spend, so stepping it out would be visible.
    fixture.host.rasterExport._export_step.mockReturnValue(1);

    const pending = renderer.render(request);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gated).toHaveBeenCalledOnce();

    const destroyed = renderer.destroy();
    release();

    await expect(pending).rejects.toThrow('renderer is destroyed');
    await destroyed;

    expect(fixture.host.teardown).toHaveBeenCalledOnce();
    // Not one step was spent on the abandoned bake.
    expect(fixture.host.rasterExport._export_step).toHaveBeenCalledTimes(
      stepsAfterWarmUp,
    );
  });

  it('settles destroy while clone creation is permanently pending and disposes a late clone', async () => {
    const fixture = createFixture();
    let releaseClone!: (clone: typeof fixture.clone) => void;
    const pendingClone = new Promise<typeof fixture.clone>((resolve) => {
      releaseClone = resolve;
    });
    fixture.dependencies.createEphemeralFromSnapshot = vi.fn(
      () => pendingClone as never,
    );
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    const renderResult = renderer.render(request).then(
      () => 'rendered' as const,
      () => 'cancelled' as const,
    );
    await vi.waitFor(() =>
      expect(
        fixture.dependencies.createEphemeralFromSnapshot,
      ).toHaveBeenCalledOnce(),
    );

    let destroySettled = false;
    const destroyed = renderer.destroy().then(() => {
      destroySettled = true;
    });
    try {
      await vi.waitFor(() => expect(destroySettled).toBe(true));
      await expect(renderResult).resolves.toBe('cancelled');
    } finally {
      releaseClone(fixture.clone);
      await destroyed;
    }

    await vi.waitFor(() =>
      expect(fixture.clone.destroy).toHaveBeenCalledOnce(),
    );
    expect(fixture.dependencies.collectResources).not.toHaveBeenCalled();
  });

  it('settles destroy while resource collection is permanently pending', async () => {
    const fixture = createFixture();
    fixture.dependencies.collectResources = vi.fn(
      (): Promise<PreviewResources> => new Promise(() => undefined),
    );
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    const renderResult = renderer.render(request).then(
      () => 'rendered' as const,
      () => 'cancelled' as const,
    );
    await vi.waitFor(() =>
      expect(fixture.dependencies.collectResources).toHaveBeenCalledOnce(),
    );

    let destroySettled = false;
    const destroyed = renderer.destroy().then(() => {
      destroySettled = true;
    });

    await vi.waitFor(() => expect(destroySettled).toBe(true));
    await expect(renderResult).resolves.toBe('cancelled');
    await destroyed;
    expect(fixture.serializer.dispose).toHaveBeenCalledOnce();
    expect(fixture.clone.destroy).toHaveBeenCalledOnce();
    expect(fixture.dependencies.loadRenderCore).not.toHaveBeenCalled();
  });

  it('settles destroy while host loading is permanently pending and tears down a late host once', async () => {
    const fixture = createFixture();
    let releaseHost!: (host: typeof fixture.host) => void;
    const pendingHost = new Promise<typeof fixture.host>((resolve) => {
      releaseHost = resolve;
    });
    fixture.dependencies.loadRenderCore = vi.fn(() => pendingHost as never);
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    const renderResult = renderer.render(request).then(
      () => 'rendered' as const,
      () => 'cancelled' as const,
    );
    await vi.waitFor(() =>
      expect(fixture.dependencies.loadRenderCore).toHaveBeenCalledOnce(),
    );

    let destroySettled = false;
    const destroyed = renderer.destroy().then(() => {
      destroySettled = true;
    });

    await vi.waitFor(() => expect(destroySettled).toBe(true));
    await expect(renderResult).resolves.toBe('cancelled');
    await destroyed;
    expect(fixture.host.teardown).not.toHaveBeenCalled();

    releaseHost(fixture.host);

    await vi.waitFor(() =>
      expect(fixture.host.teardown).toHaveBeenCalledOnce(),
    );
    expect(fixture.host.applyDeltas).not.toHaveBeenCalled();
    expect(fixture.host.registerAsset).not.toHaveBeenCalled();
    expect(fixture.host.registerFont).not.toHaveBeenCalled();
    expect(fixture.host.rasterExport._export_region).not.toHaveBeenCalled();
    expect(fixture.host.rasterExport._export_step).not.toHaveBeenCalled();
    expect(fixture.host.rasterExport._export_take).not.toHaveBeenCalled();
  });

  it('rejects a request that does not match the card preset', async () => {
    const fixture = createFixture();
    const renderer = new WebWorkspacePreviewRenderer(fixture.dependencies);

    await expect(
      renderer.render({ ...request, width: WORKSPACE_PREVIEW_WIDTH + 1 }),
    ).rejects.toThrow(`${WORKSPACE_PREVIEW_WIDTH}×${WORKSPACE_PREVIEW_HEIGHT}`);
    expect(fixture.dependencies.loadRenderCore).not.toHaveBeenCalled();
  });
});

it('uses a borrowed live page without building or closing another workspace', async () => {
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'live-card',
    backend: 'yjs',
  });
  const f = createFixture();
  const renderer = new WebWorkspacePreviewRenderer(f.dependencies);
  try {
    await renderer.render({
      ...request,
      snapshot: {
        document: doc,
        revision: doc.getRevision(),
        workspaceId: doc.id,
      },
    });
    expect(f.dependencies.createEphemeralFromSnapshot).not.toHaveBeenCalled();
    expect(f.dependencies.collectResources).toHaveBeenCalledWith(
      doc,
      doc.getUserPages()[0],
    );
    expect(doc.isDestroyed).toBe(false);
  } finally {
    await renderer.destroy();
    await doc.destroy();
  }
});
