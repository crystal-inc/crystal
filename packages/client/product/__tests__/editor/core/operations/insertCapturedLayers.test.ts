import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitBoundsToViewport } from '@repo/engine/geometry';
import { WebImportLayerTreeSchema } from '@repo/api-contracts';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import { sha256 } from '@repo/shared';
import { WorkspaceDoc, type WorkspaceDocOptions } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { convertWebLayersToSourceIR } from '@repo/workspace/web-import';
import { localLibraryFixture } from '@test/features/workspace-runtime/_library';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { importCodeViews } from '@/features/editor/core/browser/importCodeViews';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  INSERT_FROM_BROWSER_LABEL,
  insertCapturedLayers,
} from '@/features/editor/core/operations/insertCapturedLayers';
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

async function openCanvasSession({
  workspaceId = crypto.randomUUID(),
  persisted = false,
  backend,
  storage,
}: {
  workspaceId?: string;
  persisted?: boolean;
  backend?: 'yjs' | 'compact';
  storage?: WorkspaceDocOptions['storage'];
} = {}) {
  const doc = await (persisted ? WorkspaceDoc : WorkspaceTesting).open({
    workspaceId,
    backend,
    storage,
  });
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

describe('importCodeViews', () => {
  const views = ['Orders', 'Pending', 'Return dialog'].map((name) => ({
    name,
    url: 'http://localhost:4173/orders',
    expect: { selector: 'main' },
  }));

  it('imports native vector exports without a browser host and preserves per-view warnings', async () => {
    const { session, graph } = await openCanvasSession();
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 120"><rect width="300" height="120" fill="#eee"/><text x="16" y="50">Pickup status</text></svg>';
    const results = await importCodeViews(
      [
        { name: 'Unavailable', error: 'No artifact was generated.' },
        {
          name: 'Pickup',
          artifact: { format: 'svg', content: svg },
          warnings: ['Text baseline estimated.'],
        },
      ],
      {},
      session,
      new AbortController().signal,
      'native-artifact',
    );
    expect(results).toEqual([
      {
        name: 'Unavailable',
        status: 'failed',
        reason: 'No artifact was generated.',
      },
      {
        name: 'Pickup',
        status: 'imported',
        rootIds: [expect.any(String)],
        warnings: ['Text baseline estimated.'],
      },
    ]);
    expect(graph.getNode(graph.getRootIds()[0]!)?.name).toBe('Pickup');
  });

  it('inserts and names each captured state, returning failures by view', async () => {
    const { session, graph } = await openCanvasSession();
    const captureImportView = vi
      .fn()
      .mockResolvedValue({
        ok: true,
        layerTree: TREE,
        warnings: [{ code: 'unavailable-asset' }],
      })
      .mockResolvedValueOnce({ ok: true, layerTree: TREE, warnings: [] })
      .mockResolvedValueOnce({
        ok: false,
        error: 'capture-failed',
        message: 'State did not appear.',
      });
    const results = await importCodeViews(
      views,
      { captureImportView },
      session,
      new AbortController().signal,
      'browser-views',
    );

    expect(results).toEqual([
      expect.objectContaining({
        name: 'Orders',
        status: 'imported',
        rootIds: [expect.any(String)],
      }),
      expect.objectContaining({
        name: 'Pending',
        status: 'failed',
        reason: 'State did not appear.',
      }),
      expect.objectContaining({
        name: 'Return dialog',
        status: 'imported',
        warnings: ['unavailable-asset'],
      }),
    ]);
    expect(graph.getRootIds().map((id) => graph.getNode(id)?.name)).toEqual([
      'Orders',
      'Return dialog',
    ]);
  });

  it('stops a cancelled capture before writing any layers', async () => {
    const { session, graph } = await openCanvasSession();
    const abort = new AbortController();
    const captureImportView = vi.fn().mockImplementation(async () => {
      abort.abort();
      return { ok: true, layerTree: TREE, warnings: [] };
    });
    await expect(
      importCodeViews(
        views,
        { captureImportView },
        session,
        abort.signal,
        'cancelled-import',
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(graph.getRootIds()).toHaveLength(0);
    expect(captureImportView).toHaveBeenCalledTimes(1);
  });

  it.each(['yjs', 'compact', 'native journal'] as const)(
    'replays an accepted %s import after reopening without capturing or inserting it again',
    async (backend) => {
      const library =
        backend === 'native journal' ? localLibraryFixture() : null;
      const options = library
        ? {
            persisted: true,
            workspaceId: library.ref.workspaceId,
            storage: library.storage.forDocument(library.ref.workspaceId),
          }
        : {
            persisted: true,
            backend:
              backend === 'compact' ? ('compact' as const) : ('yjs' as const),
          };
      const { session, doc } = await openCanvasSession(options);
      const captureImportView = vi.fn().mockResolvedValue({
        ok: true,
        layerTree: TREE,
        warnings: [],
      });
      const signal = new AbortController().signal;
      const operationId = 'lost-reply';
      const results = await importCodeViews(
        views,
        { captureImportView },
        session,
        signal,
        operationId,
      );
      await doc.destroy();

      const reopened = await openCanvasSession({
        ...options,
        workspaceId: doc.id,
      });
      expect(reopened.doc).not.toBe(doc);
      expect(
        reopened.doc.readOperationReceipt(
          `code-view-import:${sha256(operationId)}`,
        ),
      ).toEqual({
        requestDigest: sha256(JSON.stringify(views)),
        pageId: reopened.session.binding.getPage().id,
        views: Object.fromEntries(
          results.flatMap((result, index) =>
            result.status === 'imported' ? [[index, result.rootIds]] : [],
          ),
        ),
      });
      await expect(
        importCodeViews(
          views,
          { captureImportView },
          reopened.session,
          signal,
          operationId,
        ),
      ).resolves.toEqual(results);
      expect(reopened.graph.getRootIds()).toHaveLength(views.length);
      expect(captureImportView).toHaveBeenCalledTimes(views.length);
    },
  );

  it('rolls back the receipt with the native write so an identical request can retry', async () => {
    const library = localLibraryFixture();
    const { session, doc, graph } = await openCanvasSession({
      workspaceId: library.ref.workspaceId,
      persisted: true,
      storage: library.storage.forDocument(library.ref.workspaceId),
    });
    const operationId = 'failed-resource-preparation';
    const sourceFamily = 'Custom Source Sans';
    const captureImportView = vi.fn().mockResolvedValue({
      ok: true,
      layerTree: {
        ...TREE,
        root: {
          ...TREE.root,
          children: [
            {
              kind: 'text',
              name: 'Heading',
              rect: { x: 44, y: 74, width: 100, height: 20 },
              text: {
                characters: 'Heading',
                fontFamily: sourceFamily,
                fontSize: 16,
                color: { r: 0, g: 0, b: 0, a: 1 },
              },
            },
          ],
        },
        fonts: [
          {
            family: sourceFamily,
            weight: 400,
            italic: false,
            dataUrl: 'data:font/ttf;base64,AAEAAAcJ',
          },
        ],
      },
      warnings: [],
    });
    const execute = () =>
      importCodeViews(
        views.slice(0, 1),
        { captureImportView },
        session,
        new AbortController().signal,
        operationId,
      );
    doc.setPersistencePreparation({
      pending: () => false,
      async prepare() {
        throw new Error('Source font could not be registered.');
      },
    });
    await expect(execute()).resolves.toEqual([
      expect.objectContaining({
        status: 'failed',
        reason: expect.stringContaining('Source font could not be registered.'),
      }),
    ]);
    expect(graph.getRootIds()).toHaveLength(0);
    expect(doc.getFonts()).toHaveLength(0);
    expect(
      doc.readOperationReceipt(`code-view-import:${sha256(operationId)}`),
    ).toBeUndefined();
    doc.setPersistencePreparation(undefined);
    await doc.flushPersistence();
    await expect(execute()).resolves.toEqual([
      expect.objectContaining({ status: 'imported' }),
    ]);
    expect(graph.getRootIds()).toHaveLength(1);
    expect(captureImportView).toHaveBeenCalledTimes(2);
    expect(doc.getFonts()).toMatchObject([
      {
        family: expect.stringContaining(sourceFamily),
        bytes: new Uint8Array([0, 1, 0, 0, 7, 9]),
      },
    ]);
  });

  it('preserves accepted views across retries and ordinary Undo', async () => {
    const { session, doc, graph } = await openCanvasSession();
    const failure = new AbortController();
    const success = new AbortController();
    const capture = { ok: true, layerTree: TREE, warnings: [] };
    const captureImportView = vi
      .fn()
      .mockResolvedValue(capture)
      .mockResolvedValueOnce(capture)
      .mockImplementationOnce(async () => {
        failure.abort();
        return capture;
      });
    const browser = { captureImportView };
    await expect(
      importCodeViews(views, browser, session, failure.signal, 'interrupted'),
    ).rejects.toMatchObject({ name: 'AbortError' });
    const firstRoot = graph.getRootIds()[0];
    expect(firstRoot).toBeDefined();
    await doc.undo.undoAsync();
    expect(graph.getRootIds()).toHaveLength(0);

    const results = await importCodeViews(
      views,
      browser,
      session,
      success.signal,
      'interrupted',
    );
    expect(results[0]).toMatchObject({
      status: 'imported',
      rootIds: [firstRoot],
    });
    expect(graph.getRootIds()).toHaveLength(2);
    expect(captureImportView).toHaveBeenCalledTimes(4);
  });

  it('shares accepted roots between simultaneous deliveries of one import', async () => {
    const { session, graph } = await openCanvasSession();
    const captureImportView = vi.fn().mockResolvedValue({
      ok: true,
      layerTree: TREE,
      warnings: [],
    });
    const execute = () =>
      importCodeViews(
        views,
        { captureImportView },
        session,
        new AbortController().signal,
        'simultaneous-delivery',
      );
    const [first, second] = await Promise.all([execute(), execute()]);
    expect(second).toEqual(first);
    expect(first.map(({ status }) => status)).toEqual([
      'imported',
      'imported',
      'imported',
    ]);
    expect(graph.getRootIds()).toHaveLength(views.length);
    expect(captureImportView).toHaveBeenCalledTimes(views.length);
  });
});

describe('insertCapturedLayers', () => {
  it('inserts right of existing content as one undo step, selected and zoomed', async () => {
    const { session, doc, graph } = await openCanvasSession();
    await session.state.commit('seed', (scene) =>
      scene.addNode(
        createNode('rect', {
          transform: { x: 0, y: 0, width: 50, height: 50 },
        }),
      ),
    );
    const ports = session.binding.state;
    ports.viewportSize.getState().setSize(1000, 800);
    const visible = { x: 0, y: 0, width: 1000, height: 800 };
    ports.viewportSize.getState().setVisible(visible, visible);
    // The real animateTo drives requestAnimationFrame; capture the target it is handed.
    const animateTo = vi
      .spyOn(ports.viewport.getState(), 'animateTo')
      .mockImplementation(() => {});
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
    expect(animateTo).toHaveBeenCalledWith(
      fitBoundsToViewport(
        { x: 150, y: 0, width: 120, height: 40 },
        { width: 1000, height: 800 },
      ),
    );
    expect(doc.undo.peekUndoLabel()).toBe(INSERT_FROM_BROWSER_LABEL);
    expect(INSERT_FROM_BROWSER_LABEL).toBe('Insert from browser');
    doc.undo.undo();
    expect(graph.getNode(roots[0]!)).toBeUndefined();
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
});
