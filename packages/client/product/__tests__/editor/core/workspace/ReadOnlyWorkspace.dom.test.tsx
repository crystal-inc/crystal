import { renderWithDoc } from '../../../_test-utils';
import { createNode } from '@repo/engine/nodes';
import { nodeSceneTargets } from '@repo/engine/scene';
import { useSelectionShortcuts } from '@/features/editor/core/hooks/useSelectionShortcuts';
import { attachSceneGraph } from '@/features/editor/core/stores/scene';
import { useSelectionStore } from '@/features/editor/core/stores/selection';
import { createSceneSelection } from '@/features/editor/core/selection/sceneSelection';
import { setCurrentDoc } from '@/features/editor/core/engine/currentDoc';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceTesting } from '@repo/workspace/testing';
import type { WorkspaceDoc } from '@repo/workspace';
import {
  WorkspaceRealtimeProvider,
  type WorkspaceAccessReadResult,
} from '@/features/editor/core/workspace/WorkspaceRealtimeProvider';
import type { WorkspaceRealtimeClientOptions } from '@/features/editor/core/workspace/workspaceRealtimeClient';
import { useWorkspaceDoc } from '@/features/editor/core/workspace/WorkspaceDocContext';
import { useUndo } from '@/features/editor/core/workspace/useUndo';
import type { WorkspaceAccess } from '@/features/editor/core/workspace/workspaceEditAuthority';

const docs: WorkspaceDoc[] = [];
afterEach(async () => {
  cleanup();
  setCurrentDoc(null);
  await Promise.all(docs.splice(0).map((doc) => doc.destroy()));
});
function Content() {
  const doc = useWorkspaceDoc();
  const undo = useUndo(doc);
  return (
    <>
      <p>Private document contents</p>
      <button disabled={!undo.canUndo} onClick={undo.undo}>
        Undo
      </button>
    </>
  );
}
const access = (canView: boolean, canEdit: boolean): WorkspaceAccess => ({
  capabilities: { canView, canEdit },
  authorizationVersion: 'live-server-version',
});
it('waits for actual access before exposing cached private contents, then retires an open revoked document and its subscriptions', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  let finish!: (value: WorkspaceAccess) => void;
  const readAccess = vi.fn(
    () =>
      new Promise<WorkspaceAccess>((resolve) => {
        finish = resolve;
      }),
  );
  let options!: WorkspaceRealtimeClientOptions;
  const dispose = vi.fn(async () => undefined);
  const destroy = vi.spyOn(doc, 'destroy');
  let refresh!: () => void;
  const unsubscribe = vi.fn();
  render(
    <WorkspaceRealtimeProvider
      documentId={doc.id}
      endpoint='wss://crystal.test/realtime/workspace'
      webSocketProtocols={['crystal-workspace-v2', 'proof']}
      openDocument={async () => doc}
      readAccess={readAccess}
      subscribeAccessChanges={(listener) => {
        refresh = listener;
        return unsubscribe;
      }}
      createClient={(input) => {
        options = input;
        return {
          start: async () => undefined,
          retryConnection: async () => undefined,
          dispose,
        };
      }}
      fallback={<p>Checking access</p>}
      failed={() => <p>Access removed</p>}
    >
      <Content />
    </WorkspaceRealtimeProvider>,
  );
  expect(screen.queryByText('Private document contents')).toBeNull();
  await waitFor(() => expect(readAccess).toHaveBeenCalledOnce());
  await act(async () => {
    finish(access(true, false));
  });
  expect(await screen.findByText('Private document contents')).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Undo' }).hasAttribute('disabled'),
  ).toBe(true);
  readAccess.mockResolvedValue(access(false, false));
  await act(async () => {
    refresh();
  });
  expect(await screen.findByText('Access removed')).toBeTruthy();
  expect(screen.queryByText('Private document contents')).toBeNull();
  await waitFor(() => expect(dispose).toHaveBeenCalledOnce());
  await waitFor(() => expect(destroy).toHaveBeenCalledOnce());
  expect(unsubscribe).toHaveBeenCalledOnce();
  expect(options).toBeDefined();
});
it('refreshes actual current edit rights on the existing permissionChanged and reconnect callback', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  const readAccess = vi.fn(async () => access(true, true));
  let options!: WorkspaceRealtimeClientOptions;
  render(
    <WorkspaceRealtimeProvider
      documentId={doc.id}
      endpoint='wss://crystal.test/realtime/workspace'
      webSocketProtocols={['crystal-workspace-v2', 'proof']}
      openDocument={async () => doc}
      readAccess={readAccess}
      createClient={(input) => {
        options = input;
        return {
          start: async () => undefined,
          retryConnection: async () => undefined,
          dispose: async () => undefined,
        };
      }}
    >
      <Content />
    </WorkspaceRealtimeProvider>,
  );
  await screen.findByText('Private document contents');
  const { getWorkspaceEditAuthority } =
    await import('@/features/editor/core/workspace/workspaceEditAuthority');
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('view');
  await act(async () => {
    options.head?.publishApplied({
      generation: 3,
      serverSequence: 0,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
  });
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('edit');
  await act(async () => {
    options.head?.setConnectivity('offline');
  });
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('edit');
  readAccess.mockRejectedValueOnce(new Error('Offline'));
  await act(async () => {
    await expect(options.refreshAccess?.('reconnect')).rejects.toThrow(
      'Offline',
    );
  });
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('edit');
  const authority = getWorkspaceEditAuthority(doc)!;
  const transitions: string[] = [];
  const stopObserving = authority.subscribe(() =>
    transitions.push(authority.getSnapshot().status),
  );
  try {
    // A cap2 room role cannot replace granular current resource capabilities.
    readAccess.mockResolvedValueOnce({
      ...access(true, true),
      authorizationVersion: 'same-role-new-capabilities',
    });
    await act(async () => {
      await options.refreshAccess?.({
        kind: 'room-permission',
        access: 'editor',
      });
    });
    expect(transitions).toEqual(['view', 'edit']);
    expect(authority.getSnapshot().authorizationVersion).toBe(
      'same-role-new-capabilities',
    );
  } finally {
    stopObserving();
  }
  readAccess.mockResolvedValue(access(true, false));
  await act(async () => {
    await options.refreshAccess?.();
  });
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('view');
});

it('an explicit legacy capability still waits for authenticated room access before exposing cached private content or edit', async () => {
  const doc = await WorkspaceTesting.open({ workspaceId: crypto.randomUUID() });
  docs.push(doc);
  let options!: WorkspaceRealtimeClientOptions;
  let refresh!: () => void;
  const retryConnection = vi.fn(async () => undefined);
  const openDocument = vi.fn(async () => doc);
  const readAccess = vi.fn(
    async (): Promise<WorkspaceAccessReadResult> => ({
      kind: 'legacy-realtime',
    }),
  );
  const mounted = render(
    <WorkspaceRealtimeProvider
      documentId={doc.id}
      cacheKey='unused-v2-cache'
      endpoint='wss://crystal.test/realtime/workspace'
      webSocketProtocols={['crystal-workspace-v2', 'proof']}
      openDocument={openDocument}
      readAccess={readAccess}
      subscribeAccessChanges={(listener) => {
        refresh = listener;
        return () => undefined;
      }}
      createClient={(input) => {
        options = input;
        return {
          start: async () => undefined,
          retryConnection,
          dispose: async () => undefined,
        };
      }}
      fallback={<p>Checking legacy access</p>}
    >
      <Content />
    </WorkspaceRealtimeProvider>,
  );
  await waitFor(() => expect(options).toBeDefined());
  expect(openDocument).toHaveBeenCalledWith({
    workspaceId: doc.id,
    onFreshDocument: undefined,
    backend: 'yjs',
  });
  expect(screen.queryByText('Private document contents')).toBeNull();
  const { getWorkspaceEditAuthority } =
    await import('@/features/editor/core/workspace/workspaceEditAuthority');
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('view');
  await act(async () => {
    options.head.publishApplied({
      generation: 1,
      serverSequence: 0,
      stateHash: `sha256:${'a'.repeat(64)}`,
    });
    options.onRoomAccess?.('viewer');
  });
  expect(await screen.findByText('Private document contents')).toBeTruthy();
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('view');
  await act(async () => {
    options.onRoomAccess?.('editor');
  });
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('edit');
  const authority = getWorkspaceEditAuthority(doc)!;
  const transitions: string[] = [];
  const stopObserving = authority.subscribe(() =>
    transitions.push(authority.getSnapshot().status),
  );
  try {
    const reads = readAccess.mock.calls.length;
    await act(async () => {
      await options.refreshAccess?.({
        kind: 'room-permission',
        access: 'editor',
      });
      options.onRoomAccess?.('editor');
    });
    expect(transitions).toEqual([]);
    expect(readAccess).toHaveBeenCalledTimes(reads);
    const downgrade = options.refreshAccess?.({
      kind: 'room-permission',
      access: 'viewer',
    });
    expect(authority.getSnapshot().status).toBe('view');
    await act(async () => {
      await downgrade;
      options.onRoomAccess?.('viewer');
    });
    expect(authority.getSnapshot().status).toBe('view');
    let finishRead!: (value: WorkspaceAccessReadResult) => void;
    readAccess.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = resolve;
        }),
    );
    const checking = options.refreshAccess?.('reconnect');
    await act(async () => {
      await options.refreshAccess?.({
        kind: 'room-permission',
        access: 'viewer',
      });
      options.onRoomAccess?.('viewer');
      finishRead(access(true, true));
      await checking;
    });
    // A resource read begun before the newer room downgrade cannot regrant edit.
    expect(authority.getSnapshot().status).toBe('view');
    await act(async () => options.onRoomAccess?.('editor'));
    expect(authority.getSnapshot().status).toBe('edit');
  } finally {
    stopObserving();
  }
  await act(async () => refresh());
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('view');
  expect(retryConnection).toHaveBeenCalledExactlyOnceWith({
    refreshAdmission: true,
  });
  // The capability marker cannot restore edit; only fresh room authority can.
  await act(async () => options.onRoomAccess?.('viewer'));
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('view');
  await act(async () => refresh());
  expect(retryConnection).toHaveBeenCalledTimes(2);
  await act(async () => options.onRoomAccess?.('editor'));
  expect(getWorkspaceEditAuthority(doc)?.getSnapshot().status).toBe('edit');
  let rejectRead!: (error: Error) => void;
  readAccess.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        rejectRead = reject;
      }),
  );
  const checking = options.refreshAccess?.('reconnect');
  await act(async () => {
    await options.refreshAccess?.({
      kind: 'room-permission',
      access: 'editor',
    });
    options.onRoomAccess?.('editor');
    rejectRead(Object.assign(new Error('Access denied'), { status: 403 }));
    await checking;
  });
  // The unchanged room hint cannot discard an independent resource denial.
  expect(authority.getSnapshot().status).toBe('revoked');
  mounted.unmount();
  await waitFor(() => expect(authority.getSnapshot().status).toBe('revoked'));
  const reads = readAccess.mock.calls.length;
  await options.refreshAccess?.({ kind: 'room-permission', access: 'editor' });
  options.onRoomAccess?.('editor');
  expect(authority.getSnapshot().status).toBe('revoked');
  expect(readAccess).toHaveBeenCalledTimes(reads);
});

it('viewer alignment shortcuts preserve the revision while select-all still works', async () => {
  function Shortcuts() {
    useSelectionShortcuts();
    return null;
  }
  const { doc, user } = await renderWithDoc(<Shortcuts />);
  docs.push(doc);
  const graph = doc.getPages()[0]!.sceneGraph;
  attachSceneGraph(graph);
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 10, y: 0, width: 10, height: 10, rotation: 0 },
    }),
    id: 'a',
  });
  graph.addNode({
    ...createNode('rect', {
      transform: { x: 100, y: 0, width: 10, height: 10, rotation: 0 },
    }),
    id: 'b',
  });
  useSelectionStore.setState({
    selection: createSceneSelection(nodeSceneTargets(['a', 'b'])),
  });
  const { bindWorkspaceEditAuthority, createWorkspaceEditAuthority } =
    await import('@/features/editor/core/workspace/workspaceEditAuthority');
  bindWorkspaceEditAuthority(
    doc,
    createWorkspaceEditAuthority(access(true, false)),
  );
  const revision = doc.getRevision();
  await user.keyboard('{Alt>}a{/Alt}');
  expect(doc.getRevision()).toBe(revision);
  expect(graph.getNode('b')!.components.transform.x).toBe(100);
  useSelectionStore.setState({ selection: createSceneSelection([]) });
  const meta = navigator.platform.startsWith('Mac') ? 'Meta' : 'Control';
  await user.keyboard(`{${meta}>}a{/${meta}}`);
  expect(useSelectionStore.getState().selection.targets).toHaveLength(2);
  expect(doc.getRevision()).toBe(revision);
});
