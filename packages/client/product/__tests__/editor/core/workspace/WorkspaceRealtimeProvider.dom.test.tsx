import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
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
  it('connects the hydrated local snapshot before starting realtime, and lets a failed connection retry', async () => {
    const first = await createDoc('local-document');
    const second = await createDoc('local-document');
    const prepareDocument = vi
      .fn()
      .mockRejectedValueOnce(new Error('Server unavailable'))
      .mockResolvedValue(undefined);
    const start = vi.fn(async () => undefined);
    const createClient = vi.fn(() => ({
      start,
      dispose: vi.fn(async () => undefined),
      retryConnection: vi.fn(async () => undefined),
    }));
    const openDocument = vi
      .fn()
      .mockResolvedValueOnce(first)
      .mockResolvedValueOnce(second);
    render(
      <WorkspaceRealtimeProvider
        documentId='local-document'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v1', 'csrf-proof']}
        openDocument={openDocument}
        prepareDocument={prepareDocument}
        createClient={createClient}
      >
        <Probe />
      </WorkspaceRealtimeProvider>,
    );
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Server unavailable',
    );
    expect(createClient).not.toHaveBeenCalled();
    expect(prepareDocument).toHaveBeenCalledWith(first.captureSnapshot());
    await act(async () =>
      screen.getByRole('button', { name: 'Retry connection' }).click(),
    );
    expect((await screen.findByTestId('doc')).textContent).toBe(
      'local-document',
    );
    expect(prepareDocument).toHaveBeenLastCalledWith(second.captureSnapshot());
    expect(start).toHaveBeenCalledOnce();
  });

  it('delegates an opening failure to the route-owned failure screen without losing retry', async () => {
    const first = await createDoc('failed-document');
    const second = await createDoc('failed-document');
    const prepareDocument = vi
      .fn()
      .mockRejectedValueOnce(new Error('Document is too large'))
      .mockResolvedValue(undefined);
    const failed = vi.fn((error: Error, retry: () => void) => (
      <button type='button' onClick={retry}>
        Leave or retry: {error.message}
      </button>
    ));

    render(
      <WorkspaceRealtimeProvider
        documentId='failed-document'
        endpoint='wss://crystal.test/realtime/workspace'
        webSocketProtocols={['crystal-workspace-v1', 'csrf-proof']}
        openDocument={vi
          .fn()
          .mockResolvedValueOnce(first)
          .mockResolvedValueOnce(second)}
        prepareDocument={prepareDocument}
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
