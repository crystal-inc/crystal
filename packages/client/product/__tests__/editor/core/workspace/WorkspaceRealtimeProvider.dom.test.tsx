import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import * as Y from 'yjs';
import {
  createBrowserAuthSession,
  type BrowserAuthSession,
} from '@/features/auth/authSession';
import {
  WorkspaceRealtimeProvider,
  type WorkspaceRealtimeOpenDocument,
  type WorkspaceRealtimeProviderClientFactory,
  type WorkspaceRealtimeProviderProps,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import type { WorkspaceRealtimeClientOptions } from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { WorkspaceProtocolRetiredError } from '@/features/editor/core/workspace/hydrateFromAuthority';
import { DocumentSyncProvider } from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import type { DocumentSyncRuntime } from '@/features/editor/core/workspace/documentSync/documentSyncRuntime';
import {
  useWorkspaceDoc,
  useWorkspaceHeadSnapshot,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import type { WorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { TopBarSyncStatus } from '@/features/editor/templates/primary/TopBarSyncStatus';

const docs: WorkspaceDoc[] = [];

afterEach(async () => {
  cleanup();
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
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

describe('WorkspaceRealtimeProvider lifecycle', () => {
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

  it('retries the realtime client from the sync status and reports a failed retry', async () => {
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
        <TopBarSyncStatus />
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
          fallback={<p role='status'>Opening workspace…</p>}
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
          lastDesignAgentReceipt: null,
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
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Could not load this workspace from the server.',
    );
    expect(
      screen.getByRole('button', { name: 'Retry connection' }),
    ).toBeTruthy();
    expect(screen.queryByTestId('doc')).toBeNull();
    session.invalidate();
  });

  it('asks for an update when the sync protocol is retired before authority arrives', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.setConnectivity('failed', 'protocol-retired');
    });
    expect((await screen.findByRole('alert')).textContent).toBe(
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
    expect((await screen.findByRole('alert')).textContent).toBe(
      "You don't have access to this workspace.",
    );
    expect(screen.queryByText('Opening workspace…')).toBeNull();
    expect(screen.queryByTestId('doc')).toBeNull();
    session.invalidate();
  });

  it('leaves an ended session to the sign-in flow instead of reporting denied access', async () => {
    const { session } = await renderJoiningClient(async (options) => {
      options.head.setConnectivity('revoked', 'session-ended');
    });
    expect((await screen.findByRole('status')).textContent).toBe(
      'Opening workspace…',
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
      expect(screen.getByRole('status').textContent).toBe(
        "Can't reach the server. Still trying to open this workspace…",
      ),
    );
    expect(screen.queryByRole('alert')).toBeNull();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry connection' }));
    expect(retryConnection).toHaveBeenCalledOnce();
    act(() => head.setConnectivity('reconnecting'));
    expect(screen.getByRole('status').textContent).toBe('Opening workspace…');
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
        lastDesignAgentReceipt: null,
      });
    });
    expect((await screen.findByRole('alert')).textContent).toBe(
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
