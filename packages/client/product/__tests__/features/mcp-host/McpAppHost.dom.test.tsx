import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { webcrypto } from 'node:crypto';
import { WorkspaceDoc, type WorkspaceSummary } from '@repo/workspace';
import type { LocalMcpHostScope } from '@repo/api-contracts/mcp-host/authority';
import * as platform from '@/platform';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import {
  ProductAccessProvider,
  type ProductRuntimeContext,
} from '@/features/product-access/ProductAccessProvider';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import type { WorkspaceDocumentService } from '@/features/workspace-runtime/types';
import { WorkspaceDocumentBindingProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { McpAppHost } from '@/features/mcp-host/ui/McpAppHost';
import { McpWorkspaceAttachment } from '@/features/mcp-host/ui/McpWorkspaceAttachment';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import { fakeLocalAgentHost } from '../agent/local/_fakeLocalAgentHost';
import {
  createFakeWorkspaceCatalog,
  fakeUserId,
} from '../workspace-catalog/_fakeCatalog';

type HostOptions = Parameters<
  typeof import('@/features/mcp-host/application/startHostSession').startHostSession
>[0];

const mocks = vi.hoisted(() => ({
  sessions: [] as {
    options: HostOptions;
    close: ReturnType<typeof vi.fn>;
    toolsChanged: ReturnType<typeof vi.fn>;
  }[],
}));
// The relay is the I/O boundary: each started host session is recorded, never connected.
vi.mock('@/features/mcp-host/application/startHostSession', () => ({
  startHostSession: (options: HostOptions) => {
    const close = vi.fn();
    const toolsChanged = vi.fn();
    mocks.sessions.push({ options, close, toolsChanged });
    return Object.assign(close, { toolsChanged });
  },
}));
vi.mock('@/features/agent/context/AgentSessionContext', () => ({
  useOptionalAgentSessionService: () => null,
}));
vi.mock(
  '@/features/editor/core/workspace/documentSync/DocumentSyncProvider',
  () => ({ useDocumentSync: () => null }),
);
vi.mock('@/features/editor/core/workspace/CanvasSessionContext', () => ({
  useOptionalCanvasSession: () => null,
}));

afterEach(() => {
  cleanup();
  mocks.sessions.length = 0;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const free: ProductRuntimeContext = {
  kind: 'local-library',
  accountId: fakeUserId,
  libraryId: 'library',
};
const origin = {
  kind: 'local' as const,
  accountId: fakeUserId,
  libraryId: 'library',
};
const call = (
  options: HostOptions,
  name: string,
  input: Record<string, unknown> = {},
) =>
  options.execution.execute(name, input as never, {
    connectionId: '7d4b1f8e-1111-4c2a-9a55-2b1f1f0c0a01',
    signal: new AbortController().signal,
  });
const scopeOf = (options: HostOptions): LocalMcpHostScope | undefined =>
  options.authorization.kind === 'local'
    ? options.authorization.scope
    : undefined;

async function app() {
  vi.stubGlobal('crypto', webcrypto);
  const host = platform.getClientHost();
  const fake = fakeLocalAgentHost('open-file');
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localAgent: fake.host,
    mcp: { relayOrigin: 'http://relay.test', authorizeLocalHost: vi.fn() },
  });
  const catalog = createFakeWorkspaceCatalog();
  const files: WorkspaceSummary[] = [
    {
      id: 'open-file' as never,
      name: 'Open file',
      location: { kind: 'draft', userId: fakeUserId },
      sortKey: '1',
      createdBy: fakeUserId,
      updatedBy: fakeUserId,
      createdAt: 1,
      updatedAt: 5_000,
      trashedAt: null,
      lastOpenedAt: null,
      thumbnail: null,
    },
  ];
  vi.mocked(catalog.catalog.listWorkspaces).mockImplementation(async (query) =>
    query.kind === 'drafts' ? files : [],
  );
  const documents = {
    reference: (workspaceId: string) => ({ workspaceId, origin }),
    open: vi.fn(),
  } as unknown as WorkspaceDocumentService;
  const doc = await WorkspaceDoc.createEphemeral({
    workspaceId: 'open-file',
    clientId: 1,
  });
  const auth = signedInProductAuth();
  const tree = (editor: boolean) => (
    <AuthServicesProvider session={auth.session}>
      <ProductAccessProvider value={free}>
        <WorkspaceDocumentsProvider service={documents}>
          <WorkspaceCatalogContext
            value={{
              status: 'ready',
              value: {
                catalog: catalog.catalog,
                origin,
                identity: catalog.identity,
                queryOptions: {} as never,
                mutationOptions: {} as never,
              },
            }}
          >
            <McpAppHost>
              {editor ? (
                <WorkspaceDocumentBindingProvider
                  value={{ ref: { workspaceId: doc.id, origin } }}
                >
                  <McpWorkspaceAttachment document={doc} />
                </WorkspaceDocumentBindingProvider>
              ) : null}
            </McpAppHost>
          </WorkspaceCatalogContext>
        </WorkspaceDocumentsProvider>
      </ProductAccessProvider>
    </AuthServicesProvider>
  );
  const mounted = render(tree(false));
  return {
    documents,
    showEditor: () => mounted.rerender(tree(true)),
    showDashboard: () => mounted.rerender(tree(false)),
    close: () => {
      mounted.unmount();
      doc.destroy();
    },
  };
}

it('connects one host for the library while signed in, the same with or without a file open', async () => {
  const shown = await app();
  try {
    // Signed in, no file open: one host, admitted for the library alone.
    expect(mocks.sessions).toHaveLength(1);
    const dashboard = mocks.sessions[0]!;
    expect(scopeOf(dashboard.options)).toEqual({
      userId: fakeUserId,
      sessionId: 'test-session',
      libraryId: 'library',
    });
    const listed = await call(dashboard.options, 'list_files');
    expect(listed.structuredContent).toMatchObject({
      files: [{ id: 'open-file', name: 'Open file', open: false }],
    });
    const unaddressed = await call(dashboard.options, 'read');
    expect(JSON.stringify(unaddressed.content)).toContain('no-open-file');

    // Opening a file keeps that host: the agent's session goes on, its tools changed.
    shown.showEditor();
    expect(mocks.sessions).toHaveLength(1);
    expect(dashboard.close).not.toHaveBeenCalled();
    expect(dashboard.toolsChanged).toHaveBeenCalledOnce();
    const withEditor = await call(dashboard.options, 'list_files');
    expect(withEditor.structuredContent).toMatchObject({
      files: [{ id: 'open-file', open: true }],
    });

    // Closing the file gives the same host back to the library alone.
    shown.showDashboard();
    expect(mocks.sessions).toHaveLength(1);
    expect(dashboard.close).not.toHaveBeenCalled();
    expect(dashboard.toolsChanged).toHaveBeenCalledTimes(2);
    const closed = await call(dashboard.options, 'list_files');
    expect(closed.structuredContent).toMatchObject({
      files: [{ id: 'open-file', open: false }],
    });
    // Nothing above opened a file.
    expect(shown.documents.open).not.toHaveBeenCalled();
  } finally {
    shown.close();
  }
  expect(mocks.sessions[0]!.close).toHaveBeenCalledOnce();
});
