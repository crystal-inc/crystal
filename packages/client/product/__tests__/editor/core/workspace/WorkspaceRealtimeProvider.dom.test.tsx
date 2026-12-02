import { transferableAbortController } from 'node:util';
import { useOptionalWorkspaceConnection } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useSyncExternalStore } from 'react';
import { getWorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { createHostedCatalogScope } from '@/features/workspace-catalog/hostedCatalogTransport';
import { createResourceOriginTransport } from '@/features/workspace-catalog/resourceLinkContext';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceDoc } from '@repo/workspace';
import * as Y from 'yjs';
import {
  createBrowserAuthSession,
  type BrowserAuthSession,
} from '@/features/auth/authSession';
import {
  WorkspaceRealtimeProvider,
  WorkspaceRealtimeScope,
  useWorkspaceResourceTransport,
  type WorkspaceRealtimeOpenDocument,
  type WorkspaceRealtimeProviderClientFactory,
  type WorkspaceRealtimeProviderProps,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import type { WorkspaceRealtimeClientOptions } from '@/features/editor/core/workspace/workspaceRealtimeClient';
import {
  WorkspaceProtocolRetiredError,
  WorkspaceUpdateRejectedError,
} from '@/features/editor/core/workspace/hydrateFromAuthority';
import { DocumentSyncProvider } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import type {
  DocumentSyncStatus,
  DocumentSyncRuntime,
} from '@/features/editor/core/workspace/documentSync/documentSyncRuntime';
import {
  useWorkspaceDoc,
  useWorkspaceHeadSnapshot,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { WorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';

const docs: WorkspaceDoc[] = [];

afterEach(async () => {
  cleanup();
  clearAllToasts();
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
  vi.unstubAllGlobals();
});

function Probe() {
  const doc = useWorkspaceDoc();
  const head = useWorkspaceHeadSnapshot();
  return (
    <div>
      <span data-testid='doc'>{doc.id}</span>
      <span data-testid='head'>{head.serverSequence ?? 'unavailable'}</span>
    </div>
  );
}

async function createDoc(workspaceId: string): Promise<WorkspaceDoc> {
  const doc = await WorkspaceTesting.open({ workspaceId });
  docs.push(doc);
  return doc;
}

/** The connection's own retry, as any sync control would call it. */
function RetryConnection() {
  const connection = useOptionalWorkspaceConnection();
  return connection?.retry ? (
    <button type='button' onClick={connection.retry}>
      Retry sync
    </button>
  ) : null;
}

describe('WorkspaceRealtimeProvider lifecycle', () => {
  it('shows an English opening failure and keeps the default retry action', async () => {
    const recovered = await createDoc('recovered-document');
    const openDocument = vi
      .fn()
      .mockRejectedValueOnce(new Error('Nie można otworzyć dokumentu.'))
      .mockResolvedValueOnce(recovered);
    render(
      <WorkspaceRealtimeProvider
        documentId='recovered-document'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={openDocument}
        createClient={() => ({
          start: async () => undefined,
          dispose: async () => undefined,
          retryConnection: async () => undefined,
        })}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not open this workspace. Please try again.',
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    expect((await screen.findByTestId('doc')).textContent).toBe(
      'recovered-document',
    );
  });

  it('borrows one canonical realtime owner for another view and releases only the closed document', async () => {
    const main = await createDoc('pooled-main');
    const side = await createDoc('pooled-side');
    const opened: string[] = [];
    const started: string[] = [];
    const disposed: string[] = [];
    const openDocument: WorkspaceRealtimeOpenDocument = async ({
      workspaceId,
    }) => {
      opened.push(workspaceId);
      return workspaceId === main.id ? main : side;
    };
    const createClient: WorkspaceRealtimeProviderClientFactory = ({
      document,
    }) => ({
      start: async () => {
        started.push(document.id);
      },
      dispose: async () => {
        disposed.push(document.id);
      },
      retryConnection: async () => undefined,
    });
    const props = {
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v2'] as const,
      openDocument,
      createClient,
    };
    function Views({ show }: { show: boolean }) {
      return (
        <WorkspaceRealtimeProvider {...props} documentId={main.id}>
          <span>Main stays open</span>
          {show ? (
            <>
              <WorkspaceRealtimeProvider {...props} documentId={main.id}>
                <Probe />
              </WorkspaceRealtimeProvider>
              <WorkspaceRealtimeProvider {...props} documentId={side.id}>
                <Probe />
              </WorkspaceRealtimeProvider>
            </>
          ) : null}
        </WorkspaceRealtimeProvider>
      );
    }
    const mounted = render(<Views show />);
    await waitFor(() => expect(screen.getAllByTestId('doc')).toHaveLength(2));
    expect(opened).toEqual([main.id, side.id]);
    expect(started).toEqual([main.id, side.id]);
    mounted.rerender(<Views show={false} />);
    await waitFor(() => expect(disposed).toEqual([side.id]));
    expect(screen.getByText('Main stays open')).toBeTruthy();
    mounted.unmount();
    await waitFor(() => expect(disposed).toEqual([side.id, main.id]));
  });

  it('keeps the local document editable when realtime fails', async () => {
    const first = await createDoc('local-document');
    const onError = vi.fn();
    const destroy = vi.spyOn(first, 'destroy');
    const start = vi.fn(async () => {
      throw new Error('Server unavailable');
    });
    const createClient = vi.fn(() => ({
      start,
      dispose: vi.fn(async () => undefined),
      retryConnection: vi.fn(async () => undefined),
    }));
    const openDocument = vi.fn(async () => first);
    render(
      <WorkspaceRealtimeProvider
        documentId='local-document'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={openDocument}
        onError={onError}
        createClient={createClient}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );
    expect((await screen.findByTestId('doc')).textContent).toBe(
      'local-document',
    );
    expect(createClient).toHaveBeenCalledOnce();
    await waitFor(() => expect(onError).toHaveBeenCalledOnce());
    expect(destroy).not.toHaveBeenCalled();
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
    expect(openDocument).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('retries the realtime client and reports a failed retry', async () => {
    const doc = await createDoc('document-1');
    const onError = vi.fn();
    const failure = new Error('still unavailable');
    const retryConnection = vi.fn(async () => {
      throw failure;
    });
    let head!: WorkspaceHeadController;
    const createClient: WorkspaceRealtimeProviderClientFactory = vi.fn(
      (options) => {
        head = options.head;
        return {
          start: vi.fn(async () => undefined),
          dispose: vi.fn(async () => undefined),
          retryConnection,
        };
      },
    );
    render(
      <WorkspaceRealtimeProvider
        documentId='document-1'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={async () => doc}
        createClient={createClient}
        onError={onError}
      >
        <RetryConnection />
      </WorkspaceRealtimeProvider>,
    );
    await waitFor(() => expect(createClient).toHaveBeenCalledOnce());
    act(() => head.setConnectivity('failed'));
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Retry sync' }));
    expect(retryConnection).toHaveBeenCalledOnce();
    await waitFor(() => expect(onError).toHaveBeenCalledWith(failure));
  });

  it('delegates an opening failure to the route-owned failure screen without losing retry', async () => {
    const second = await createDoc('failed-document');
    const failed = vi.fn((error: Error, retry: (() => void) | null) => (
      <button type='button' onClick={retry ?? undefined}>
        Leave or retry: {error.message}
      </button>
    ));

    render(
      <WorkspaceRealtimeProvider
        documentId='failed-document'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={vi
          .fn()
          .mockRejectedValueOnce(new Error('Document is too large'))
          .mockResolvedValueOnce(second)}
        createClient={vi.fn(() => ({
          start: vi.fn(async () => undefined),
          dispose: vi.fn(async () => undefined),
          retryConnection: vi.fn(async () => undefined),
        }))}
        failed={failed}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );

    const retry = await screen.findByRole('button', {
      name: 'Leave or retry: Document is too large',
    });
    await act(async () => retry.click());

    expect(await screen.findByTestId('doc')).toBeTruthy();
    expect(failed).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Document is too large' }),
      expect.any(Function),
    );
  });

  it('offers the failure screen no retry when the protocol is retired', async () => {
    const failed = vi.fn((error: Error, retry: (() => void) | null) => (
      <p role='alert'>
        {error.message} {retry ? 'retryable' : 'final'}
      </p>
    ));

    render(
      <WorkspaceRealtimeProvider
        documentId='retired-document'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={vi
          .fn()
          .mockRejectedValue(new WorkspaceProtocolRetiredError())}
        failed={failed}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );

    expect((await screen.findByRole('alert')).textContent).toContain('final');
    expect(failed).toHaveBeenCalledWith(
      expect.any(WorkspaceProtocolRetiredError),
      null,
    );
  });

  it('renders the IndexedDB-backed cache while authoritative reconciliation is pending', async () => {
    const doc = await createDoc('document-1');
    const start = vi.fn(() => new Promise<void>(() => undefined));
    const dispose = vi.fn(async () => undefined);
    const createClient: WorkspaceRealtimeProviderClientFactory = vi.fn(() => ({
      start,
      retryConnection: vi.fn(async () => undefined),
      dispose,
    }));

    const view = render(
      <WorkspaceRealtimeProvider
        documentId='document-1'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={vi.fn(async () => doc)}
        createClient={createClient}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );

    expect((await screen.findByTestId('doc')).textContent).toBe('document-1');
    expect(screen.getByTestId('head').textContent).toBe('unavailable');
    expect(start).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(dispose).toHaveBeenCalledTimes(1));
  });

  it('drains the old realtime client before opening a switched document', async () => {
    const firstDoc = await createDoc('document-1');
    const secondDoc = await createDoc('document-2');
    let releaseDrain!: () => void;
    const drain = new Promise<void>((resolve) => {
      releaseDrain = resolve;
    });
    const firstDispose = vi.fn(() => drain);
    const secondDispose = vi.fn(async () => undefined);
    const openDocument = vi.fn(
      async ({ workspaceId }: { workspaceId: string }) =>
        workspaceId === 'document-1' ? firstDoc : secondDoc,
    );
    const createClient: WorkspaceRealtimeProviderClientFactory = vi
      .fn()
      .mockReturnValueOnce({
        start: vi.fn(async () => undefined),
        retryConnection: vi.fn(async () => undefined),
        dispose: firstDispose,
      })
      .mockReturnValueOnce({
        start: vi.fn(async () => undefined),
        retryConnection: vi.fn(async () => undefined),
        dispose: secondDispose,
      });

    const view = render(
      <WorkspaceRealtimeProvider
        documentId='document-1'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={openDocument}
        createClient={createClient}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );
    expect((await screen.findByTestId('doc')).textContent).toBe('document-1');

    view.rerender(
      <WorkspaceRealtimeProvider
        documentId='document-2'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={openDocument}
        createClient={createClient}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );
    await waitFor(() => expect(firstDispose).toHaveBeenCalledTimes(1));
    expect(openDocument).toHaveBeenCalledTimes(1);

    await act(async () => releaseDrain());

    expect((await screen.findByTestId('doc')).textContent).toBe('document-2');
    expect(openDocument).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});

const REMOTE = Symbol('authoritative-remote');

async function authenticatedSession(): Promise<BrowserAuthSession> {
  const session = createBrowserAuthSession({
    baseUrl: 'https://server',
    fetch: vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            principal: {
              userId: 'account-a',
              sessionId: 'session-a',
              email: 'a@example.test',
              roles: ['user'],
            },
            csrfToken: 'proof',
            expiresAt: Date.now() + 3600_000,
            refreshAfter: Date.now() + 3500_000,
            providers: [],
          }),
        ),
    ),
  });
  await session.bootstrap();
  return session;
}

function connectedSync(): DocumentSyncRuntime {
  return {
    start: () => () => undefined,
    ensureConnected: (_document, connected) => {
      queueMicrotask(connected);
      return () => undefined;
    },
    waitForReady: vi.fn(async () => undefined),
    enqueueLargeUpdate: vi.fn(),
    waitForPendingUpdates: vi.fn(async () => undefined),
  };
}

describe('WorkspaceRealtimeProvider fresh hydration', () => {
  async function renderJoiningClient(
    start: (options: WorkspaceRealtimeClientOptions) => Promise<void>,
    retryConnection: () => Promise<void> = vi.fn(async () => undefined),
    offline?: WorkspaceRealtimeProviderProps['offline'],
  ) {
    const session = await authenticatedSession();
    const localOrigins: unknown[] = [];
    const openDocument = vi.fn(
      async (input: Parameters<WorkspaceRealtimeOpenDocument>[0]) => {
        const doc = await WorkspaceTesting.open(input);
        docs.push(doc);
        doc.ydoc.on('update', (_update: Uint8Array, origin: unknown) => {
          if (origin !== REMOTE) localOrigins.push(origin);
        });
        return doc;
      },
    );
    const createClient: WorkspaceRealtimeProviderClientFactory = vi.fn(
      (options) => ({
        start: () => start(options),
        dispose: vi.fn(async () => undefined),
        retryConnection,
      }),
    );
    render(
      <DocumentSyncProvider
        session={session}
        createDocumentSync={() => connectedSync()}
      >
        <WorkspaceRealtimeProvider
          documentId='shared-document'
          endpoint='wss://crystal.test/realtime/workspace'
          webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
          openDocument={openDocument}
          createClient={createClient}
          fallback={<p role='status'>Opening file…</p>}
          offline={offline}
        >
          <Probe />
        </WorkspaceRealtimeProvider>
      </DocumentSyncProvider>,
    );
    return { session, openDocument, localOrigins };
  }

  it('hydrates a joining client from the authoritative state without seeding a page', async () => {
    const creator = await createDoc('shared-document');
    const [creatorPage] = creator.getPages();
    let joined!: WorkspaceDoc;
    const { session, localOrigins } = await renderJoiningClient(
      async (options) => {
        joined = options.document;
        Y.applyUpdate(
          options.document.ydoc,
          creator.captureSnapshot().update,
          REMOTE,
        );
        options.head.publishApplied({
          generation: 1,
          serverSequence: 1,
          stateHash: `sha256:${'a'.repeat(64)}`,
        });
      },
    );
    expect((await screen.findByTestId('doc')).textContent).toBe(
      'shared-document',
    );
    expect(joined.getPages().map((page) => page.id)).toEqual([creatorPage!.id]);
    expect(localOrigins).toEqual([]);
    session.invalidate();
  });

  it('keeps the fallback while the authoritative head has not arrived', async () => {
    const { session, openDocument } = await renderJoiningClient(
      () => new Promise<void>(() => undefined),
    );
    await waitFor(() => expect(openDocument).toHaveBeenCalledOnce());
    expect(openDocument.mock.calls[0]![0].onFreshDocument).toBeTypeOf(
      'function',
    );
    expect(await screen.findByRole('status')).toBeTruthy();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(screen.queryByTestId('doc')).toBeNull();
    session.invalidate();
  });

  it('shows the failure surface when sync fails before authority arrives', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.setConnectivity('failed', 'document-integrity');
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not load this workspace from the server.',
    );
    expect(
      screen.getByRole('button', { name: 'Retry connection' }),
    ).toBeTruthy();
    expect(screen.queryByTestId('doc')).toBeNull();
    session.invalidate();
  });

  it('reports a document the server refused to connect instead of opening forever', async () => {
    const session = await authenticatedSession();
    let status = {
      status: 'unsynced' as const,
      error:
        'This local document cannot be connected: its snapshot is invalid or contains server-owned history.',
    };
    const statusListeners = new Set<() => void>();
    const retryWorkspace = vi.fn(async () => undefined);
    const blockedSync: DocumentSyncRuntime = {
      ...connectedSync(),
      // The seed was refused: the connection gate never opens.
      ensureConnected: () => () => undefined,
      getStatus: () => status,
      subscribeStatus: (listener) => {
        statusListeners.add(listener);
        return () => statusListeners.delete(listener);
      },
      retryWorkspace,
    };
    render(
      <DocumentSyncProvider
        session={session}
        createDocumentSync={() => blockedSync}
      >
        <WorkspaceRealtimeProvider
          documentId='refused-document'
          endpoint='wss://crystal.test/realtime/workspace'
          webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
          openDocument={async (input) => {
            const doc = await WorkspaceTesting.open(input);
            docs.push(doc);
            return doc;
          }}
          createClient={() => ({
            start: () => new Promise<void>(() => undefined),
            dispose: vi.fn(async () => undefined),
            retryConnection: vi.fn(async () => undefined),
          })}
          fallback={<p role='status'>Opening file…</p>}
        >
          <Probe />
        </WorkspaceRealtimeProvider>
      </DocumentSyncProvider>,
    );
    expect((await screen.findByRole('alert')).textContent).toBe(status.error);
    await userEvent.click(
      screen.getByRole('button', { name: 'Retry connection' }),
    );
    expect(retryWorkspace).toHaveBeenCalledWith('refused-document');
    act(() => {
      status = { ...status, status: 'retrying' as never };
      for (const listener of statusListeners) listener();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('Opening file…');
    session.invalidate();
  });

  it('asks for an update when the sync protocol is retired before authority arrives', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.setConnectivity('failed', 'protocol-retired');
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Update required: this version of Crystal can no longer sync with the server. Reload or update the app.',
    );
    // Retrying the same build cannot succeed, so no retry is offered.
    expect(
      screen.queryByRole('button', { name: 'Retry connection' }),
    ).toBeNull();
    expect(screen.queryByTestId('doc')).toBeNull();
    session.invalidate();
  });

  it('reports denied access when the server refuses the document before authority arrives', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.setConnectivity('revoked');
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      "You don't have access to this workspace.",
    );
    expect(screen.queryByText('Opening file…')).toBeNull();
    expect(screen.queryByTestId('doc')).toBeNull();
    session.invalidate();
  });

  it('reports refused local changes as out of sync, not denied access, before authority arrives', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.setConnectivity('failed', 'update-rejected');
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      new WorkspaceUpdateRejectedError().message,
    );
    expect(
      screen.queryByText("You don't have access to this workspace."),
    ).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Retry connection' }),
    ).toBeTruthy();
    session.invalidate();
  });

  it('keeps an opened document open when its local changes are refused', async () => {
    let head!: WorkspaceHeadController;
    const creator = await createDoc('shared-document');
    const { session } = await renderJoiningClient(async (options) => {
      head = options.head;
      Y.applyUpdate(
        options.document.ydoc,
        creator.captureSnapshot().update,
        REMOTE,
      );
      options.head.publishApplied({
        generation: 1,
        serverSequence: 1,
        stateHash: `sha256:${'a'.repeat(64)}`,
      });
    });
    await screen.findByTestId('doc');
    act(() => head.setConnectivity('failed', 'update-rejected'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(screen.getByTestId('doc')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    session.invalidate();
  });

  it('leaves an ended session to the sign-in flow instead of reporting denied access', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.setConnectivity('revoked', 'session-ended');
    });
    expect((await screen.findByRole('status')).textContent).toBe(
      'Opening file…',
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(screen.queryByRole('alert')).toBeNull();
    session.invalidate();
  });

  it('says it is offline while it keeps waiting for authority, and offers a retry', async () => {
    const retryConnection = vi.fn(async () => undefined);
    let head!: WorkspaceHeadController;
    const { session } = await renderJoiningClient(async (options) => {
      head = options.head;
      options.head.setConnectivity('offline');
    }, retryConnection);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain(
        "Can't reach the server. Still trying to open this file…",
      ),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    expect(retryConnection).toHaveBeenCalledOnce();
    act(() => head.setConnectivity('reconnecting'));
    expect(screen.getByRole('status').textContent).toContain('Opening file…');
    session.invalidate();
  });

  it('hands the offline state to the host screen with its retry', async () => {
    const retryConnection = vi.fn(async () => undefined);
    const { session } = await renderJoiningClient(
      async (options) => options.head.setConnectivity('offline'),
      retryConnection,
      (retry) => (
        <button type='button' onClick={retry}>
          Host offline screen
        </button>
      ),
    );
    const user = userEvent.setup();
    await user.click(
      await screen.findByRole('button', { name: 'Host offline screen' }),
    );
    expect(retryConnection).toHaveBeenCalledOnce();
    session.invalidate();
  });

  it('reports an empty authoritative state with the server failure message', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.publishApplied({
        generation: 1,
        serverSequence: 1,
        stateHash: `sha256:${'a'.repeat(64)}`,
      });
    });
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Could not load this workspace from the server.',
    );
    session.invalidate();
  });

  it('keeps seeding locally when no document sync can answer for the server', async () => {
    const openDocument = vi.fn(
      async (input: Parameters<WorkspaceRealtimeOpenDocument>[0]) => {
        const doc = await WorkspaceTesting.open(input);
        docs.push(doc);
        return doc;
      },
    );
    render(
      <WorkspaceRealtimeProvider
        documentId='local-only'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
        openDocument={openDocument}
        createClient={() => ({
          start: vi.fn(async () => undefined),
          dispose: vi.fn(async () => undefined),
          retryConnection: vi.fn(async () => undefined),
        })}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );
    expect((await screen.findByTestId('doc')).textContent).toBe('local-only');
    expect(openDocument.mock.calls[0]![0].onFreshDocument).toBeUndefined();
  });
});

describe('established hosted-view loss classification', () => {
  it.each([
    'established',
    'unproven',
    'unexposed',
    'initial-denial',
    'auth-401',
    'session-ended',
    'local-default',
    'infra',
  ] as const)(
    'distinguishes established view removal from %s without preserving the private editor',
    async (ending) => {
      const doc = await createDoc(`view-loss-${ending}`);
      let completeHydration: (() => void) | undefined;
      if (ending === 'unexposed') {
        const hydration = new Promise<void>((resolve) => {
          completeHydration = resolve;
        });
        vi.spyOn(doc, 'whenHydrated').mockImplementation(() => hydration);
      }
      let refresh!: () => void;
      let options!: WorkspaceRealtimeClientOptions;
      let denied = ending === 'initial-denial';
      const readAccess = async () => {
        if (denied)
          throw Object.assign(new Error('refused'), {
            status:
              ending === 'auth-401' ? 401 : ending === 'infra' ? 500 : 403,
          });
        return {
          capabilities: { canView: true, canEdit: false },
          authorizationVersion: 'verified-view',
        };
      };
      render(
        <>
          <Toaster />
          <WorkspaceRealtimeProvider
            documentId={doc.id}
            endpoint='wss://crystal.test/realtime/workspace'
            webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
            {...(ending === 'local-default' ? {} : { readAccess })}
            subscribeAccessChanges={(callback) => {
              refresh = callback;
              return () => undefined;
            }}
            openDocument={async () => doc}
            createClient={(input) => {
              options = input;
              return {
                start: async () => {
                  if (ending !== 'unproven')
                    input.head.publishApplied({
                      generation: 1,
                      serverSequence: 0,
                      stateHash: `sha256:${'a'.repeat(64)}`,
                    });
                },
                dispose: async () => undefined,
                retryConnection: async () => undefined,
              };
            }}
            failed={(error) => <p role='alert'>{error.name}</p>}
          >
            <Probe />
          </WorkspaceRealtimeProvider>
        </>,
      );
      if (ending === 'initial-denial') {
        expect((await screen.findByRole('alert')).textContent).toBe(
          'WorkspaceAccessDeniedError',
        );
        expect(screen.queryByTestId('doc')).toBeNull();
        return;
      }
      if (ending === 'unexposed') {
        await waitFor(() => expect(refresh).toBeTypeOf('function'));
        expect(screen.queryByTestId('doc')).toBeNull();
        denied = true;
        act(() => refresh());
        expect((await screen.findByRole('alert')).textContent).toBe(
          'WorkspaceAccessDeniedError',
        );
        await act(async () => completeHydration?.());
        expect(screen.queryByTestId('doc')).toBeNull();
        return;
      }
      await screen.findByTestId('doc');
      if (ending !== 'unproven')
        await waitFor(() =>
          expect(screen.getByTestId('head').textContent).toBe('0'),
        );
      await waitFor(() => expect(refresh).toBeTypeOf('function'));
      if (ending === 'session-ended')
        act(() => options.head.setConnectivity('revoked', 'session-ended'));
      else if (ending === 'local-default')
        act(() => options.head.setConnectivity('revoked'));
      else {
        denied = true;
        act(() => refresh());
      }
      if (ending === 'infra') {
        await screen.findByText(
          'Access could not be checked. Editing is paused.',
        );
        expect(screen.getByTestId('doc')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        return;
      }
      if (ending === 'session-ended') {
        await waitFor(() => expect(screen.queryByTestId('doc')).toBeNull());
        expect(screen.queryByRole('alert')).toBeNull();
        return;
      }
      expect((await screen.findByRole('alert')).textContent).toBe(
        ending === 'established'
          ? 'WorkspaceViewRevokedError'
          : 'WorkspaceAccessDeniedError',
      );
      expect(screen.queryByTestId('doc')).toBeNull();
    },
  );
});

it('offline access feedback makes no durability promise after the actual freeze seam refuses persistence', async () => {
  const doc = await createDoc('offline-failed-freeze');
  const session = await authenticatedSession();
  let options!: WorkspaceRealtimeClientOptions;
  let unavailable = false;
  const sync = {
    ...connectedSync(),
    freezeRealtimeUpdate: async () => {
      throw new Error('IDB unavailable');
    },
  };
  render(
    <>
      <Toaster />
      <DocumentSyncProvider session={session} createDocumentSync={() => sync}>
        <WorkspaceRealtimeProvider
          documentId={doc.id}
          endpoint='wss://crystal.test/realtime/workspace'
          webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
          openDocument={async () => doc}
          readAccess={async () => {
            if (unavailable) throw new TypeError('Failed to fetch');
            return {
              authorizationVersion: 'edit',
              capabilities: { canView: true, canEdit: true },
            };
          }}
          createClient={(input) => {
            options = input;
            return {
              start: async () =>
                input.head.publishApplied({
                  generation: 1,
                  serverSequence: 0,
                  stateHash: `sha256:${'a'.repeat(64)}`,
                }),
              dispose: async () => {},
              retryConnection: async () => {},
            };
          }}
        >
          <Probe />
        </WorkspaceRealtimeProvider>
      </DocumentSyncProvider>
    </>,
  );
  await screen.findByTestId('doc');
  await expect(
    options.freezeRealtimeUpdate!({
      workspaceId: doc.id,
      generation: 1,
      updateId: 'failed-freeze',
      bytes: new Uint8Array([1]),
    }),
  ).rejects.toThrow('IDB unavailable');
  unavailable = true;
  await act(async () => {
    await options.refreshAccess!('reconnect').catch(() => {});
  });
  expect(
    await screen.findByText(
      'Offline changes cannot sync until access is checked.',
    ),
  ).toBeTruthy();
  expect(screen.queryByText(/stay on this device/)).toBeNull();
  expect(screen.getByTestId('doc')).toBeTruthy();
  session.invalidate();
});

it('retains authority refresh and the captured tool-request carrier after the main borrower closes', async () => {
  // Node Request and jsdom AbortController have different brands. Use the native pair for this actual transport test.
  vi.stubGlobal(
    'AbortSignal',
    Object.getPrototypeOf(transferableAbortController().signal).constructor,
  );
  vi.stubGlobal(
    'AbortController',
    class {
      constructor() {
        return transferableAbortController();
      }
    },
  );
  const doc = await createDoc('retained-teams-origin');
  const session = await authenticatedSession();
  const requests: Request[] = [];
  const scope = createHostedCatalogScope({
    baseUrl: 'https://crystal.test',
    session,
    fetch: async (request) => {
      requests.push(request);
      return new Response('{}');
    },
  });
  const origin = createResourceOriginTransport(scope, {
    endpoint: scope.endpoint,
    accountId: scope.userId,
    sessionId: scope.sessionId,
    resource: { kind: 'workspace', id: doc.id },
    linkId: 'captured-proof',
  });
  let refresh!: (reason?: 'reconnect') => void;
  let access = {
    authorizationVersion: 'edit',
    capabilities: { canView: true, canEdit: true },
  };
  const dispose = vi.fn(async () => {});
  const releaseChanges = vi.fn();
  const openDocument = vi.fn(async () => doc);
  const props = {
    endpoint: 'wss://crystal.test/realtime/workspace',
    webSocketProtocols: ['crystal-workspace-v3'] as const,
    cacheKey: 'account-a/session-a/captured-proof',
    fetchDocument: origin.fetch,
    releaseOrigin: () => scope.destroy(),
    openDocument,
    readAccess: async () => access,
    subscribeAccessChanges: (callback: (reason?: 'reconnect') => void) => {
      refresh = callback;
      return releaseChanges;
    },
    createClient: (options: WorkspaceRealtimeClientOptions) => ({
      start: async () =>
        options.head.publishApplied({
          generation: 1,
          serverSequence: 0,
          stateHash: `sha256:${'a'.repeat(64)}`,
        }),
      retryConnection: async () => {},
      dispose,
    }),
    failed: (error: Error) => <p role='alert'>{error.name}</p>,
  };
  function RetainedView({ name }: { name: string }) {
    const document = useWorkspaceDoc();
    const authority = getWorkspaceEditAuthority(document)!;
    const state = useSyncExternalStore(
      authority.subscribe,
      authority.getSnapshot,
    );
    const toolFetch = useWorkspaceResourceTransport(document);
    return (
      <>
        <span>
          {name}:{state.status}
        </span>
        <button
          onClick={async () => {
            await toolFetch!(
              new URL('/rpc/design-tools/execute', scope.endpoint),
              {
                method: 'POST',
                headers: {
                  'content-type': 'application/json',
                  'x-crystal-resource-link': 'replacement-proof',
                },
                body: '{}',
              },
            );
          }}
        >
          Request {name}
        </button>
      </>
    );
  }
  function Views({ main }: { main: boolean }) {
    return (
      <WorkspaceRealtimeScope configuration={props}>
        {main ? (
          <WorkspaceRealtimeProvider {...props} documentId={doc.id}>
            <RetainedView name='main' />
          </WorkspaceRealtimeProvider>
        ) : null}
        <WorkspaceRealtimeProvider {...props} documentId={doc.id}>
          <RetainedView name='side-a' />
        </WorkspaceRealtimeProvider>
        <WorkspaceRealtimeProvider {...props} documentId={doc.id}>
          <RetainedView name='side-b' />
        </WorkspaceRealtimeProvider>
      </WorkspaceRealtimeScope>
    );
  }
  const mounted = render(<Views main />);
  await screen.findByText('side-a:edit');
  expect(openDocument).toHaveBeenCalledOnce();
  mounted.rerender(<Views main={false} />);
  expect(dispose).not.toHaveBeenCalled();
  expect(releaseChanges).not.toHaveBeenCalled();
  await act(async () => {
    screen.getByRole('button', { name: 'Request side-a' }).click();
  });
  await waitFor(() => expect(requests).toHaveLength(1));
  expect(requests.at(-1)!.headers.get('x-crystal-resource-link')).toBe(
    'captured-proof',
  );
  const authority = getWorkspaceEditAuthority(doc)!;
  const transitions: string[] = [];
  const stopObserving = authority.subscribe(() =>
    transitions.push(authority.getSnapshot().status),
  );
  try {
    await act(async () => refresh('reconnect'));
    expect(authority.getSnapshot().status).toBe('edit');
    expect(transitions).toEqual([]);
  } finally {
    stopObserving();
  }
  access = {
    authorizationVersion: 'view',
    capabilities: { canView: true, canEdit: false },
  };
  act(() => refresh());
  await screen.findByText('side-a:view');
  await screen.findByText('side-b:view');
  access = {
    authorizationVersion: 'revoked',
    capabilities: { canView: false, canEdit: false },
  };
  act(() => refresh());
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(2));
  expect(screen.queryByText('side-a:view')).toBeNull();
  expect(getWorkspaceEditAuthority(doc)!.getSnapshot().status).toBe('revoked');
  mounted.unmount();
  await waitFor(() => expect(releaseChanges).toHaveBeenCalled());
  session.invalidate();
});

it.each(['account', 'session', 'link'] as const)(
  'keeps distinct %s acquisition identities out of the same document pool',
  async (changed) => {
    const workspaceId = `isolated-${changed}`;
    const firstKey = 'account-a/session-a/link-a';
    const secondKey =
      changed === 'account'
        ? 'account-b/session-a/link-a'
        : changed === 'session'
          ? 'account-a/session-b/link-a'
          : 'account-a/session-a/link-b';
    const first = await WorkspaceTesting.open({
      workspaceId,
      cacheKey: firstKey,
    });
    const second = await WorkspaceTesting.open({
      workspaceId,
      cacheKey: secondKey,
    });
    docs.push(first, second);
    const openDocument = vi.fn(
      async ({ cacheKey }: Parameters<WorkspaceRealtimeOpenDocument>[0]) =>
        cacheKey === firstKey ? first : second,
    );
    const props = {
      endpoint: 'wss://crystal.test/realtime/workspace',
      webSocketProtocols: ['crystal-workspace-v3'] as const,
      openDocument,
      readAccess: async () => ({
        authorizationVersion: 'view',
        capabilities: { canView: true, canEdit: false },
      }),
      createClient: (options: WorkspaceRealtimeClientOptions) => ({
        start: async () =>
          options.head.publishApplied({
            generation: 1,
            serverSequence: 0,
            stateHash: `sha256:${'a'.repeat(64)}`,
          }),
        dispose: async () => {},
        retryConnection: async () => {},
      }),
    };
    const mounted = render(
      <WorkspaceRealtimeScope configuration={props}>
        <WorkspaceRealtimeProvider
          {...props}
          documentId={workspaceId}
          cacheKey={firstKey}
        >
          <Probe />
        </WorkspaceRealtimeProvider>
        <WorkspaceRealtimeProvider
          {...props}
          documentId={workspaceId}
          cacheKey={secondKey}
        >
          <Probe />
        </WorkspaceRealtimeProvider>
      </WorkspaceRealtimeScope>,
    );
    await waitFor(() => expect(screen.getAllByTestId('doc')).toHaveLength(2));
    expect(openDocument).toHaveBeenCalledTimes(2);
    expect(first).not.toBe(second);
    mounted.unmount();
  },
);

it('reports a rejected initial sync instead of waiting forever, and exposes retry before the editor mounts', async () => {
  const doc = await createDoc('rejected-initial-sync');
  const session = await authenticatedSession();
  let syncStatus: DocumentSyncStatus = {
    status: 'unsynced',
    error: 'The document upload was rejected.',
  };
  const listeners = new Set<() => void>();
  const retry = vi.fn(async () => {
    syncStatus = { status: 'retrying', error: null };
    for (const listener of listeners) listener();
  });
  const sync: DocumentSyncRuntime = {
    ...connectedSync(),
    ensureConnected: () => () => undefined,
    getStatus: () => syncStatus,
    subscribeStatus: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    retryWorkspace: retry,
  };
  const view = render(
    <DocumentSyncProvider session={session} createDocumentSync={() => sync}>
      <WorkspaceRealtimeProvider
        documentId={doc.id}
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v2', 'proof']}
        openDocument={async () => doc}
        readAccess={async () => ({ kind: 'legacy-realtime' })}
        createClient={() => ({
          start: async () => {},
          dispose: async () => {},
          retryConnection: async () => {},
        })}
        fallback={<p>Opening file…</p>}
        failed={(error, onRetry) => (
          <>
            <p role='alert'>{error.message}</p>
            {onRetry && <button onClick={onRetry}>Retry opening</button>}
          </>
        )}
      >
        <Probe />
      </WorkspaceRealtimeProvider>
    </DocumentSyncProvider>,
  );
  expect((await screen.findByRole('alert')).textContent).toBe(
    'The document upload was rejected.',
  );
  expect(screen.queryByText('Opening file…')).toBeNull();
  expect(screen.queryByTestId('doc')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Retry opening' }));
  expect(retry).toHaveBeenCalledWith(doc.id);
  expect(await screen.findByText('Opening file…')).toBeTruthy();
  view.unmount();
  expect(listeners.size).toBe(0);
});

it('does not call an editable file view-only while it re-checks access', async () => {
  const doc = await createDoc('access-recheck');
  const session = await authenticatedSession();
  const edit = {
    authorizationVersion: 'edit',
    capabilities: { canView: true, canEdit: true },
  };
  let recheck: ((access: typeof edit) => void) | null = null;
  let refresh!: () => void;
  render(
    <>
      <Toaster />
      <DocumentSyncProvider
        session={session}
        createDocumentSync={() => connectedSync()}
      >
        <WorkspaceRealtimeProvider
          documentId={doc.id}
          endpoint='wss://crystal.test/realtime/workspace'
          webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
          openDocument={async () => doc}
          readAccess={() =>
            recheck === null && !refresh
              ? Promise.resolve(edit)
              : new Promise((resolve) => {
                  recheck = resolve;
                })
          }
          subscribeAccessChanges={(callback) => {
            refresh = callback;
            return () => {};
          }}
          createClient={(input) => ({
            start: async () =>
              input.head.publishApplied({
                generation: 1,
                serverSequence: 0,
                stateHash: `sha256:${'a'.repeat(64)}`,
              }),
            dispose: async () => {},
            retryConnection: async () => {},
          })}
        >
          <Probe />
        </WorkspaceRealtimeProvider>
      </DocumentSyncProvider>
    </>,
  );
  await screen.findByTestId('doc');
  await waitFor(() =>
    expect(getWorkspaceEditAuthority(doc)!.getSnapshot().status).toBe('edit'),
  );

  act(() => refresh());
  // Editing pauses while access is re-read — but nothing says "View only".
  expect(getWorkspaceEditAuthority(doc)!.getSnapshot().status).toBe('view');
  expect(screen.queryByText(/View only/)).toBeNull();

  await act(async () => recheck!(edit));
  expect(getWorkspaceEditAuthority(doc)!.getSnapshot().status).toBe('edit');
  expect(screen.queryByText(/View only/)).toBeNull();
  session.invalidate();
});

it('says view-only once the server answers that the file is view-only', async () => {
  const doc = await createDoc('access-view-only');
  const session = await authenticatedSession();
  render(
    <>
      <Toaster />
      <DocumentSyncProvider
        session={session}
        createDocumentSync={() => connectedSync()}
      >
        <WorkspaceRealtimeProvider
          documentId={doc.id}
          endpoint='wss://crystal.test/realtime/workspace'
          webSocketProtocols={['crystal-workspace-v2', 'csrf-proof']}
          openDocument={async () => doc}
          readAccess={async () => ({
            authorizationVersion: 'view',
            capabilities: { canView: true, canEdit: false },
          })}
          createClient={(input) => ({
            start: async () =>
              input.head.publishApplied({
                generation: 1,
                serverSequence: 0,
                stateHash: `sha256:${'a'.repeat(64)}`,
              }),
            dispose: async () => {},
            retryConnection: async () => {},
          })}
        >
          <Probe />
        </WorkspaceRealtimeProvider>
      </DocumentSyncProvider>
    </>,
  );
  await screen.findByTestId('doc');
  expect(await screen.findByText(/View only/)).toBeTruthy();
  session.invalidate();
});
