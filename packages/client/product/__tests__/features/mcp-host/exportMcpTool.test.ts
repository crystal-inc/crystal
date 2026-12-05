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

  it('refuses an inline image over the byte limit and an inline PDF', async () => {
    const tool = createExportMcpTool({
      session: fixture.session,
      produce: producing(EXPORT_TOOL_LIMITS.maxImageBytes + 1),
    });
    await expect(
      tool.execute({ nodeIds: ['card'], format: 'png' }, callContext()),
    ).rejects.toThrow(/^too-large:/);
    await expect(
      tool.execute(
        { nodeIds: ['card'], format: 'pdf', destination: 'inline' },
        callContext(),
      ),
    ).rejects.toThrow(/^pdf-inline:/);
  });

  it('names a node that is missing from the document', async () => {
    const tool = createExportMcpTool({
      session: fixture.session,
      produce: producing(16),
    });
    const refused = await tool
      .execute({ nodeIds: ['nope'], format: 'png' }, callContext())
      .then(text, (error: Error) => error.message);
    expect(refused).toMatch(/^missing-node:/);
  });
});
