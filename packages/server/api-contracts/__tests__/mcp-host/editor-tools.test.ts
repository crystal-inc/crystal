import { describe, expect, it } from 'vitest';
import {
  COMMENTS_TOOL,
  CREATE_FILE_TOOL,
  CreateFileInputSchema,
  LIST_FILES_TOOL,
  CommentsInputSchema,
  EXPORT_TOOL,
  ExportInputSchema,
  NAVIGATE_TOOL,
  NavigateInputSchema,
} from '../../src/mcp-host/editor-tools';

describe('editor-side MCP tool contracts', () => {
  it('publishes one JSON-safe catalog entry per tool', () => {
    const tools = [
      EXPORT_TOOL,
      NAVIGATE_TOOL,
      COMMENTS_TOOL,
      LIST_FILES_TOOL,
      CREATE_FILE_TOOL,
    ];
    expect(tools.map((tool) => tool.name)).toEqual([
      'export',
      'navigate',
      'comments',
      'list_files',
      'create_file',
    ]);
    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(40);
      expect(tool.inputJsonSchema.$schema).toBeUndefined();
      expect(JSON.parse(JSON.stringify(tool.inputJsonSchema))).toEqual(
        tool.inputJsonSchema,
      );
    }
    expect(EXPORT_TOOL.readOnly).toBe(true);
    expect(EXPORT_TOOL.description).not.toContain('4096×4096');
    expect(COMMENTS_TOOL.readOnly).toBe(false);
    expect(LIST_FILES_TOOL.readOnly).toBe(true);
    expect(CREATE_FILE_TOOL.readOnly).toBe(false);
  });

  it('create_file takes only an optional, bounded name', () => {
    expect(CreateFileInputSchema.parse({ name: '  Landing  ' })).toEqual({
      name: 'Landing',
    });
    expect(CreateFileInputSchema.safeParse({}).success).toBe(true);
    expect(
      CreateFileInputSchema.safeParse({ name: 'x'.repeat(201) }).success,
    ).toBe(false);
    expect(
      CreateFileInputSchema.safeParse({ name: 'A', location: 'trash' }).success,
    ).toBe(false);
  });

  it('export takes exactly one target kind and bounds it', () => {
    expect(
      ExportInputSchema.safeParse({ nodeIds: ['a'], format: 'png' }).success,
    ).toBe(true);
    expect(
      ExportInputSchema.safeParse({ pageId: 'p', format: 'pdf' }).success,
    ).toBe(true);
    expect(ExportInputSchema.safeParse({ format: 'png' }).success).toBe(false);
    expect(
      ExportInputSchema.safeParse({
        nodeIds: ['a'],
        pageId: 'p',
        format: 'png',
      }).success,
    ).toBe(false);
    expect(
      ExportInputSchema.safeParse({
        nodeIds: Array(17).fill('a'),
        format: 'png',
      }).success,
    ).toBe(false);
    expect(
      ExportInputSchema.safeParse({ nodeIds: ['a'], format: 'gif' }).success,
    ).toBe(false);
    expect(
      ExportInputSchema.safeParse({ nodeIds: ['a'], format: 'png', scale: 8 })
        .success,
    ).toBe(false);
  });

  it('navigate accepts named or explicit zoom targets', () => {
    expect(NavigateInputSchema.parse({})).toEqual({});
    expect(NavigateInputSchema.safeParse({ zoomTo: 'page' }).success).toBe(
      true,
    );
    expect(NavigateInputSchema.safeParse({ zoomTo: ['n'] }).success).toBe(true);
    expect(NavigateInputSchema.safeParse({ zoomTo: [] }).success).toBe(false);
    expect(NavigateInputSchema.safeParse({ select: [] }).success).toBe(true);
    expect(NavigateInputSchema.safeParse({ extra: 1 }).success).toBe(false);
  });

  it('comments trims bodies and refuses empty or oversized ones', () => {
    expect(
      CommentsInputSchema.parse({
        action: 'reply',
        threadId: 't',
        body: '  hi ',
      }),
    ).toEqual({ action: 'reply', threadId: 't', body: 'hi' });
    expect(
      CommentsInputSchema.safeParse({
        action: 'reply',
        threadId: 't',
        body: '   ',
      }).success,
    ).toBe(false);
    expect(
      CommentsInputSchema.safeParse({
        action: 'reply',
        threadId: 't',
        body: 'x'.repeat(4001),
      }).success,
    ).toBe(false);
  });
});
