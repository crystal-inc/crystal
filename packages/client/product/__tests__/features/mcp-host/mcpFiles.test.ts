import { afterEach, expect, it, vi } from 'vitest';
import { createCacheScope } from '@repo/shared';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { selectRecentWorkspaces } from '@repo/workspace/catalog';
import {
  workspaceDbName,
  type WorkspaceDoc,
  type WorkspaceSummary,
  type WorkspaceVisit,
} from '@repo/workspace';
import { claimImportHandoff } from '@repo/workspace/operations';
import {
  isJsonObject,
  type JsonObject,
  type McpExecutionPort,
  type McpToolResult,
} from '@repo/api-contracts/mcp-host/relay';
import { createLocalAgentDocuments } from '@/features/agent/local/localAgentDocuments';
import { createHelperPrincipalLease } from '@/features/agent/local/helperPrincipalLease';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import type { LocalAgentHost } from '@/platform';
import { backgroundConnectionId } from '@/features/mcp-host/application/backgroundMcpFiles';
import {
  createMcpLibrary,
  startMcpAppHostSession,
  type McpLibrary,
} from '@/features/mcp-host/application/mcpLibraryHost';
import { createMcpHostOwner } from '@/features/mcp-host/application/mcpHostOwner';
import {
  withMcpFiles,
  type DescribedTools,
} from '@/features/mcp-host/application/withMcpFiles';
import { signedInProductAuth } from '../auth/_testProductRuntime';

type HostOptions = Parameters<
  typeof import('@/features/mcp-host/application/startHostSession').startHostSession
>[0];
const relay = vi.hoisted(() => ({
  sessions: [] as {
    options: HostOptions;
    close: ReturnType<typeof vi.fn>;
    toolsChanged: ReturnType<typeof vi.fn>;
  }[],
}));
// The relay is the I/O boundary: a started host session is recorded, never connected.
vi.mock('@/features/mcp-host/application/startHostSession', () => ({
  startHostSession: (options: HostOptions) => {
    const close = vi.fn();
    const toolsChanged = vi.fn();
    relay.sessions.push({ options, close, toolsChanged });
    return Object.assign(close, { toolsChanged });
  },
}));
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
  relay.sessions.length = 0;
});

/** The design tools as the on-device helper answers them, per file. */
function helperTools() {
  const { host } = fakeLocalAgentHost('unused');
  const requests: JsonObject[] = [];
  /** Set to hold the next call until it resolves. */
  const gate: { next?: Promise<void> } = {};
  const rpc = host.fetch.getMockImplementation()!;
  host.fetch.mockImplementation(async (request: Request) => {
    if (!request.url.endsWith('/rpc/design-tools/execute')) return rpc(request);
    const body = (await request.clone().json()) as JsonObject;
    requests.push(body);
    if (body.action === 'call' && gate.next) {
      const held = gate.next;
      delete gate.next;
      await held;
    }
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
  return { host, requests, gate };
}

async function library(
  files: { id: string; name: string; updatedAt: number }[],
  options: { maxOpen?: number } = {},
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
  // Visits are kept as the catalog keeps them, and Recent is the catalog's own selection.
  const visits: WorkspaceVisit[] = [];
  vi.mocked(fake.catalog.recordVisit).mockImplementation(
    async (workspaceId, userId, lastOpenedAt) => {
      visits.push({ workspaceId, userId, lastOpenedAt });
    },
  );
  vi.mocked(fake.catalog.listWorkspaces).mockImplementation(async (query) =>
    query.kind === 'drafts'
      ? fake.workspaces.map((row): WorkspaceSummary => ({
          ...row,
          lastOpenedAt: null,
          thumbnail: null,
        }))
      : query.kind === 'recent'
        ? selectRecentWorkspaces(fake.workspaces, visits, query)
        : [],
  );
  // The local catalog's own markEdited is tested in @repo/workspace; this one records it.
  fake.catalog.markEdited = vi.fn(async (id, actorId, at) => {
    const row = fake.workspaces.find((workspace) => workspace.id === id)!;
    if (at > row.updatedAt)
      Object.assign(row, { updatedAt: at, updatedBy: actorId });
  });
  const { host, requests, gate } = helperTools();
  // The shell keeps one handler for the helper's editor requests: a second registration
  // replaces the first, and releasing removes only the current one.
  type Answer = Parameters<LocalAgentHost['handleEditorRequests']>[0];
  const editorRequests: { current: Answer | null } = { current: null };
  host.handleEditorRequests.mockImplementation((handler) => {
    editorRequests.current = handler;
    return () => {
      if (editorRequests.current === handler) editorRequests.current = null;
    };
  });
  // As in the app, the library's files are offered on the account's leased host, which
  // wraps the shell's own and shares its one handler.
  const leased = {
    ...host,
    handleEditorRequests: (handler: Answer) =>
      host.handleEditorRequests((request, signal, observe) =>
        handler(request, signal, observe),
      ),
  } satisfies LocalAgentHost;
  const answered: string[] = [];
  const agentDocuments = createLocalAgentDocuments({
    editorRequestHandler: (findDocument) => async (request) => {
      answered.push(findDocument(request.documentId)?.id ?? 'none');
      return {
        op: 'geometry',
        boxes: [],
        textExtents: [],
        substitutedFontIds: [],
        diagnostics: [],
      };
    },
  });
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
    const unregister = agentDocuments.register(doc, leased);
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
    localAgent: leased,
  } as unknown as WorkspaceDocumentService;
  const cache = createCacheScope();
  const shown: string[] = [];
  const value: McpLibrary = createMcpLibrary(
    {
      origin,
      catalog: fake.catalog,
      identity: fake.identity,
      sessionId: 'session',
      documents,
      agent: host,
      principals: createHelperPrincipalLease({ agent: host }),
      agentDocuments,
      session: {
        relayOrigin: 'http://relay.test',
        authorization: {
          kind: 'local',
          scope: {
            userId: fakeUserId,
            sessionId: 'session',
            libraryId: 'library',
          },
          authorize: vi.fn(),
        },
        session: signedInProductAuth().session,
      },
      described: cache.slot<DescribedTools | null>(null),
      showFile: (fileId) => shown.push(fileId),
      assertActive() {},
    },
    {
      ...options,
      exportTool: (doc) => ({
        descriptor: undefined as never,
        execute: async () => ({
          content: [{ type: 'text', text: 'exported' }],
          structuredContent: { exported: doc.id },
        }),
      }),
    },
  );
  cleanups.push(
    () => value.dispose(),
    () => cache.dispose(),
  );
  const port = (base?: McpExecutionPort, openFileId?: string) =>
    withMcpFiles(base, {
      ...(openFileId ? { openFileId } : {}),
      library: value.files,
      background: value.background,
      described: value.described,
      describeWithoutFile: value.describeTools,
      callWithoutFile: value.callWithoutFile,
    });
  /** Asks the editor what the agent asks of it (a look) through the shell's one handler. */
  const askEditor = async (documentId: string) => {
    const handler = editorRequests.current;
    if (!handler) return 'the editor is not answering agent requests';
    await handler(
      {
        op: 'geometry',
        documentId,
        libraryId: 'library',
      } as Parameters<Answer>[0],
      new AbortController().signal,
    );
    return answered.at(-1);
  };
  return {
    value,
    port,
    fake,
    requests,
    gate,
    open,
    host,
    docs,
    askEditor,
    shown,
  };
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
  const port = lib.port();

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

it('answers guide with no file open and no fileId, through a blank document, opening none of the user’s files', async () => {
  const lib = await library([{ id: 'older', name: 'Older', updatedAt: 1_000 }]);
  const guide = await lib
    .port()
    .execute('guide', { topic: 'crystal/format' }, context());
  expect(guide.isError).toBeFalsy();
  expect(lib.open).not.toHaveBeenCalled();
  const [request] = lib.requests;
  expect(request).toMatchObject({
    action: 'call',
    name: 'guide',
    args: { topic: 'crystal/format' },
  });
  expect(request!.documentId).not.toBe('older');
  expect(lib.host.closeDocument).toHaveBeenCalledWith(
    request!.documentId,
    'library',
  );
});

it('keeps answering the agent’s looks at a background file while and after guide answers with no file open', async () => {
  const lib = await library([{ id: 'older', name: 'Older', updatedAt: 1_000 }]);
  const port = lib.port();
  await port.execute('read', { fileId: 'older' }, context());
  expect(await lib.askEditor('older')).toBe('older');

  let open!: () => void;
  lib.gate.next = new Promise((resolve) => (open = resolve));
  const guide = port.execute('guide', { topic: 'crystal/format' }, context());
  await vi.waitFor(() =>
    expect(lib.requests.at(-1)).toMatchObject({ name: 'guide' }),
  );
  // The blank document guide answers through is held now, beside the background file.
  expect(await lib.askEditor('older')).toBe('older');
  open();
  expect((await guide).isError).toBeFalsy();
  expect(await lib.askEditor('older')).toBe('older');
});

it('describes the tools with no file open without opening any of the user’s files, with fileId and the file tools, and offers no way to delete a file', async () => {
  const lib = await library([
    { id: 'older', name: 'Older', updatedAt: 1_000 },
    { id: 'newer', name: 'Newer', updatedAt: 2_000 },
  ]);
  const port = lib.port();
  const described = await port.execute('__describe', {}, context());
  // Described through a blank document of its own: no user file is borrowed or mirrored.
  expect(lib.open).not.toHaveBeenCalled();
  const [request] = lib.requests;
  expect(request).toMatchObject({ action: 'describe' });
  expect(['older', 'newer']).not.toContain(request!.documentId);
  expect(
    lib.host.openDocument.mock.calls.map(
      (call) => (call as unknown[])[0] as string,
    ),
  ).toEqual([request!.documentId]);
  expect(lib.host.closeDocument).toHaveBeenCalledWith(
    request!.documentId,
    'library',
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
  const port = lib.port(editor.base, 'open');
  // An agent lists the tools first; reads then leave files' modified time alone.
  await port.execute('__describe', {}, context());
  editor.calls.length = 0;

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
  const lib = await library(
    [
      { id: 'a', name: 'A', updatedAt: 1 },
      { id: 'b', name: 'B', updatedAt: 2 },
      { id: 'c', name: 'C', updatedAt: 3 },
    ],
    { maxOpen: 2 },
  );
  const background = lib.value.background;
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

it('moves a file’s modified time when the agent writes to it in the background, not when it reads it', async () => {
  const lib = await library([
    { id: 'recent', name: 'Recent', updatedAt: 5_000 },
    { id: 'worked', name: 'Worked', updatedAt: 1_000 },
  ]);
  const port = lib.port();
  await port.execute('__describe', {}, context());
  const order = async () =>
    (
      (await port.execute('list_files', {}, context())).structuredContent!
        .files as { id: string }[]
    ).map((file) => file.id);
  await port.execute('read', { fileId: 'worked' }, context());
  expect(await order()).toEqual(['recent', 'worked']);
  const edited = await port.execute(
    'edit',
    { fileId: 'worked', ops: [] },
    context(),
  );
  expect(edited.isError).toBeFalsy();
  await vi.waitFor(async () =>
    expect(await order()).toEqual(['worked', 'recent']),
  );
  expect(lib.fake.catalog.markEdited).toHaveBeenCalledExactlyOnceWith(
    'worked',
    fakeUserId,
    expect.any(Number),
  );
});

it('puts a file the agent creates or writes in the background in the user’s Recents, not one it only reads', async () => {
  const lib = await library([
    { id: 'opened', name: 'Opened', updatedAt: 1_000 },
    { id: 'read', name: 'Read', updatedAt: 2_000 },
    { id: 'worked', name: 'Worked', updatedAt: 3_000 },
  ]);
  await lib.fake.catalog.recordVisit('opened' as never, fakeUserId, 1);
  const port = lib.port();
  await port.execute('__describe', {}, context());
  const recents = async () =>
    (
      await lib.fake.catalog.listWorkspaces({
        kind: 'recent',
        teamId: null,
        userId: fakeUserId,
      })
    ).map((file) => file.id);
  expect(await recents()).toEqual(['opened']);

  const created = await port.execute(
    'create_file',
    { name: 'Agent draft' },
    context(),
  );
  const fileId = String(created.structuredContent?.fileId);
  cleanups.push(async () => {
    claimImportHandoff(fileId);
    indexedDB.deleteDatabase(workspaceDbName(fileId));
  });
  expect(await recents()).toEqual([fileId, 'opened']);

  await port.execute('read', { fileId: 'read' }, context());
  await port.execute('edit', { fileId: 'worked', ops: [] }, context());
  await vi.waitFor(async () =>
    expect(await recents()).toEqual(['worked', fileId, 'opened']),
  );
  // Nothing was opened for the user.
  expect(lib.open.mock.calls.map(([ref]) => ref.workspaceId)).not.toContain(
    fileId,
  );
});

it('keeps an agent working on a file while the user opens and closes another: one host, the same session, a write in flight lands once', async () => {
  const lib = await library([
    { id: 'x', name: 'X', updatedAt: 1_000 },
    { id: 'y', name: 'Y', updatedAt: 2_000 },
  ]);
  const owner = createMcpHostOwner<McpLibrary>(startMcpAppHostSession);
  cleanups.push(() => owner.close());
  owner.provideLibrary(lib.value);
  expect(relay.sessions).toHaveLength(1);
  const host = relay.sessions[0]!;
  const call = (name: string, input: JsonObject) =>
    host.options.execution.execute(name, input, context());
  const edits = () =>
    lib.requests.filter(
      (request) => request.action === 'call' && request.name === 'edit',
    );
  await call('__describe', {});
  expect((await call('read', { fileId: 'x' })).isError).toBeFalsy();

  // A write on X is in flight when the user opens Y.
  let release!: () => void;
  lib.gate.next = new Promise<void>((resolve) => {
    release = resolve;
  });
  const inFlight = call('edit', { fileId: 'x', ops: [] });
  await vi.waitFor(() => expect(edits()).toHaveLength(1));
  const editor = openEditor('y');
  const withdraw = owner.contribute({
    openFileId: 'y',
    session: { ...lib.value.session, execution: editor.base },
  });
  // Same host: nothing reconnects, agents are told the tools changed.
  expect(relay.sessions).toHaveLength(1);
  expect(host.close).not.toHaveBeenCalled();
  expect(host.toolsChanged).toHaveBeenCalledOnce();
  await call('read', { ids: ['a'] });
  expect(editor.calls.at(-1)).toEqual({ name: 'read', input: { ids: ['a'] } });

  // The user closes Y.
  withdraw();
  expect(relay.sessions).toHaveLength(1);
  expect(host.close).not.toHaveBeenCalled();
  expect(host.toolsChanged).toHaveBeenCalledTimes(2);

  release();
  expect((await inFlight).isError).toBeFalsy();
  expect(edits()).toHaveLength(1);

  // X was never given back: the agent's next calls on it go on in the same tool session.
  expect((await call('read', { fileId: 'x' })).isError).toBeFalsy();
  expect(lib.open).toHaveBeenCalledOnce();
  expect(
    new Set(
      lib.requests
        .filter((request) => request.documentId === 'x')
        .map((request) => request.connectionId),
    ),
  ).toEqual(new Set([backgroundConnectionId(connectionId, 'x')]));
  expect(
    lib.requests.some(
      (request) => request.action === 'release' && request.documentId === 'x',
    ),
  ).toBe(false);
});

it('advertises fileId on every document tool that takes it, whatever shape its input schema has, with a file open and without', async () => {
  const object = (properties: JsonObject) => ({
    type: 'object',
    properties,
    additionalProperties: false,
  });
  // The shapes the executor's document tools come in: plain, a list of op unions, no listed
  // property at all, and a union at the top.
  const documentTools = [
    READ,
    {
      name: 'edit',
      description: 'Change the document.',
      inputJsonSchema: {
        ...object({
          ops: {
            type: 'array',
            items: {
              oneOf: [
                object({ op: { const: 'insert' } }),
                object({ op: { const: 'set' } }),
              ],
            },
          },
        }),
        required: ['ops'],
      },
      readOnly: false,
    },
    {
      name: 'complete_node_work',
      description: 'Finish.',
      inputJsonSchema: { type: 'object', additionalProperties: false },
      readOnly: false,
    },
    {
      name: 'assets',
      description: 'Assets.',
      inputJsonSchema: {
        anyOf: [
          object({ ids: { type: 'array' } }),
          object({ types: { type: 'array' } }),
        ],
      },
      readOnly: true,
    },
  ];
  const openFileOnly = [NAVIGATE, { ...NAVIGATE, name: 'comments' }];
  const lib = await library([{ id: 'open', name: 'Open', updatedAt: 1 }]);
  const base: McpExecutionPort = {
    async execute(): Promise<McpToolResult> {
      return {
        content: [],
        structuredContent: {
          tools: [...documentTools, ...openFileOnly] as JsonObject[],
          instructions: '',
        },
      };
    },
  };
  const objectsOf = (schema: JsonObject): JsonObject[] =>
    Array.isArray(schema.anyOf)
      ? (schema.anyOf as JsonObject[])
      : Array.isArray(schema.oneOf)
        ? (schema.oneOf as JsonObject[])
        : [schema];
  const takesFileId = (tool: JsonObject) =>
    objectsOf(tool.inputJsonSchema as JsonObject).every(
      (branch) =>
        isJsonObject(branch.properties) && 'fileId' in branch.properties,
    );
  for (const port of [lib.port(base, 'open'), lib.port()]) {
    const described = await port.execute('__describe', {}, context());
    const tools = described.structuredContent!.tools as JsonObject[];
    const byName = new Map(tools.map((tool) => [String(tool.name), tool]));
    for (const name of [...documentTools.map((tool) => tool.name), 'export'])
      expect({ name, takesFileId: takesFileId(byName.get(name)!) }).toEqual({
        name,
        takesFileId: true,
      });
    for (const name of ['navigate', 'comments'])
      if (byName.has(name)) expect(takesFileId(byName.get(name)!)).toBe(false);
  }
});

it('opens the file dev_agent_turn names in the editor, with a file open or none, and hands the open file’s call to the editor', async () => {
  const lib = await library([
    { id: 'open', name: 'Open', updatedAt: 3_000 },
    { id: 'other', name: 'Other', updatedAt: 1_000 },
  ]);
  const editor = openEditor('open');
  const text = (result: McpToolResult) => JSON.stringify(result.content);
  for (const port of [lib.port(editor.base, 'open'), lib.port()]) {
    const opening = await port.execute(
      'dev_agent_turn',
      { fileId: 'other', message: 'x' },
      context(),
    );
    expect(opening.isError).toBe(true);
    expect(text(opening)).toContain('file-opening: Crystal is opening other');
    const missing = await port.execute(
      'dev_agent_turn',
      { fileId: 'gone', message: 'x' },
      context(),
    );
    expect(text(missing)).toContain('no-file');
  }
  expect(lib.shown).toEqual(['other', 'other']);
  // Nothing ran in the background: the turn starts only in the editor.
  expect(lib.requests).toEqual([]);

  await lib
    .port(editor.base, 'open')
    .execute('dev_agent_turn', { fileId: 'open', message: 'x' }, context());
  expect(editor.calls.at(-1)).toEqual({
    name: 'dev_agent_turn',
    input: { message: 'x' },
  });
});
