import { describe, expect, it } from 'vitest';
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
      { getPages: () => [{ id: 'page', sceneGraph: graph }] } as never,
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
