import {
  AgentSessionProvider,
  useOptionalAgentSessionService,
} from '@/features/agent/context/AgentSessionContext';
import type { AgentSessionService } from '@/features/agent/application/agentSessionService';
import { WorkspaceDoc } from '@repo/workspace';
import {
  DocumentSyncProvider,
  useDocumentSync,
} from '@/features/editor/core/workspace/documentSync/DocumentSyncProvider';
import { signedInProductAuth } from '../auth/_testProductRuntime';
import {
  WorkspaceRealtimeScope,
  useWorkspaceRealtimeConfiguration,
  useWorkspaceResourceTransport,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import {
  WorkspaceHeadProvider,
  WorkspaceConnectionProvider,
  useOptionalWorkspaceHeadStore,
  useOptionalWorkspaceConnection,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { createWorkspaceHeadController } from '@/features/editor/core/workspace/workspaceHead';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createWorkspaceDocumentService } from '@/features/workspace-runtime/workspaceDocumentService';
import { WorkspaceRuntimeProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { getWorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { runWorkspaceAction } from '@/features/editor/core/workspace/workspaceActions';
import { createTestNode } from '@repo/engine/testing';
import { localLibraryFixture } from './_library';
const realtime = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('No cloud transport allowed');
  }),
);
vi.mock('@/features/editor/core/workspace/workspaceRealtimeClient', () => ({
  createWorkspaceRealtimeClient: realtime,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function Probe() {
  return <p>{useWorkspaceDoc().id}</p>;
}
it('local_open_never_constructs_realtime and edits reopen from its journal', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const first = await service.open(lib.ref, new AbortController().signal);
  const page = first.doc.getPages()[0]!;
  const node = { ...createTestNode('rect'), id: 'node', name: 'Before' };
  await runWorkspaceAction(first.doc, 'Add', (mutation) =>
    mutation.scene(page.id).addNode(node),
  );
  await runWorkspaceAction(first.doc, 'Rename', (mutation) =>
    mutation.scene(page.id).updateNode('node', { name: 'After restart' }),
  );
  await first.close();
  const reopened = await service.open(lib.ref, new AbortController().signal);
  expect(reopened.doc.getPages()[0]!.sceneGraph.getNode('node')?.name).toBe(
    'After restart',
  );
  expect(reopened.durability).toBe('disk');
  expect(realtime).not.toHaveBeenCalled();
  await reopened.close();
});
it('two local views share one document and retain its authority until the last close', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const one = await service.open(lib.ref, new AbortController().signal),
    two = await service.open(lib.ref, new AbortController().signal);
  expect(one.doc).toBe(two.doc);
  await one.close();
  expect(getWorkspaceEditAuthority(two.doc)?.getSnapshot().status).toBe('edit');
  expect(lib.close).not.toHaveBeenCalled();
  await two.close();
  expect(lib.close).toHaveBeenCalledOnce();
});
it('failed disk hydration renders a local failure without creating an empty seed', async () => {
  const lib = localLibraryFixture();
  lib.journal.load = vi.fn(async () => {
    throw new Error('LIBRARY_CORRUPT');
  });
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  render(
    <WorkspaceRuntimeProvider reference={lib.ref} service={service}>
      <Probe />
    </WorkspaceRuntimeProvider>,
  );
  expect((await screen.findByRole('alert')).textContent).toContain(
    'local library',
  );
  expect(lib.journal.append).not.toHaveBeenCalled();
  expect(realtime).not.toHaveBeenCalled();
});

it('a local URL cannot open a missing document or manufacture a missing native capability', async () => {
  const lib = localLibraryFixture();
  await expect(
    createWorkspaceDocumentService({}).open(
      lib.ref,
      new AbortController().signal,
    ),
  ).rejects.toThrow('LOCAL_LIBRARY_UNAVAILABLE');
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  await expect(
    service.open(
      { ...lib.ref, workspaceId: 'missing' },
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  expect(lib.journal.append).not.toHaveBeenCalled();
});
it('checks the native account lease again before borrowing an already open document', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const first = await service.open(lib.ref, new AbortController().signal);
  vi.mocked(lib.host.open).mockRejectedValueOnce(new Error('Account retired'));
  await expect(
    service.open(lib.ref, new AbortController().signal),
  ).rejects.toThrow();
  await first.close();
});
it('a pending second borrower prevents the first close from destroying its document', async () => {
  const lib = localLibraryFixture();
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const first = await service.open(lib.ref, new AbortController().signal);
  const lease = await lib.host.open(
    lib.ref.origin.accountId,
    lib.ref.origin.libraryId,
  );
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.mocked(lib.host.open).mockResolvedValueOnce({
    ...lease,
    async close() {
      entered();
      await gate;
      await lease.close();
    },
  });
  const pending = service.open(lib.ref, new AbortController().signal);
  await started;
  await first.close();
  release();
  const second = await pending;
  expect(second.doc.getPages()).toHaveLength(1);
  await second.close();
});
it('a local view nested inside full clears inherited server heads and transports', async () => {
  const lib = localLibraryFixture(),
    service = createWorkspaceDocumentService({ localLibrary: lib.host });
  function ContextProbe() {
    const doc = useWorkspaceDoc();
    return (
      <p data-testid='contexts'>
        {JSON.stringify({
          doc: doc.id,
          sync: useDocumentSync(),
          head: useOptionalWorkspaceHeadStore(),
          connection: useOptionalWorkspaceConnection(),
          configuration: useWorkspaceRealtimeConfiguration(),
          transport: useWorkspaceResourceTransport(doc) ?? null,
        })}
      </p>
    );
  }
  const unused = async (): Promise<never> => {
    throw new Error('No local sync');
  };
  const sync = () => ({
    start: () => () => {},
    ensureConnected: () => () => {},
    waitForReady: unused,
    enqueueLargeUpdate: unused,
    waitForPendingUpdates: unused,
  });
  render(
    <DocumentSyncProvider
      session={signedInProductAuth().session}
      createDocumentSync={sync}
    >
      <WorkspaceRealtimeScope
        configuration={{
          endpoint: 'wss://full.example/realtime/workspace',
          webSocketProtocols: ['test-protocol'],
        }}
      >
        <WorkspaceHeadProvider
          value={createWorkspaceHeadController('hosted-parent').store}
        >
          <WorkspaceConnectionProvider value={{ retry: () => {} }}>
            <WorkspaceRuntimeProvider reference={lib.ref} service={service}>
              <ContextProbe />
            </WorkspaceRuntimeProvider>
          </WorkspaceConnectionProvider>
        </WorkspaceHeadProvider>
      </WorkspaceRealtimeScope>
    </DocumentSyncProvider>,
  );
  expect(
    JSON.parse((await screen.findByTestId('contexts')).textContent ?? ''),
  ).toEqual({
    doc: 'same-id',
    sync: null,
    head: null,
    connection: null,
    configuration: null,
    transport: null,
  });
});
it('reopening an imported document while its handoff is warm reuses its local authority', async () => {
  const lib = localLibraryFixture();
  const warm = await WorkspaceDoc.open({
    workspaceId: lib.ref.workspaceId,
    storage: lib.storage.forDocument(lib.ref.workspaceId),
  });
  const service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const preview = await service.open(lib.ref, new AbortController().signal);
  await preview.close();
  const editor = await service.open(lib.ref, new AbortController().signal);
  expect(editor.doc).toBe(warm);
  expect(getWorkspaceEditAuthority(editor.doc)?.getSnapshot().status).toBe(
    'edit',
  );
  await editor.close();
  await warm.destroy();
});
it('a local document inherits the account agent service instead of clearing it', async () => {
  const lib = localLibraryFixture(),
    service = createWorkspaceDocumentService({ localLibrary: lib.host });
  const agent = {} as AgentSessionService;
  function AgentProbe() {
    useWorkspaceDoc();
    return (
      <p data-testid='agent'>
        {useOptionalAgentSessionService() === agent ? 'same' : 'different'}
      </p>
    );
  }
  render(
    <AgentSessionProvider service={agent}>
      <WorkspaceRuntimeProvider reference={lib.ref} service={service}>
        <AgentProbe />
      </WorkspaceRuntimeProvider>
    </AgentSessionProvider>,
  );
  expect((await screen.findByTestId('agent')).textContent).toBe('same');
});
