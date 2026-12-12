import { afterEach, expect, it, vi } from 'vitest';
import { createCacheScope } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import {
  workspaceDbName,
  type WorkspaceDoc,
  type WorkspaceSummary,
} from '@repo/workspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import type {
  JsonObject,
  McpExecutionPort,
  McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import { createLocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import {
  backgroundConnectionId,
  createBackgroundMcpFiles,
} from '@/features/mcp-host/application/backgroundMcpFiles';
import {
  catalogFileLibrary,
  openLibraryFile,
  type McpLibrary,
} from '@/features/mcp-host/application/mcpLibraryHost';
import {
  withMcpFiles,
  type DescribedTools,
} from '@/features/mcp-host/application/withMcpFiles';
import { fakeLocalAgentHost } from '../agent/local/_fakeLocalAgentHost';
import { bindLocalAgentTestDocument } from '../agent/local/_localAgentDocument';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../workspace-catalog/_fakeCatalog';

const origin = {
  kind: 'local' as const,
  accountId: fakeUserId,
  libraryId: 'library',
};
const connectionId = '7d4b1f8e-1111-4c2a-9a55-2b1f1f0c0a01';
const context = () => ({
  connectionId,
  signal: new AbortController().signal,
});
const READ = {
  name: 'read',
  description: 'Read the design.',
  inputJsonSchema: { type: 'object', properties: { ids: { type: 'array' } } },
  readOnly: true,
};
const NAVIGATE = {
  name: 'navigate',
  description: 'Drive the view.',
  inputJsonSchema: { type: 'object', properties: {} },
  readOnly: false,
};
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** The design tools as the on-device helper answers them, per file. */
function helperTools() {
  const { host } = fakeLocalAgentHost('unused');
  const requests: JsonObject[] = [];
  const rpc = host.fetch.getMockImplementation()!;
  host.fetch.mockImplementation(async (request: Request) => {
    if (!request.url.endsWith('/rpc/design-tools/execute')) return rpc(request);
    const body = (await request.clone().json()) as JsonObject;
    requests.push(body);
    if (body.action === 'describe')
      return Response.json({
        content: [],
        structuredContent: { tools: [READ], instructions: 'Design guide.' },
      });
    return Response.json({
      content: [{ type: 'text', text: 'done' }],
      structuredContent: {
        documentId: body.documentId as string,
        name: (body.name as string | undefined) ?? null,
      },
    } satisfies McpToolResult);
  });
  return { host, requests };
}

async function library(
  files: { id: string; name: string; updatedAt: number }[],
) {
  const fake = createFakeWorkspaceCatalog();
  for (const file of files)
    await fake.catalog.createWorkspace({
      id: file.id as never,
      name: file.name,
      location: { kind: 'draft', userId: fakeUserId },
      actorId: fakeUserId,
      at: file.updatedAt,
    });
  vi.mocked(fake.catalog.listWorkspaces).mockImplementation(async (query) =>
    query.kind === 'drafts'
      ? fake.workspaces.map((row): WorkspaceSummary => ({
          ...row,
          lastOpenedAt: null,
          thumbnail: null,
        }))
      : [],
  );
  const { host, requests } = helperTools();
  const agentDocuments = createLocalAgentDocuments();
  const docs = new Map<string, WorkspaceDoc>();
  const open = vi.fn<WorkspaceDocumentService['open']>(async (ref) => {
    const doc =
      docs.get(ref.workspaceId) ??
      bindLocalAgentTestDocument(
        await WorkspaceTesting.open({ workspaceId: ref.workspaceId }),
        fakeUserId,
        'library',
      );
    docs.set(ref.workspaceId, doc);
    const unregister = agentDocuments.register(doc, host);
    return {
      doc,
      ref,
      durability: 'disk',
      authority: undefined as never,
      close: vi.fn(async () => {
        await unregister();
      }),
    };
  });
  const documents = {
    reference: (workspaceId: string, from: unknown) => ({
      workspaceId,
      origin: from,
    }),
    open,
  } as unknown as WorkspaceDocumentService;
  const cache = createCacheScope();
  const value: McpLibrary = {
    origin,
    catalog: fake.catalog,
    identity: fake.identity,
    sessionId: 'session',
    documents,
    agent: host,
    principals: createHelperPrincipalLease({ agent: host }),
    agentDocuments,
    session: undefined as never,
    described: cache.slot<DescribedTools | null>(null),
    assertActive() {},
  };
  const background = createBackgroundMcpFiles({
    open: openLibraryFile(value),
    exportTool: (doc) => ({
      descriptor: undefined as never,
      execute: async () => ({
        content: [{ type: 'text', text: 'exported' }],
        structuredContent: { exported: doc.id },
      }),
    }),
  });
  cleanups.push(
    () => background.dispose(),
    () => cache.dispose(),
  );
  return { value, background, fake, requests, open, host, docs };
}

/** The open editor's own port: what a call without `fileId` reached before. */
function openEditor(fileId: string) {
  const calls: { name: string; input: JsonObject }[] = [];
  const base: McpExecutionPort = {
    async execute(name, input): Promise<McpToolResult> {
      calls.push({ name, input });
      if (name === '__describe')
        return {
          content: [],
          structuredContent: {
            tools: [READ, NAVIGATE],
            instructions: 'Design guide.',
          },
        };
      return { content: [], structuredContent: { editor: fileId } };
    },
    releaseConnection: vi.fn(async () => undefined),
  };
  return { base, calls };
}

it('works on the library with no file open: lists, creates without opening, and runs tools by fileId in the background', async () => {
  const lib = await library([
    { id: 'older', name: 'Older', updatedAt: 1_000 },
    { id: 'newer', name: 'Newer', updatedAt: 2_000 },
  ]);
  const port = withMcpFiles(undefined, {
    library: catalogFileLibrary(lib.value),
    background: lib.background,
    described: lib.value.described,
  });

  const listed = await port.execute('list_files', {}, context());
  expect(listed.structuredContent).toEqual({
    files: [
      {
        id: 'newer',
        name: 'Newer',
        updatedAt: new Date(2_000).toISOString(),
        open: false,
      },
      {
        id: 'older',
        name: 'Older',
        updatedAt: new Date(1_000).toISOString(),
        open: false,
      },
    ],
    truncated: false,
  });

  const created = await port.execute(
    'create_file',
    { name: 'Landing page' },
    context(),
  );
  const fileId = String(created.structuredContent?.fileId);
  cleanups.push(async () => {
    claimImportHandoff(fileId);
    indexedDB.deleteDatabase(workspaceDbName(fileId));
  });
  expect(created.structuredContent).toEqual({ fileId, name: 'Landing page' });
  expect(lib.fake.workspaces.map((file) => file.id)).toContain(fileId);
  // Created in the library, never opened for the user.
  expect(lib.open).not.toHaveBeenCalled();

  // A document tool needs a file when none is open.
  const unaddressed = await port.execute('read', {}, context());
  expect(unaddressed.isError).toBe(true);
  expect(JSON.stringify(unaddressed.content)).toContain('no-open-file');

  const read = await port.execute(
    'read',
    { fileId: 'older', ids: ['a'] },
    context(),
  );
  expect(read.isError).toBeFalsy();
  expect(read.structuredContent).toEqual({ documentId: 'older', name: 'read' });
  const call = lib.requests.find((request) => request.action === 'call')!;
  // The helper gets the file, its own tool session, the tool's arguments without `fileId`,
  // and no page or selection: nothing in the background reads or moves the user's view.
  expect(call).toMatchObject({
    documentId: 'older',
    connectionId: backgroundConnectionId(connectionId, 'older'),
    args: { ids: ['a'] },
    editorContext: { pageId: null, selectedIds: [] },
  });
  expect(call.connectionId).not.toBe(connectionId);

  const exported = await port.execute(
    'export',
    { fileId: 'newer', nodeIds: ['n'], format: 'png' },
    context(),
  );
  expect(exported.structuredContent).toEqual({ exported: 'newer' });

  const missing = await port.execute('read', { fileId: 'nope' }, context());
  expect(JSON.stringify(missing.content)).toContain('no-file');
});

it('describes the tools with no file open through the newest file, with fileId and the file tools, and offers no way to delete a file', async () => {
  const lib = await library([
    { id: 'older', name: 'Older', updatedAt: 1_000 },
    { id: 'newer', name: 'Newer', updatedAt: 2_000 },
  ]);
  const port = withMcpFiles(undefined, {
    library: catalogFileLibrary(lib.value),
    background: lib.background,
    described: lib.value.described,
  });
  const described = await port.execute('__describe', {}, context());
  expect(lib.requests).toContainEqual(
    expect.objectContaining({ action: 'describe', documentId: 'newer' }),
  );
  const tools = described.structuredContent!.tools as JsonObject[];
  const names = tools.map((tool) => tool.name);
  expect(names).toEqual(['read', 'export', 'list_files', 'create_file']);
  expect(names.some((name) => /delete|trash|remove/.test(String(name)))).toBe(
    false,
  );
  const read = tools.find((tool) => tool.name === 'read')!;
  expect(
    (read.inputJsonSchema as { properties: Record<string, unknown> })
      .properties,
  ).toHaveProperty('fileId');
  expect(described.structuredContent!.instructions).toContain('# Files');

  // Described once per account: the next listing opens nothing.
  lib.requests.length = 0;
  await port.execute('__describe', {}, context());
  expect(lib.requests).toEqual([]);
});

it('keeps a call without fileId meaning the open file, unchanged, and works on other files in the background', async () => {
  const lib = await library([
    { id: 'open', name: 'Open', updatedAt: 3_000 },
    { id: 'other', name: 'Other', updatedAt: 1_000 },
  ]);
  const editor = openEditor('open');
  const port = withMcpFiles(editor.base, {
    openFileId: 'open',
    library: catalogFileLibrary(lib.value),
    background: lib.background,
    described: lib.value.described,
  });

  await port.execute('read', { ids: ['a'] }, context());
  await port.execute('navigate', { pageId: 'p' }, context());
  // Exactly what the editor received before: same name, same arguments.
  expect(editor.calls).toEqual([
    { name: 'read', input: { ids: ['a'] } },
    { name: 'navigate', input: { pageId: 'p' } },
  ]);

  await port.execute('read', { fileId: 'open', ids: ['b'] }, context());
  expect(editor.calls.at(-1)).toEqual({ name: 'read', input: { ids: ['b'] } });

  const other = await port.execute('read', { fileId: 'other' }, context());
  expect(other.structuredContent).toEqual({
    documentId: 'other',
    name: 'read',
  });
  expect(editor.calls).toHaveLength(3);
  const refused = await port.execute(
    'navigate',
    { fileId: 'other' },
    context(),
  );
  expect(JSON.stringify(refused.content)).toContain('open-file-only');

  const listed = await port.execute('list_files', {}, context());
  expect(
    (listed.structuredContent!.files as { id: string; open: boolean }[]).map(
      (file) => [file.id, file.open],
    ),
  ).toEqual([
    ['open', true],
    ['other', false],
  ]);

  const described = await port.execute('__describe', {}, context());
  const names = (described.structuredContent!.tools as JsonObject[]).map(
    (tool) => tool.name,
  );
  expect(names).toEqual([
    'read',
    'navigate',
    'export',
    'list_files',
    'create_file',
  ]);
  const navigate = (described.structuredContent!.tools as JsonObject[]).find(
    (tool) => tool.name === 'navigate',
  )!;
  expect(
    (navigate.inputJsonSchema as { properties: Record<string, unknown> })
      .properties,
  ).not.toHaveProperty('fileId');

  // The connection ends: the open file's session and the background file's both end.
  await port.releaseConnection!(connectionId);
  expect(editor.base.releaseConnection).toHaveBeenCalledWith(connectionId);
  expect(lib.requests.at(-1)).toMatchObject({
    action: 'release',
    documentId: 'other',
    connectionId: backgroundConnectionId(connectionId, 'other'),
  });
});

it('keeps at most maxOpen idle files borrowed and gives every file back on dispose', async () => {
  const lib = await library([
    { id: 'a', name: 'A', updatedAt: 1 },
    { id: 'b', name: 'B', updatedAt: 2 },
    { id: 'c', name: 'C', updatedAt: 3 },
  ]);
  const background = createBackgroundMcpFiles({
    open: openLibraryFile(lib.value),
    maxOpen: 2,
  });
  for (const fileId of ['a', 'b', 'c'])
    await background.execute(fileId, 'read', {}, context());
  const closes = await Promise.all(
    lib.open.mock.results.map(async (result) => (await result.value).close),
  );
  await vi.waitFor(() => expect(closes[0]).toHaveBeenCalledOnce());
  expect(closes[1]).not.toHaveBeenCalled();
  expect(closes[2]).not.toHaveBeenCalled();
  await background.dispose();
  for (const close of closes) expect(close).toHaveBeenCalledOnce();
  const after = await background.execute('a', 'read', {}, context());
  expect(after.isError).toBe(true);
});
