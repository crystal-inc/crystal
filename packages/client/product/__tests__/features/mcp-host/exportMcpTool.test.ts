import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McpToolResult } from '@repo/api-contracts/mcp-host/relay';
import { EXPORT_TOOL_LIMITS } from '@repo/api-contracts/mcp-host/editor-tools';
import type { produceExport } from '@/features/editor/core/operations/runExport';
import { createExportMcpTool } from '@/features/mcp-host/application/exportMcpTool';
import {
  addRect,
  callContext,
  openEditorToolFixture,
  type EditorToolFixture,
} from './_editorToolFixtures';

const text = (result: McpToolResult) =>
  result.content.map((entry) => ('text' in entry ? entry.text : '')).join('');

/** A stand-in for the render-core export: `size` bytes of PNG per node. */
function producing(size: number): typeof produceExport {
  return async ({ nodeId, setting }) => ({
    ok: true,
    data: {
      filename: `${nodeId}.${setting.format}`,
      mimeType: `image/${setting.format}`,
      bytes: new Uint8Array(size),
      report: { outcomes: [] } as never,
    },
  });
}

describe('export MCP tool', () => {
  let fixture: EditorToolFixture;
  beforeEach(async () => {
    fixture = await openEditorToolFixture();
    addRect(fixture.page, 'card', { x: 0, y: 0, width: 100, height: 80 });
  });
  afterEach(() => fixture.dispose());

  it('returns a PNG inline as an image and writes nothing to the document', async () => {
    const save = vi.fn();
    const tool = createExportMcpTool({
      document: fixture.doc,
      session: fixture.session,
      produce: producing(16),
      save,
    });
    const before = fixture.doc.getRevision();
    const result = await tool.execute(
      { nodeIds: ['card'], format: 'png' },
      callContext(),
    );
    expect(result.isError).toBeFalsy();
    expect(result.content.some((entry) => entry.type === 'image')).toBe(true);
    expect(save).not.toHaveBeenCalled();
    expect(fixture.doc.getRevision()).toBe(before);
  });

  it('returns a PDF like any export, as a file, bounded only by what one call carries', async () => {
    const save = vi.fn();
    const overImage = EXPORT_TOOL_LIMITS.maxImageBytes + 1;
    const tool = createExportMcpTool({
      document: fixture.doc,
      session: fixture.session,
      produce: producing(overImage),
      save,
    });

    const pdf = await tool.execute(
      { nodeIds: ['card'], format: 'pdf' },
      callContext(),
    );

    expect(pdf.content).toContainEqual({
      type: 'resource',
      resource: {
        uri: 'crystal-export://card.pdf',
        mimeType: 'application/pdf',
        blob: expect.any(String),
      },
    });
    expect(pdf.structuredContent).toMatchObject({
      files: [{ delivered: 'file', byteLength: overImage }],
    });
    expect(save).not.toHaveBeenCalled();
    // A PNG a model would see is held to the image bound.
    await expect(
      tool.execute({ nodeIds: ['card'], format: 'png' }, callContext()),
    ).rejects.toThrow(/^too-large:/);
  });

  it.each([
    ['png', EXPORT_TOOL_LIMITS.maxImageBytes + 1, 1],
    ['pdf', Math.ceil(EXPORT_TOOL_LIMITS.maxTotalBytes / 2) + 1, 2],
  ] as const)(
    'stops rendering when the next %s cannot be delivered',
    async (format, size, count) => {
      addRect(fixture.page, 'second', { x: 0, y: 100, width: 10, height: 10 });
      addRect(fixture.page, 'third', { x: 0, y: 200, width: 10, height: 10 });
      const produce = vi.fn(producing(size));
      const tool = createExportMcpTool({
        document: fixture.doc,
        session: fixture.session,
        produce,
      });

      await expect(
        tool.execute(
          { nodeIds: ['card', 'second', 'third'], format },
          callContext(),
        ),
      ).rejects.toThrow(/^too-large:/);
      expect(produce).toHaveBeenCalledTimes(count);
    },
  );

  it('passes on the export failure without suggesting a scale for text memory', async () => {
    const tool = createExportMcpTool({
      document: fixture.doc,
      session: fixture.session,
      produce: async () => ({
        ok: false,
        error: {
          code: 'export-resource-limit',
          message: 'PNG export exceeded its bytes limit',
        },
      }),
    });
    await expect(
      tool.execute({ nodeIds: ['card'], format: 'png' }, callContext()),
    ).rejects.toThrow(
      /^export-resource-limit: PNG export exceeded its bytes limit for card\.$/,
    );
  });

  it('names each element the file leaves out, with why', async () => {
    const tool = createExportMcpTool({
      document: fixture.doc,
      session: fixture.session,
      produce: async ({ nodeId, setting }) => ({
        ok: true,
        data: {
          filename: `${nodeId}.${setting.format}`,
          mimeType: `image/${setting.format}`,
          bytes: new Uint8Array(16),
          report: {
            outcomes: [
              {
                kind: 'omitted',
                nodeId: 'broken',
                reason: { code: 'unsupported-node', detail: 'bad line height' },
              },
            ],
          },
        },
      }),
    });

    const result = await tool.execute(
      { nodeIds: ['card'], format: 'png' },
      callContext(),
    );

    expect(result.structuredContent).toMatchObject({
      files: [
        {
          approximations: 1,
          omitted: [{ nodeId: 'broken', reason: 'bad line height' }],
        },
      ],
    });
  });

  it('names a node that is missing from the document', async () => {
    const tool = createExportMcpTool({
      document: fixture.doc,
      session: fixture.session,
      produce: producing(16),
    });
    const refused = await tool
      .execute({ nodeIds: ['nope'], format: 'png' }, callContext())
      .then(text, (error: Error) => error.message);
    expect(refused).toMatch(/^missing-node:/);
  });

  it('exports a node of a page the canvas does not show from that page, leaving the view as it is', async () => {
    const otherId = await fixture.doc.atomic('page', () =>
      fixture.doc.addPage('Other'),
    );
    const libraryId = await fixture.doc.atomic('library', () =>
      fixture.doc.ensureLibraryPage(),
    );
    addRect(fixture.doc.getPage(otherId)!, 'elsewhere', {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    addRect(fixture.doc.getPage(libraryId)!, 'component', {
      x: 0,
      y: 0,
      width: 10,
      height: 10,
    });
    const ports = fixture.session.binding.state;
    const camera = { ...ports.viewport.getState() };
    const produce = vi.fn(producing(16));
    const tool = createExportMcpTool({
      document: fixture.doc,
      session: fixture.session,
      produce,
    });

    await tool.execute(
      { nodeIds: ['card', 'elsewhere', 'component'], format: 'png' },
      callContext(),
    );

    const targets = produce.mock.calls.map(([input, canvas, options]) => ({
      nodeId: input.nodeId,
      canvas,
      graph: options?.page?.graph,
    }));
    expect(targets).toEqual([
      { nodeId: 'card', canvas: fixture.session, graph: undefined },
      {
        nodeId: 'elsewhere',
        canvas: undefined,
        graph: fixture.doc.getPage(otherId)!.sceneGraph,
      },
      {
        nodeId: 'component',
        canvas: undefined,
        graph: fixture.doc.getPage(libraryId)!.sceneGraph,
      },
    ]);
    expect(ports.page.getState().activePageId).toBe(fixture.page.id);
    expect(ports.viewport.getState()).toMatchObject({
      x: camera.x,
      y: camera.y,
      scale: camera.scale,
    });
  });
});
