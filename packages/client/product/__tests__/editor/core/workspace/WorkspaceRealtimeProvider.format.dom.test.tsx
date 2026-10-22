import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMPACT_REALTIME_CLOSE_CODE,
  YJS_DOCUMENT_CLOSE_REASON,
} from '@repo/api-contracts';
import { WorkspaceDoc } from '@repo/workspace';
import {
  WorkspaceRealtimeProvider,
  type WorkspaceRealtimeOpenDocument,
  type WorkspaceRealtimeProviderClientFactory,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  __forgetDocumentFormats,
  rememberDocumentFormat,
  rememberedDocumentFormat,
} from '@/features/editor/core/workspace/documentFormat';
import {
  DOC,
  ENDPOINT,
  FakeSocket,
  serverWithWorkspace,
  type FakeServer,
} from './_compactFakeServer';

afterEach(async () => {
  cleanup();
  __forgetDocumentFormats();
  // Let unmounted resources finish disposing (the pool defers teardown).
  await new Promise((resolve) => setTimeout(resolve, 200));
});

function Probe() {
  const doc = useWorkspaceDoc();
  const hasServerNode = doc
    .getPages()
    .some((page) => page.sceneGraph.getNode('server-node'));
  return (
    <p>
      {doc.backend} document{hasServerNode ? ' with the server node' : ''}
    </p>
  );
}

function renderEditor(
  server: FakeServer,
  createClient: WorkspaceRealtimeProviderClientFactory,
  cacheKey: string = crypto.randomUUID(),
  openingKey?: string,
) {
  const opened: string[] = [];
  const openDocument: WorkspaceRealtimeOpenDocument = async (input) => {
    opened.push(input.backend ?? 'default');
    return WorkspaceDoc.open(input);
  };
  const view = render(
    <WorkspaceRealtimeProvider
      documentId={DOC}
      openingKey={openingKey}
      cacheKey={cacheKey}
      endpoint={ENDPOINT}
      webSocketProtocols={['crystal-workspace-v3', 'proof']}
      fetchDocument={server.fetch}
      openDocument={openDocument}
      createClient={createClient}
      compactClientOptions={{
        webSocketFactory: () => new FakeSocket(server),
        reconnectBackoff: {
          schedule: (reconnect) => {
            queueMicrotask(reconnect);
            return () => undefined;
          },
          reset: () => undefined,
        },
      }}
      fallback={<p>Opening…</p>}
    >
      <Probe />
    </WorkspaceRealtimeProvider>,
  );
  return { opened, unmount: view.unmount };
}

describe('WorkspaceRealtimeProvider follows the server document format', () => {
  it('scopes remembered protocol hints by the logical origin when document ids coincide', async () => {
    const { server } = await serverWithWorkspace();
    const key = 'hosted-origin-a';
    rememberDocumentFormat(key, 'compact');
    const v3 = vi.fn();
    const createClient: WorkspaceRealtimeProviderClientFactory = (options) => ({
      start: async () => {
        v3();
        options.onCompactDocument?.();
      },
      dispose: async () => {},
      retryConnection: async () => {},
    });
    const first = renderEditor(server, createClient, crypto.randomUUID(), key);
    await screen.findByText(
      'compact document with the server node',
      undefined,
      { timeout: 5_000 },
    );
    expect(first.opened).toEqual(['compact']);
    expect(v3).not.toHaveBeenCalled();
    expect(rememberedDocumentFormat(DOC)).toBeNull();
    expect(rememberedDocumentFormat('hosted-origin-b')).toBeNull();
    expect(rememberedDocumentFormat(key)).toBe('compact');
  });
  it('reopens a document on the compact store when its v3 socket is closed 4426 "document format compact"', async () => {
    const { server } = await serverWithWorkspace();
    const v3Documents: string[] = [];
    // The v3 client of a compact document: the server closes its hello 4426.
    const createClient: WorkspaceRealtimeProviderClientFactory = (options) => ({
      start: async () => {
        v3Documents.push(options.document.backend);
        options.onCompactDocument?.();
      },
      dispose: async () => undefined,
      retryConnection: async () => undefined,
    });
    const { opened } = renderEditor(server, createClient);
    await screen.findByText(
      'compact document with the server node',
      undefined,
      { timeout: 5_000 },
    );
    expect(v3Documents).toEqual(['yjs']);
    expect(opened).toEqual(['yjs', 'compact']);
    expect(rememberedDocumentFormat(DOC)).toBe('compact');
  });

  it('opens a document the server holds as Yjs with v3 when its v4 hello is closed 4427', async () => {
    const { server } = await serverWithWorkspace();
    server.hello = (socket) =>
      socket.close(
        COMPACT_REALTIME_CLOSE_CODE.formatMismatch,
        YJS_DOCUMENT_CLOSE_REASON,
      );
    rememberDocumentFormat(DOC, 'compact');
    const v3Start = vi.fn(async () => undefined);
    const createClient: WorkspaceRealtimeProviderClientFactory = () => ({
      start: v3Start,
      dispose: async () => undefined,
      retryConnection: async () => undefined,
    });
    const { opened } = renderEditor(server, createClient);
    await screen.findByText('yjs document', undefined, { timeout: 5_000 });
    await waitFor(() => expect(v3Start).toHaveBeenCalledOnce());
    // Nothing was opened on the compact store: the fresh device waited for a snapshot that never came.
    expect(opened).toEqual(['yjs']);
    expect(rememberedDocumentFormat(DOC)).toBe('yjs');
  });

  it('reopens an open compact document with v3 when the server answers its resume 4427', async () => {
    const { server } = await serverWithWorkspace();
    rememberDocumentFormat(DOC, 'compact');
    const cacheKey = crypto.randomUUID();
    const v3Start = vi.fn(async () => undefined);
    const createClient: WorkspaceRealtimeProviderClientFactory = () => ({
      start: v3Start,
      dispose: async () => undefined,
      retryConnection: async () => undefined,
    });
    // A first visit stores the compact copy and its cursor.
    const first = renderEditor(server, createClient, cacheKey);
    await screen.findByText(
      'compact document with the server node',
      undefined,
      { timeout: 5_000 },
    );
    first.unmount();
    await new Promise((resolve) => setTimeout(resolve, 300));
    // The next visit opens that copy at once; the server now says the document is Yjs.
    server.hello = (socket) =>
      socket.close(
        COMPACT_REALTIME_CLOSE_CODE.formatMismatch,
        YJS_DOCUMENT_CLOSE_REASON,
      );
    const second = renderEditor(server, createClient, cacheKey);
    await screen.findByText('yjs document', undefined, { timeout: 5_000 });
    expect(second.opened).toEqual(['compact', 'yjs']);
    await waitFor(() => expect(v3Start).toHaveBeenCalledOnce());
    expect(rememberedDocumentFormat(DOC)).toBe('yjs');
  });
});
