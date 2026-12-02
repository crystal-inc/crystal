import { useSyncExternalStore } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { WorkspaceDoc } from '@repo/workspace';
import { useMountEffect } from '@repo/shared/react';
import { Toaster } from '@repo/ui-kit/feedback/Toaster';
import { clearAllToasts } from '@repo/ui-kit/feedback/notify';
import {
  WorkspaceRealtimeProvider,
  WorkspaceRealtimeScope,
  type WorkspaceRealtimeProviderProps,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import { getWorkspaceEditAuthority } from '@/features/editor/core/workspace/workspaceEditAuthority';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import {
  rememberDocumentFormat,
  __forgetDocumentFormats,
} from '@/features/editor/core/workspace/documentFormat';
import {
  DOC,
  ENDPOINT,
  FakeSocket,
  serverWithWorkspace,
} from './_compactFakeServer';

let acquired: WorkspaceDoc;
function AccessProbe({ name = 'access' }: { name?: string }) {
  const document = useWorkspaceDoc();
  useMountEffect(() => {
    acquired = document;
  });
  const authority = getWorkspaceEditAuthority(document)!;
  const access = useSyncExternalStore(
    authority.subscribe,
    authority.getSnapshot,
  );
  return (
    <p>
      {name}:{access.status}
    </p>
  );
}

afterEach(async () => {
  cleanup();
  clearAllToasts();
  __forgetDocumentFormats();
  await waitFor(() => expect(acquired.ydoc.isDestroyed).toBe(true));
});

async function editorFixture() {
  rememberDocumentFormat(DOC, 'compact');
  const { server } = await serverWithWorkspace();
  let failAccess = false;
  let canEdit = true;
  let invalidate = () => {};
  const readAccess = vi.fn(async () => {
    if (failAccess) throw new TypeError('Network unavailable');
    return {
      authorizationVersion: canEdit ? 'owner-edit' : 'view-only',
      capabilities: { canView: true, canEdit },
    };
  });
  const props: Omit<WorkspaceRealtimeProviderProps, 'children'> = {
    documentId: DOC,
    cacheKey: crypto.randomUUID(),
    endpoint: ENDPOINT,
    webSocketProtocols: ['crystal-workspace-v3', 'proof'],
    readAccess,
    reauthorizeWebSocketProtocols: async () => [
      'crystal-workspace-v3',
      'rotated-proof',
    ],
    subscribeAccessChanges: (refresh) => {
      invalidate = refresh;
      return () => {};
    },
    fetchDocument: server.fetch,
    compactClientOptions: {
      webSocketFactory: () => new FakeSocket(server),
      reconnectBackoff: {
        schedule: (reconnect) => {
          queueMicrotask(reconnect);
          return () => {};
        },
        reset: () => {},
      },
    },
    onError: vi.fn(),
  };
  return {
    server,
    props,
    readAccess,
    invalidate: () => invalidate(),
    failAccess: () => {
      failAccess = true;
    },
    recoverAccess: (editable = true) => {
      failAccess = false;
      canEdit = editable;
    },
  };
}

it.each([
  { canEdit: true, closeCode: 1006 },
  { canEdit: false, closeCode: 1006 },
  { canEdit: true, closeCode: 4401 },
  { canEdit: false, closeCode: 4401 },
])(
  'rechecks resource access after a compact reconnect and applies current canEdit=$canEdit after close $closeCode',
  async ({ canEdit, closeCode }) => {
    const fixture = await editorFixture();
    render(
      <>
        <Toaster />
        <WorkspaceRealtimeProvider {...fixture.props}>
          <AccessProbe />
        </WorkspaceRealtimeProvider>
      </>,
    );
    await screen.findByText('access:edit');
    fixture.failAccess();
    act(() => fixture.invalidate());
    await screen.findByText('Access could not be checked. Editing is paused.');
    fixture.recoverAccess(canEdit);
    const oldSocket = [...fixture.server.sockets][0]!;
    act(() => oldSocket.close(closeCode, 'Connection interrupted'));
    await waitFor(() => expect(fixture.readAccess).toHaveBeenCalledTimes(3));
    await screen.findByText(canEdit ? 'access:edit' : 'access:view');
    // The toast leaves with Sonner's exit animation.
    await waitFor(() =>
      expect(
        screen.queryByText('Access could not be checked. Editing is paused.'),
      ).toBeNull(),
    );
    const edit = () =>
      acquired
        .getPages()[0]!
        .sceneGraph.updateNode('server-node', { name: 'After reconnect' });
    if (canEdit) expect(edit).not.toThrow();
    else expect(edit).toThrow('This workspace is currently read only.');
  },
);

it('rechecks the retained canonical resource when the main view reopens after an access read failed', async () => {
  const fixture = await editorFixture();
  function Views({ main }: { main: boolean }) {
    return (
      <WorkspaceRealtimeScope configuration={fixture.props}>
        {main ? (
          <WorkspaceRealtimeProvider key='main' {...fixture.props}>
            <AccessProbe name='main' />
          </WorkspaceRealtimeProvider>
        ) : null}
        <WorkspaceRealtimeProvider key='side' {...fixture.props}>
          <AccessProbe name='side' />
        </WorkspaceRealtimeProvider>
      </WorkspaceRealtimeScope>
    );
  }
  const view = render(<Views main />);
  await screen.findByText('main:edit');
  await screen.findByText('side:edit');
  const retainedDocument = acquired;
  fixture.failAccess();
  act(() => fixture.invalidate());
  await screen.findByText('main:view');
  await screen.findByText('side:view');
  fixture.recoverAccess();
  view.rerender(<Views main={false} />);
  await screen.findByText('side:view');
  const readsBefore = fixture.readAccess.mock.calls.length;
  view.rerender(<Views main />);
  await screen.findByText('main:edit');
  await screen.findByText('side:edit');
  expect(fixture.readAccess).toHaveBeenCalledTimes(readsBefore + 2);
  expect(acquired).toBe(retainedDocument);
  expect(fixture.server.sockets.size).toBe(1);
  expect(() =>
    acquired
      .getPages()[0]!
      .sceneGraph.updateNode('server-node', { name: 'After reopening' }),
  ).not.toThrow();
});

it('opens another document without waiting for an abandoned initial access request', async () => {
  const fixture = await editorFixture();
  let finishAccess = () => {};
  const pendingAccess = new Promise<{
    authorizationVersion: string;
    capabilities: { canView: boolean; canEdit: boolean };
  }>((resolve) => {
    finishAccess = () =>
      resolve({
        authorizationVersion: 'abandoned',
        capabilities: { canView: true, canEdit: true },
      });
  });
  const readPending = vi.fn(() => pendingAccess);
  const releaseOrigin = vi.fn();
  function Views({ pending }: { pending: boolean }) {
    return (
      <WorkspaceRealtimeScope configuration={fixture.props}>
        {pending ? (
          <WorkspaceRealtimeProvider
            key='pending'
            {...fixture.props}
            documentId='abandoned-document'
            readAccess={readPending}
            releaseOrigin={releaseOrigin}
          >
            <AccessProbe />
          </WorkspaceRealtimeProvider>
        ) : (
          <WorkspaceRealtimeProvider key='ready' {...fixture.props}>
            <AccessProbe />
          </WorkspaceRealtimeProvider>
        )}
      </WorkspaceRealtimeScope>
    );
  }
  const view = render(<Views pending />);
  await waitFor(() => expect(readPending).toHaveBeenCalledOnce());
  view.rerender(<Views pending={false} />);
  await screen.findByText('access:edit');
  expect(fixture.readAccess).toHaveBeenCalledOnce();
  await act(async () => finishAccess());
  await waitFor(() => expect(releaseOrigin).toHaveBeenCalledOnce());
});
