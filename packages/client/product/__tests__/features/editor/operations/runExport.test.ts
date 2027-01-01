import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Mock the I/O boundaries so the flow runs headless (node env, no DOM): the
// host save seam and the toast. We assert the flow CALLED them with the right
// payload/filename, the never-silent + correct-bytes contract, not the DOM.
vi.mock('@/features/detached-render/renderDetached', () => ({
  detachedRenderDeps: vi.fn(),
  renderDetached: vi.fn(),
}));
vi.mock('@/platform/saveFile', () => ({ saveFile: vi.fn() }));
vi.mock('@repo/ui-kit/feedback/notify', () => ({ notify: vi.fn() }));

import { WorkspaceTesting } from '@repo/workspace/testing';
import { componentLayerId, LocalScene } from '@repo/engine/scene';
import { setCurrentLocalScene } from '@/features/editor/core/engine/currentLocalScene';
import { getDocumentPresence } from '@/features/editor/core/engine/presenceProvider';
import { createInstanceNode, createNode } from '@repo/engine/nodes';
import {
  createExportReportBuilder,
  exportError,
  exportOk,
  withinPixelBudget,
  type ExportResourceLimits,
  type ExportResult,
} from '@repo/engine/export';
import type { ExportNodeOptions } from '@repo/renderer';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import {
  publishEditorExportChannel,
  type RasterExportChannel,
} from '@/features/editor/core/engine/editorExportCapability';
import { wrapVariantInComponentSet } from '@/features/editor/core/operations/component-nodes/wrapVariantInComponentSet';
import { exportNodes } from '@/features/editor/core/operations/exportNodes';
import { renderDetached } from '@/features/detached-render/renderDetached';
import {
  produceExport,
  runExport,
} from '@/features/editor/core/operations/runExport';
import { DEFAULT_EXPORT_LIMITS } from '@/features/editor/core/operations/exportPolicy';
import { saveFile } from '@/platform/saveFile';
import { notify } from '@repo/ui-kit/feedback/notify';

const cleanups: Array<() => void> = [];

function publishChannel(channel: RasterExportChannel): void {
  cleanups.push(publishEditorExportChannel(channel));
}

/** A faithful raster {@link ExportResult} over `bytes`: raster bakes everything to
 *  pixels, so the report is empty (all-faithful). */
const okResult = (bytes: Uint8Array): ExportResult =>
  exportOk(bytes, createExportReportBuilder().build());

/**
 * A channel that ENFORCES the pixel budget using the engine's CANONICAL
 * {@link withinPixelBudget} predicate over whatever `bounds` + `limits` runExport
 * handed it, so an over-budget node only surfaces `resource-limit` when runExport
 * actually passes the default limits + the node's visual bounds through (the wiring
 * this task activates). Reusing the real predicate keeps the test in lockstep with
 * the shipping channel instead of re-implementing the ceiling.
 */
function budgetEnforcingChannel(bytes: Uint8Array) {
  const report = createExportReportBuilder().build();
  return {
    exportNode: vi.fn(
      (
        _nodeId: string,
        opts: {
          scale: number;
          format: 'png' | 'jpg' | 'pdf';
          contentsOnly?: boolean;
          bounds?: { width: number; height: number };
          limits?: ExportResourceLimits;
        },
      ): ExportResult => {
        if (
          opts.bounds &&
          !withinPixelBudget(
            {
              format: opts.format,
              scale: opts.scale,
              contentsOnly: true,
              transparentBackground: true,
              limits: opts.limits,
            },
            opts.bounds.width,
            opts.bounds.height,
          )
        ) {
          return exportError(
            { kind: 'resource-limit', limit: 'pixels' },
            report,
          );
        }
        return exportOk(bytes, report);
      },
    ),
  };
}

async function setup() {
  const doc = await WorkspaceTesting.open({
    workspaceId: `ws-${Math.random().toString(36).slice(2)}`,
  });
  setCurrentDoc(doc);
  const page = doc.getPages()[0]!;
  const detach = attachSceneGraph(page.sceneGraph);
  await doc.atomic('seed', () =>
    page.sceneGraph.addNode({
      ...createNode('rect', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      }),
      id: 'rect',
      name: 'Hero',
    }),
  );
  cleanups.push(() => {
    detach();
    setCurrentDoc(null);
    void doc.destroy();
  });
  return { graph: page.sceneGraph, doc };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(saveFile).mockResolvedValue('saved');
});
afterEach(() => {
  for (const fn of cleanups.splice(0)) fn();
});

describe('exportNodes', () => {
  const svg = { format: 'svg', scale: 1, suffix: '' } as const;

  it('stops asking to save after the first cancelled dialog', async () => {
    await setup();
    vi.mocked(saveFile)
      .mockResolvedValueOnce('saved')
      .mockResolvedValueOnce('cancelled');
    await exportNodes(
      ['-one', '-two', '-three'].map((suffix) => ({
        nodeId: 'rect',
        setting: { ...svg, suffix },
      })),
    );
    expect(vi.mocked(saveFile).mock.calls.map(([, name]) => name)).toEqual([
      'Hero-one.svg',
      'Hero-two.svg',
    ]);
  });

  it('says once why several layers cannot be exported', async () => {
    await setup();
    publishChannel({
      exportNode: vi.fn(() =>
        exportError(
          { kind: 'resource-limit', limit: 'sides' },
          createExportReportBuilder().build(),
        ),
      ),
    });
    await exportNodes(
      ['-one', '-two', '-three'].map((suffix) => ({
        nodeId: 'rect',
        setting: { format: 'jpg', scale: 1, suffix },
      })),
    );
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'JPG max size is 65,500 px',
      {
        severity: 'error',
      },
    );
  });

  it('keeps names from the click and skips a layer deleted during a save', async () => {
    const { doc, graph } = await setup();
    await doc.atomic('add', () =>
      graph.addNode({ ...createNode('rect'), id: 'later', name: 'Later' }),
    );
    vi.mocked(saveFile).mockImplementationOnce(async () => {
      await doc.atomic('edit', () => {
        graph.updateNode('rect', { name: 'Renamed' });
        graph.removeNode('later');
      });
      return 'saved';
    });

    await exportNodes([
      { nodeId: 'rect', setting: svg },
      { nodeId: 'later', setting: svg },
      { nodeId: 'rect', setting: { ...svg, suffix: '-second' } },
    ]);
    expect(vi.mocked(saveFile).mock.calls.map(([, name]) => name)).toEqual([
      'Hero.svg',
      'Hero-second.svg',
    ]);
  });

  it('exports later SVG and PNG files from the original page after a switch', async () => {
    const { doc } = await setup();
    const other = doc.getPage(doc.addPage('Other'))!.sceneGraph;
    vi.mocked(saveFile).mockImplementationOnce(async () => {
      cleanups.push(attachSceneGraph(other));
      return 'saved';
    });
    vi.mocked(renderDetached).mockResolvedValueOnce({
      op: 'export',
      ok: true,
      format: 'png',
      bytes: new Uint8Array([9]),
      report: createExportReportBuilder().build(),
    });
    await exportNodes([
      { nodeId: 'rect', setting: svg },
      { nodeId: 'rect', setting: { ...svg, suffix: '-second' } },
      { nodeId: 'rect', setting: { ...svg, format: 'png' } },
    ]);
    expect(vi.mocked(saveFile).mock.calls.map(([, name]) => name)).toEqual([
      'Hero.svg',
      'Hero-second.svg',
      'Hero.png',
    ]);
    expect(vi.mocked(renderDetached).mock.calls[0]?.[0]).toMatchObject({
      documentId: doc.id,
      rootId: 'rect',
      format: 'png',
    });
  });

  it('says so instead of saving what a page that is gone cannot show', async () => {
    const { doc, graph } = await setup();
    const box = { x: 0, y: 0, width: 24, height: 24, rotation: 0 };
    await doc.atomic('add a slice', () =>
      graph.addNode({
        ...createNode('slice', { transform: box }),
        id: 'slice',
        name: 'Crop',
      }),
    );
    const other = doc.getPage(doc.addPage('Other'))!.sceneGraph;
    vi.mocked(saveFile).mockImplementationOnce(async () => {
      cleanups.push(attachSceneGraph(other));
      return 'saved';
    });
    await exportNodes([
      { nodeId: 'rect', setting: svg },
      // Both show the layers behind them, which a render of the layer alone lacks.
      { nodeId: 'slice', setting: { ...svg, format: 'png' } },
      {
        nodeId: 'rect',
        setting: { ...svg, format: 'png', contentsOnly: false },
      },
      { nodeId: 'slice', setting: svg },
    ]);
    expect(renderDetached).not.toHaveBeenCalled();
    expect(vi.mocked(saveFile).mock.calls.map(([, name]) => name)).toEqual([
      'Hero.svg',
      'Crop.svg',
    ]);
    expect(notify).toHaveBeenCalledExactlyOnceWith('PNG export failed', {
      severity: 'error',
    });
  });

  it('never draws the layer of another page that has the same id', async () => {
    const doc = await WorkspaceTesting.open({
      workspaceId: 'repeated-ids',
      backend: 'yjs',
    });
    setCurrentDoc(doc);
    const first = doc.getPages()[0]!.sceneGraph;
    const source = doc.getPage(doc.addPage('Source'))!.sceneGraph;
    const other = doc.getPage(doc.addPage('Other'))!.sceneGraph;
    await doc.atomic('seed', () => {
      for (const [graph, name] of [
        [first, 'Wrong'],
        [source, 'Right'],
      ] as const)
        graph.addNode({ ...createNode('rect'), id: 'pick', name });
    });
    cleanups.push(attachSceneGraph(source), () => {
      setCurrentDoc(null);
      void doc.destroy();
    });
    vi.mocked(saveFile).mockImplementationOnce(async () => {
      cleanups.push(attachSceneGraph(other));
      return 'saved';
    });
    vi.mocked(renderDetached).mockResolvedValueOnce({
      op: 'export',
      ok: false,
      reason: 'empty-scope',
      detail: 'no such layer',
    });
    await exportNodes([
      { nodeId: 'pick', setting: svg },
      { nodeId: 'pick', setting: { ...svg, format: 'png' } },
    ]);
    const job = vi.mocked(renderDetached).mock.calls[0]?.[0];
    expect(job && 'crystal' in job && job.crystal).not.toContain('Wrong');
  });
});

describe('runExport', () => {
  it.each([
    ['png', 262_145, 1, 'Export is too large, try a smaller scale'],
    ['png', 32_768, 32_768, 'Export is too large, try a smaller scale'],
    ['jpg', 65_501, 1, 'JPG max size is 65,500 px'],
  ] as const)(
    'reports an oversized detached %s of %i by %i before rendering',
    async (format, width, height, message) => {
      const { doc, graph } = await setup();
      await doc.atomic('resize', () =>
        graph.updateComponent('rect', 'transform', { width, height }),
      );
      vi.mocked(renderDetached).mockResolvedValue({
        op: 'export',
        ok: false,
        reason: 'too-large',
        detail: 'render failed',
      });
      const result = await produceExport(
        { nodeId: 'rect', setting: { format, scale: 1, suffix: '' } },
        undefined,
        { page: { doc, graph } },
      );
      expect(result.error?.message).toBe(message);
      expect(renderDetached).not.toHaveBeenCalled();
    },
  );

  it('does not recommend scaling down when text exceeds working memory', async () => {
    await setup();
    publishChannel({
      exportNode: vi.fn(() =>
        exportError(
          { kind: 'resource-limit', limit: 'bytes' },
          createExportReportBuilder().build(),
        ),
      ),
    });
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '' },
    });
    expect(result.error?.message).toBe('PNG export exceeded its bytes limit');
    expect(notify).toHaveBeenCalledWith('PNG export failed', {
      severity: 'error',
    });
  });

  it('serializes SVG with the image MIME and ignores a legacy scale in the filename', async () => {
    await setup();
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(result.data?.svg).toContain('<svg');
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [data, filename, mime] = (saveFile as ReturnType<typeof vi.fn>).mock
      .calls[0]!;
    expect(String(data)).toContain('<svg');
    expect(filename).toBe('Hero.svg');
    expect(mime).toBe('image/svg+xml');

    const scaled = await runExport({
      nodeId: 'rect',
      setting: { format: 'svg', scale: 2, suffix: '-dark', contentsOnly: true },
    });
    expect(scaled.ok).toBe(true);
    expect(saveFile).toHaveBeenNthCalledWith(
      2,
      scaled.data?.svg,
      'Hero-dark.svg',
      'image/svg+xml',
    );
  });

  it('embeds the same overridden image and fill from instance, parent, and Slice roots', async () => {
    const { doc, graph } = await setup();
    const library = doc.getPage(doc.addPage('Components'))!.sceneGraph;
    const variant = createNode('frame');
    const set = wrapVariantInComponentSet(variant);
    const photoLayer = componentLayerId('photo');
    const fillLayer = componentLayerId('background');
    const photo = createNode('image', {
      image: { src: '', fit: 'fill' },
      componentLayer: { id: photoLayer },
    });
    const logo = createNode('image', {
      image: { src: 'library-logo', fit: 'fill' },
      componentLayer: { id: componentLayerId('logo') },
    });
    const rect = createNode('rect', { componentLayer: { id: fillLayer } });
    const instance = createInstanceNode({
      componentSetId: set.id,
      variantId: variant.id,
      transform: { ...variant.components.transform, x: 15, y: 20 },
    });
    instance.components.instanceOverrides = {
      properties: [
        {
          layerPath: [photoLayer],
          property: {
            kind: 'component-field',
            component: 'image',
            path: ['src'],
          },
          value: { kind: 'value', value: 'photo-override' },
        },
        {
          layerPath: [fillLayer],
          property: {
            kind: 'component-field',
            component: 'fills',
            path: ['fills'],
          },
          value: {
            kind: 'value',
            value: [
              {
                paint: {
                  type: 'image',
                  imageHash: 'fill-override',
                  scaleMode: 'fill',
                },
                visible: true,
                opacity: 1,
              },
            ],
          },
        },
      ],
    };
    const parent = createNode('frame');
    const slice = createNode('slice');
    const unrelated = createNode('image', {
      image: { src: 'unrelated', fit: 'fill' },
    });
    await doc.atomic('Place photo instance', () => {
      library.addNode(set);
      library.addNode(variant, set.id);
      library.addNode(photo, variant.id);
      library.addNode(rect, variant.id);
      library.addNode(logo, variant.id);
      graph.addNode(parent);
      graph.addNode(instance, parent.id);
      graph.addNode(slice);
      graph.addNode(unrelated);
      doc.addImage('photo-override', new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
      doc.addImage('library-logo', new TextEncoder().encode('GIF89a'));
      doc.addImage('fill-override', new Uint8Array([0xff, 0xd8, 0xff]));
    });

    const loads = vi.spyOn(doc, 'loadImage');
    for (const target of ['instance', 'parent', 'slice'] as const) {
      loads.mockClear();
      vi.mocked(saveFile).mockClear();
      const result = await runExport({
        nodeId: { parent, instance, slice }[target].id,
        setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: false },
      });
      expect(result.ok).toBe(true);
      expect(loads.mock.calls.flat().sort()).toEqual([
        'fill-override',
        'library-logo',
        'photo-override',
        ...(target === 'slice' ? ['unrelated'] : []),
      ]);
      expect(result.data?.svg).toContain(
        'href="data:image/png;base64,iVBORw=="',
      );
      expect(result.data?.svg).toContain('href="data:image/jpeg;base64,/9j/"');
      expect(result.data?.svg).toContain(
        'href="data:image/gif;base64,R0lGODlh"',
      );
      if (target === 'instance')
        expect(result.data?.svg).toContain('viewBox="0 0 100 100"');
      if (target === 'parent')
        expect(result.data?.svg).toContain('viewBox="0 0 115 120"');
      expect(saveFile).toHaveBeenCalledExactlyOnceWith(
        result.data?.svg,
        result.data?.filename,
        'image/svg+xml',
      );
    }
  });

  it('SVG → surfaces a typed traversal failure and never downloads an empty document', async () => {
    const { graph } = await setup();
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    // Canonical CRDT cycles now project to a valid rooted forest. Inject a
    // faulty graph read at the serializer boundary to exercise its typed failure.
    const childRead = vi
      .spyOn(graph, 'getChildIds')
      .mockImplementation((parentId) => (parentId === 'rect' ? ['rect'] : []));

    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });
    consoleError.mockRestore();
    childRead.mockRestore();

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('export-failed');
    expect(saveFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      expect.stringMatching(/SVG export failed/i),
      { severity: 'error' },
    );
  });

  it('sanitizes the complete user-controlled filename while retaining the extension', async () => {
    await setup();
    const result = await runExport({
      nodeId: 'rect',
      setting: {
        format: 'svg',
        scale: 1,
        suffix: '/../bad\\name\u0000',
        contentsOnly: true,
      },
    });
    expect(result.ok).toBe(true);
    const filename = result.data!.filename;
    expect(filename).toMatch(/\.svg$/);
    expect(filename).not.toMatch(/[\\/]/);
    expect(
      [...filename].every((character) => character.charCodeAt(0) >= 32),
    ).toBe(true);
    expect(filename).not.toContain('..');
  });

  it('bounds long complete filenames and replaces reserved/empty stems', async () => {
    const { graph } = await setup();
    const node = graph.getNode('rect')!;
    node.name = 'CON';
    const reserved = await runExport({
      nodeId: 'rect',
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });
    expect(reserved.ok).toBe(true);
    expect(reserved.data?.filename).toBe('export.svg');

    node.name = '🙂'.repeat(400);
    const long = await runExport({
      nodeId: 'rect',
      setting: {
        format: 'svg',
        scale: 1,
        suffix: 'y'.repeat(400),
        contentsOnly: true,
      },
    });
    expect(
      new TextEncoder().encode(long.data?.filename).length,
    ).toBeLessThanOrEqual(128);
    expect(long.data?.filename).toMatch(/\.svg$/);
  });

  it('converts serializer and raster-channel throws into OperationResult failures', async () => {
    await setup();
    publishChannel({
      exportNode: vi.fn(() => Promise.reject(new Error('channel gone'))),
    });
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '', contentsOnly: true },
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('export-failed');
    expect(notify).toHaveBeenCalledWith(
      expect.stringMatching(/export failed/i),
      { severity: 'error' },
    );
  });

  it('maps a bounded resource-limit result to ok:false + a never-silent notify (no download)', async () => {
    await setup();
    const emptyReport = createExportReportBuilder().build();
    publishChannel({
      exportNode: vi.fn(() =>
        exportError({ kind: 'resource-limit', limit: 'pixels' }, emptyReport),
      ),
    });
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 8, suffix: '', contentsOnly: true },
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('export-resource-limit');
    expect(saveFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      'Export is too large, try a smaller scale',
      { severity: 'error' },
    );
  });

  it('maps a cancelled result to ok:false with the export-cancelled code', async () => {
    await setup();
    const emptyReport = createExportReportBuilder().build();
    publishChannel({
      exportNode: vi.fn(() => exportError({ kind: 'cancelled' }, emptyReport)),
    });
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'jpg', scale: 1, suffix: '', contentsOnly: true },
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('export-cancelled');
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('writes typed PNG, JPG, and PDF bytes under the exact format filename and limits', async () => {
    await setup();
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 4, 5, 6]);
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);
    const encoded = { png, jpg, pdf };
    const exportNode = vi.fn((_id: string, opts: ExportNodeOptions) => {
      if (opts.format === 'rgba') throw new Error('Expected encoded output');
      return okResult(encoded[opts.format]);
    });
    publishChannel({ exportNode });

    for (const [format, scale, filename, mime, bytes] of [
      ['png', 2, 'Hero@2x.png', 'image/png', png],
      ['jpg', 1, 'Hero.jpg', 'image/jpeg', jpg],
      ['pdf', 1, 'Hero.pdf', 'application/pdf', pdf],
      ['pdf', 2, 'Hero.pdf', 'application/pdf', pdf],
    ] as const) {
      exportNode.mockClear();
      vi.mocked(saveFile).mockClear();
      const result = await runExport({
        nodeId: 'rect',
        setting: { format, scale, suffix: '', contentsOnly: true },
      });
      expect(exportNode).toHaveBeenCalledExactlyOnceWith(
        'rect',
        expect.objectContaining({ scale, format, contentsOnly: true }),
      );
      expect(result.ok, format).toBe(true);
      expect(result.data?.bytes).toBe(bytes);
      expect(saveFile).toHaveBeenCalledExactlyOnceWith(bytes, filename, mime);
      const options = exportNode.mock.calls[0]![1];
      if (format === 'png') {
        expect('bounds' in options ? options.bounds : undefined).toEqual({
          width: 100,
          height: 40,
        });
        expect(options.limits).toEqual(DEFAULT_EXPORT_LIMITS);
      }
      if (format === 'pdf') {
        expect(options.limits).toEqual({
          maxBytes: DEFAULT_EXPORT_LIMITS.maxBytes,
        });
        expect(
          'bounds' in options ? options.bounds : undefined,
        ).toBeUndefined();
      }
    }
  });

  it('PNG Slice → exports the transformed document region instead of a node subtree', async () => {
    const { graph, doc } = await setup();
    await doc.atomic('add slice', () =>
      graph.addNode({
        ...createNode('slice', {
          transform: {
            x: 10,
            y: 20,
            width: 120,
            height: 80,
            rotation: 90,
          },
        }),
        id: 'slice',
        name: 'Crop',
      }),
    );
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
    const exportNode = vi.fn(() => okResult(bytes));
    publishChannel({ exportNode });

    const result = await runExport({
      nodeId: 'slice',
      setting: { format: 'png', scale: 2, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(true);
    expect(exportNode).toHaveBeenCalledWith(
      'slice',
      expect.objectContaining({
        format: 'png',
        scale: 2,
        contentsOnly: false,
        bounds: { width: 120, height: 80 },
      }),
    );
  });

  it('refuses PNG and PDF without a renderer channel and reports each refusal', async () => {
    await setup();
    for (const format of ['png', 'pdf'] as const) {
      vi.mocked(notify).mockClear();
      const result = await runExport({
        nodeId: 'rect',
        setting: { format, scale: 1, suffix: '', contentsOnly: true },
      });
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe('renderer-unavailable');
      expect(saveFile).not.toHaveBeenCalled();
      expect(notify).toHaveBeenCalledTimes(1);
    }
  });

  it('returns ok:false when the host save fails instead of claiming the file was saved', async () => {
    await setup();
    publishChannel({
      exportNode: vi.fn(() => okResult(new Uint8Array([1, 2, 3]))),
    });
    vi.mocked(saveFile).mockResolvedValueOnce('failed');

    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '', contentsOnly: false },
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('save-failed');
  });

  it('PDF → maps a typed export failure to ok:false + a never-silent notify (no download)', async () => {
    await setup();
    const emptyReport = createExportReportBuilder().build();
    publishChannel({
      exportNode: vi.fn(() =>
        exportError({ kind: 'failed', detail: 'hidden root' }, emptyReport),
      ),
    });
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'pdf', scale: 1, suffix: '', contentsOnly: true },
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('pdf-failed');
    expect(saveFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      expect.stringMatching(/PDF export failed/i),
      { severity: 'error' },
    );
  });

  // --- Default export-resource-limit policy (Task 5.6b Part 1) --------------
  // The ExportChannel enforces ceilings (Task 5.2b), but runExport passed none, so
  // exports ran unbounded from the UI. These pin that runExport now applies the
  // DEFAULT policy + the node bounds, so an over-budget export surfaces the typed
  // `resource-limit` outcome and a normal export still succeeds within budget.

  it('applies the default pixel budget end-to-end before and after the canonical box grows', async () => {
    const { graph, doc } = await setup();
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]);
    publishChannel(budgetEnforcingChannel(bytes));
    const initial = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '', contentsOnly: true },
    });
    expect(initial.ok).toBe(true);
    expect(initial.data?.bytes).toBe(bytes);
    expect(saveFile).toHaveBeenCalledTimes(1);
    vi.mocked(saveFile).mockClear();
    vi.mocked(notify).mockClear();

    // Grow the node past the default device-pixel ceiling.
    await doc.atomic('resize', () =>
      graph.updateComponent('rect', 'transform', {
        width: 32_768,
        height: 32_768,
      }),
    );

    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '', contentsOnly: true },
    });

    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('export-resource-limit');
    expect(saveFile).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(
      'Export is too large, try a smaller scale',
      { severity: 'error' },
    );
  });

  it('gives a picture larger than one piece more time, and names what a JPG cannot hold', async () => {
    const { graph, doc } = await setup();
    const report = createExportReportBuilder().build();
    const exportNode = vi
      .fn(() => okResult(new Uint8Array([1])))
      .mockReturnValueOnce(okResult(new Uint8Array([1])))
      .mockReturnValueOnce(
        exportError({ kind: 'resource-limit', limit: 'sides' }, report),
      );
    publishChannel({ exportNode });
    await doc.atomic('resize', () =>
      graph.updateComponent('rect', 'transform', { width: 1440, height: 9000 }),
    );
    const run = (format: 'png' | 'jpg') =>
      runExport({
        nodeId: 'rect',
        setting: { format, scale: 2, suffix: '', contentsOnly: true },
      });

    await run('png');
    // 51.8 million pixels: four times what is painted in one piece.
    expect(exportNode).toHaveBeenLastCalledWith(
      'rect',
      expect.objectContaining({
        limits: expect.objectContaining({ maxMs: 120_000 }),
      }),
    );

    const refused = await run('jpg');
    expect(refused.error?.message).toBe('JPG max size is 65,500 px');
    expect(notify).toHaveBeenCalledWith(refused.error?.message, {
      severity: 'error',
    });
  });

  it('gives a PNG refused on one side the same advice as an oversized area', async () => {
    await setup();
    publishChannel({
      exportNode: vi.fn(() =>
        exportError(
          { kind: 'resource-limit', limit: 'sides' },
          createExportReportBuilder().build(),
        ),
      ),
    });
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '' },
    });
    expect(result.error?.message).toBe(
      'Export is too large, try a smaller scale',
    );
    expect(notify).toHaveBeenCalledWith(result.error?.message, {
      severity: 'error',
    });
  });

  it('a per-setting limits override wins over the default policy', async () => {
    await setup();
    const exportNode = vi.fn(() => okResult(new Uint8Array([1])));
    publishChannel({ exportNode });
    const override: ExportResourceLimits = {
      maxPixels: 1,
      maxBytes: 1,
      maxMs: 1,
    };

    await runExport({
      nodeId: 'rect',
      setting: {
        format: 'png',
        scale: 1,
        suffix: '',
        contentsOnly: true,
        limits: override,
      },
    });

    expect(exportNode).toHaveBeenCalledWith(
      'rect',
      expect.objectContaining({ limits: override }),
    );
  });
});

describe('runExport effective geometry', () => {
  it('serializes private dimensions and child placement without committing geometry', async () => {
    const { doc, graph } = await setup();
    graph.addNode({
      ...createNode('frame', {
        transform: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      }),
      id: 'frame',
    });
    graph.addNode(
      {
        ...createNode('rect', {
          transform: { x: 5, y: 6, width: 10, height: 10, rotation: 0 },
        }),
        id: 'child',
      },
      'frame',
    );
    const scene = new LocalScene(graph);
    const presence = getDocumentPresence(doc);
    setCurrentLocalScene(scene, presence);
    cleanups.unshift(() => setCurrentLocalScene(null, presence));
    const background = scene.forOwner('geometry', {
      role: 'derived-background',
    });
    background.replaceOverride('frame', {
      transform: { width: 153, height: 48 },
    });
    background.replaceOverride('child', { transform: { x: 25, y: 16 } });
    const result = await runExport({
      nodeId: 'frame',
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });
    expect(result.ok).toBe(true);
    expect(result.data?.svg).toContain('viewBox="0 0 153 48"');
    expect(result.data?.svg).toContain('matrix(1 0 0 1 25 16)');
    expect(graph.getNode('frame')!.components.transform).toMatchObject({
      width: 100,
      height: 40,
    });
    expect(graph.getNode('child')!.components.transform).toMatchObject({
      x: 5,
      y: 6,
    });
    graph.updateComponent('frame', 'transform', { width: 153 });
    background.replaceOverride('frame', { transform: { height: 48 } });
    const residual = await runExport({
      nodeId: 'frame',
      setting: { format: 'svg', scale: 1, suffix: '' },
    });
    expect(residual.data?.svg).toContain('viewBox="0 0 153 48"');
  });

  it('rejects raster allocation using private effective bounds', async () => {
    const { doc, graph } = await setup();
    const presence = getDocumentPresence(doc);
    const scene = new LocalScene(graph);
    setCurrentLocalScene(scene, presence);
    cleanups.unshift(() => setCurrentLocalScene(null, presence));
    scene
      .forOwner('geometry', { role: 'derived-background' })
      .overrideNode('rect', {
        transform: { width: 40_000, height: 40_000 },
      });
    publishChannel(budgetEnforcingChannel(new Uint8Array([1])));
    const result = await runExport({
      nodeId: 'rect',
      setting: { format: 'png', scale: 1, suffix: '' },
    });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('export-resource-limit');
    expect(saveFile).not.toHaveBeenCalled();
    expect(graph.getNode('rect')!.components.transform.width).toBe(100);
  });
});

it.each([false, true])(
  'records an export only within its consenting account lifetime (switch accounts: %s)',
  async (switchAccounts) => {
    await setup();
    const { AnalyticsOutbox } =
      await import('@/features/product-analytics/core/analyticsOutbox');
    const { createProductAnalytics, installProductAnalytics } =
      await import('@/features/product-analytics/core/productAnalytics');
    const analytics = createProductAnalytics({
      store: new AnalyticsOutbox({ name: crypto.randomUUID() }),
      endpoint: 'test',
      platform: 'macos',
      build: 'test',
      mode: 'local',
      authorizedAccount: () => null,
      send: vi.fn(),
    });
    const uninstall = installProductAnalytics(analytics);
    cleanups.push(uninstall);
    const consent = {
      accountGeneration: 1,
      deviceGeneration: 1,
      deviceId: crypto.randomUUID(),
      purposes: { product: true, replay: false, diagnostics: false },
    };
    await analytics.bindAccount('a', 'local');
    await analytics.setConsent(consent);
    let finish: (() => void) | undefined;
    vi.mocked(saveFile).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve('saved');
        }),
    );
    const exporting = runExport({
      nodeId: 'rect',
      setting: { format: 'svg', scale: 1, suffix: '', contentsOnly: true },
    });
    await vi.waitFor(() => expect(finish).toBeDefined());
    if (switchAccounts) {
      await analytics.bindAccount('b', 'hosted');
      await analytics.setConsent(consent);
    }
    finish!();
    expect((await exporting).ok).toBe(true);
    const events = (await analytics.snapshot()).events;
    if (switchAccounts) {
      expect(events).toEqual([]);
      await analytics.bindAccount('a');
      expect((await analytics.snapshot()).events).toEqual([]);
    } else {
      expect(events).toMatchObject([
        {
          storage: 'local',
          data: { type: 'output', kind: 'export', status: 'succeeded' },
        },
      ]);
    }
    await analytics.close();
  },
);
