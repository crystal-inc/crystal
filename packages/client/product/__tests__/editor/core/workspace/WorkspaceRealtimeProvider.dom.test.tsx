import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  WorkspaceRealtimeProvider,
  type WorkspaceRealtimeProviderClientFactory,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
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
        webSocketProtocols={['crystal-workspace-v1', 'csrf-proof']}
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
        webSocketProtocols={['crystal-workspace-v1', 'csrf-proof']}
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
    await user.click(
      await screen.findByRole('button', { name: 'Retry sync' }),
    );
    expect(retryConnection).toHaveBeenCalledOnce();
    await waitFor(() => expect(onError).toHaveBeenCalledWith(failure));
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
        webSocketProtocols={['crystal-workspace-v1', 'csrf-proof']}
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
        webSocketProtocols={['crystal-workspace-v1', 'csrf-proof']}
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
        webSocketProtocols={['crystal-workspace-v1', 'csrf-proof']}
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
