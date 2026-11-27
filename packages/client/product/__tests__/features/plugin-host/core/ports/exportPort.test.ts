import { describe, expect, it } from 'vitest';
import { serializeNodeToSvg } from '@repo/engine/svg-export';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { useActivePageStore } from '@/features/editor/core/stores/activePage';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import { createNode } from '@repo/engine/nodes';
import { createStandaloneSceneGraph } from '@repo/engine/testing';
import { createExportReportBuilder, exportOk } from '@repo/engine/export';
import { publishEditorExportChannel } from '@/features/editor/core/engine/editorExportCapability';
import { createExportPort } from '@/features/plugin-host/core/ports/exportPort';

describe('createExportPort', () => {
  it('rejects a typed SVG traversal failure instead of returning an empty plugin export', async () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    graph.addNode(node);
    const port = createExportPort(
      {
        getPages: () => [{ id: 'page', sceneGraph: graph }],
        getUserPages: () => [{ id: 'page', sceneGraph: graph }],
        getPageBySceneGraph: (scene: unknown) =>
          scene === graph ? { id: 'page', sceneGraph: graph } : undefined,
      } as never,
      {
        dependencies: {
          getGraph: () => graph,
          serializeSvg: () => ({
            ok: false,
            svg: '',
            error: { kind: 'resource-limit', limit: 'time' },
            report: { outcomes: [] },
          }),
          createText: () => ({ getPositionedText: () => null }),
          getRasterChannel: () => null,
        },
      },
    );

    await expect(port.exportNode(node.id, { format: 'svg' })).rejects.toThrow(
      'plugin export: svg failed — resource-limit (time)',
    );
  });

  it('uses the published editor channel when no channel override is supplied', async () => {
    const graph = createStandaloneSceneGraph();
    const node = createNode('rect', {
      transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    });
    graph.addNode(node);
    const release = publishEditorExportChannel({
      exportNode: async () =>
        exportOk(
          new Uint8Array([4, 5, 6]),
          createExportReportBuilder().build(),
        ),
    });

    try {
      const port = createExportPort({
        getPages: () => [{ sceneGraph: graph }],
        getUserPages: () => [{ sceneGraph: graph }],
        getPageBySceneGraph: (scene: unknown) =>
          scene === graph ? { sceneGraph: graph } : undefined,
      } as never);

      await expect(
        port.exportNode(node.id, { format: 'png', scale: 1 }),
      ).resolves.toEqual(new Uint8Array([4, 5, 6]));
    } finally {
      release();
    }
  });

  it('routes raster exports through the active render channel with normalized quality', async () => {
    const calls: unknown[] = [];
    const graph = createStandaloneSceneGraph();
    graph.addNode(
      createNode('rect', {
        transform: { x: 10, y: 20, width: 120, height: 80, rotation: 0 },
      } as never),
    );
    const nodeId = [...graph.getAllNodes().keys()][0]!;
    const controller = new AbortController();
    const port = createExportPort({} as never, {
      signal: controller.signal,
      dependencies: {
        getGraph: () => graph,
        serializeSvg: () => ({
          ok: true,
          svg: '<svg/>',
          report: { outcomes: [] },
        }),
        createText: () => ({ getPositionedText: () => null }),
        getRasterChannel: () => ({
          exportNode: async (id, opts) => {
            calls.push({ id, opts });
            return exportOk(
              new Uint8Array([1, 2, 3]),
              createExportReportBuilder().build(),
            );
          },
        }),
      },
    });

    await expect(
      port.exportNode(nodeId, {
        format: 'jpg',
        scale: 2,
        quality: 0.8,
        contentsOnly: false,
      }),
    ).resolves.toEqual(new Uint8Array([1, 2, 3]));
    expect(calls).toEqual([
      {
        id: nodeId,
        opts: {
          format: 'jpg',
          scale: 2,
          quality: 80,
          contentsOnly: false,
          bounds: { width: 120, height: 80 },
          limits: {
            maxPixels: 16_777_216,
            maxBytes: 268_435_456,
            maxMs: 30_000,
          },
          signal: controller.signal,
        },
      },
    ]);
  });

  it('routes a Slice raster export as a transformed document crop region', async () => {
    const calls: unknown[] = [];
    const graph = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 10, y: 20, width: 120, height: 80, rotation: 90 },
    });
    graph.addNode(slice);
    const port = createExportPort({} as never, {
      dependencies: {
        getGraph: () => graph,
        serializeSvg: () => ({
          ok: true,
          svg: '<svg/>',
          report: { outcomes: [] },
        }),
        createText: () => ({ getPositionedText: () => null }),
        getRasterChannel: () => ({
          exportNode: async (id, opts) => {
            calls.push({ id, opts });
            return exportOk(
              new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
              createExportReportBuilder().build(),
            );
          },
        }),
      },
    });

    await port.exportNode(slice.id, {
      format: 'png',
      scale: 2,
      contentsOnly: true,
    });

    expect(calls).toEqual([
      {
        id: slice.id,
        opts: expect.objectContaining({
          format: 'png',
          scale: 2,
          contentsOnly: false,
          bounds: { width: 120, height: 80 },
        }),
      },
    ]);
  });

  it('routes a Slice PDF export through the same document-region semantics', async () => {
    const calls: unknown[] = [];
    const graph = createStandaloneSceneGraph();
    const slice = createNode('slice', {
      transform: { x: 10, y: 20, width: 120, height: 80, rotation: 90 },
    });
    graph.addNode(slice);
    const port = createExportPort({} as never, {
      dependencies: {
        getGraph: () => graph,
        serializeSvg: () => ({
          ok: true,
          svg: '<svg/>',
          report: { outcomes: [] },
        }),
        createText: () => ({ getPositionedText: () => null }),
        getRasterChannel: () => ({
          exportNode: async (id, opts) => {
            calls.push({ id, opts });
            return exportOk(
              new TextEncoder().encode('%PDF-1.7\n%%EOF'),
              createExportReportBuilder().build(),
            );
          },
        }),
      },
    });

    const bytes = await port.exportNode(slice.id, {
      format: 'pdf',
      contentsOnly: true,
    });

    expect(new TextDecoder().decode(bytes as Uint8Array)).toContain('%PDF-1.7');
    expect(calls).toEqual([
      {
        id: slice.id,
        opts: expect.objectContaining({
          format: 'pdf',
          contentsOnly: false,
        }),
      },
    ]);
  });
});

it('exports the captured document private geometry through SVG and raster preflight', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: `plugin-effective-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    }),
    id: 'rect',
  });
  const scene = new LocalScene(graph);
  const presence = getDocumentPresence(doc);
  setCurrentLocalScene(scene, presence);
  scene
    .forOwner('geometry', { role: 'derived-background' })
    .overrideNode('rect', { transform: { width: 153, height: 48 } });
  const bounds: unknown[] = [];
  const port = createExportPort(doc, {
    dependencies: {
      getRasterChannel: () => ({
        exportNode: async (_id, opts) => {
          bounds.push(opts.format === 'pdf' ? undefined : opts.bounds);
          return exportOk(
            new Uint8Array([1]),
            createExportReportBuilder().build(),
          );
        },
      }),
    },
  });
  try {
    expect(await port.exportNode('rect', { format: 'svg' })).toContain(
      'viewBox="0 0 153 48"',
    );
    await port.exportNode('rect', { format: 'png' });
    expect(bounds).toEqual([{ width: 153, height: 48 }]);
    expect(graph.getNode('rect')!.components.transform).toMatchObject({
      width: 100,
      height: 40,
    });
  } finally {
    setCurrentLocalScene(null, presence);
    await doc.destroy();
  }
});

it('keeps exports addressed to their document and captured page across absent, foreign and rebound canvases', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: `export-address-${crypto.randomUUID()}`,
  });
  const foreign = await WorkspaceTesting.open({
    workspaceId: `foreign-${crypto.randomUUID()}`,
  });
  const first = doc.getPages()[0]!;
  const second = doc.getPage(doc.addPage('Second'))!;
  const other = foreign.getPages()[0]!;
  for (const page of [first, second, other])
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      }),
      id: 'same-id',
    });
  const presence = getDocumentPresence(doc);
  const foreignPresence = getDocumentPresence(foreign);
  const foreignScene = new LocalScene(other.sceneGraph);
  foreignScene
    .forOwner('geometry', { role: 'derived-background' })
    .overrideNode('same-id', { transform: { width: 999 } });
  setCurrentLocalScene(foreignScene, foreignPresence);
  setCurrentDoc(foreign);
  useActivePageStore.setState({ activePageId: first.id });
  const port = createExportPort(doc);
  try {
    // No canvas for this doc: the foreground foreign preview must never leak.
    expect(await port.exportNode('same-id', { format: 'svg' })).toContain(
      'viewBox="0 0 100 40"',
    );
    setCurrentLocalScene(foreignScene, presence);
    expect(await port.exportNode('same-id', { format: 'svg' })).toContain(
      'viewBox="0 0 100 40"',
    );
    const scene = new LocalScene(first.sceneGraph);
    scene
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode('same-id', { transform: { width: 153, height: 48 } });
    setCurrentLocalScene(scene, presence);
    expect(await port.exportNode('same-id', { format: 'svg' })).toContain(
      'viewBox="0 0 153 48"',
    );
    useActivePageStore.setState({ activePageId: second.id });
    expect(await port.exportNode('same-id', { format: 'svg' })).toContain(
      'viewBox="0 0 100 40"',
    );
    setCurrentLocalScene(new LocalScene(second.sceneGraph), presence);
    useActivePageStore.setState({ activePageId: first.id });
    expect(await port.exportNode('same-id', { format: 'svg' })).toContain(
      'viewBox="0 0 100 40"',
    );
  } finally {
    setCurrentLocalScene(null, presence);
    setCurrentLocalScene(null, foreignPresence);
    setCurrentDoc(null);
    useActivePageStore.setState({ activePageId: null });
    await doc.destroy();
    await foreign.destroy();
  }
});

it('retains canonical SVG page identity and dependency overrides while normal drafts win', async () => {
  const doc = await WorkspaceTesting.open({
    workspaceId: `export-context-${crypto.randomUUID()}`,
  });
  const page = doc.getPages()[0]!;
  const graph = page.sceneGraph;
  graph.addNode({
    ...createNode('text', {
      transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    }),
    id: 'text',
  });
  const scene = new LocalScene(graph);
  scene
    .forOwner('geometry', { role: 'derived-background' })
    .overrideNode('text', { transform: { width: 153, height: 48 } });
  scene.forOwner('draft').overrideNode('text', { transform: { width: 210 } });
  const presence = getDocumentPresence(doc);
  setCurrentLocalScene(scene, presence);
  let capturedTextGraph: unknown;
  let graphReads = 0;
  const port = createExportPort(doc, {
    dependencies: {
      getGraph(capturedDoc) {
        expect(capturedDoc).toBe(doc);
        graphReads += 1;
        return graph;
      },
      createText(reader) {
        capturedTextGraph = reader;
        expect(reader.getNode('text')!.components.transform).toMatchObject({
          width: 210,
          height: 48,
        });
        return { getPositionedText: () => null };
      },
      serializeSvg(reader, id, opts) {
        expect(reader).toBe(capturedTextGraph);
        expect(opts?.scene).toEqual({
          pageId: page.id,
          components: doc.componentIndex,
        });
        return serializeNodeToSvg(reader, id, opts);
      },
    },
  });
  try {
    expect(await port.exportNode('text', { format: 'svg' })).toContain(
      'viewBox="0 0 210 48"',
    );
    expect(graphReads).toBe(1);
    expect(graph.getNode('text')!.components.transform).toMatchObject({
      width: 100,
      height: 40,
    });
  } finally {
    setCurrentLocalScene(null, presence);
    await doc.destroy();
  }
});
