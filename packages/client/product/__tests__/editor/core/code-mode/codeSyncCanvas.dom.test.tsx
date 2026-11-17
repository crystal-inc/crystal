import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import {
  codeSyncDesignKey,
  type CodeSyncDesign,
  type CodeSyncListResult,
  type CodeSyncTarget,
} from '@repo/api-contracts';
import { createTestNode } from '@repo/engine/testing';
import { nodeSceneTarget } from '@repo/engine/scene';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import type { WorkspaceId } from '@repo/workspace';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { useAgentEditorContext } from '@/features/agent/hooks/useAgentEditorContext';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { CodeSyncProvider } from '@/features/editor/core/code-mode/CodeSyncContext';
import { duplicateNodes } from '@/features/editor/core/operations/duplicateNodes';
import { CodeCanvasToolbar } from '@/features/editor/templates/primary/CodeCanvasToolbar';
import { SidebarHomeView } from '@/features/editor/templates/primary/SidebarHomeView';
import type { WorkSpaceValue } from '@/features/editor/templates/primary/WorkSpaceContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import {
  WorkspaceDocProvider,
  WorkspaceDocumentBindingProvider,
} from '@/features/editor/core/workspace/WorkspaceDocContext';
import { CodeCanvasOverlay } from '@/features/editor/ui/editor/components/CodeCanvasOverlay';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import * as platform from '@/platform';
import type { LocalAiHost } from '@/platform/ClientHost';
import { signedInProductAuth } from '@test/features/auth/_testProductRuntime';
import { createFakeAgentSessionService } from '@test/features/agent/_fakeAgentSessionService';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '@test/features/workspace-catalog/_fakeCatalog';

const { startChat } = vi.hoisted(() => ({
  startChat: vi.fn<WorkSpaceValue['startChat']>(),
}));
vi.mock(
  '@/features/editor/templates/primary/WorkSpaceContext',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@/features/editor/templates/primary/WorkSpaceContext')
    >()),
    useWorkSpace: () => ({ codeModelId: 'local-model', startChat }),
  }),
);

const ordinaryChatSelection = vi.fn();

function ChatSelectionProbe() {
  const capture = useAgentEditorContext();
  return (
    <button onClick={() => ordinaryChatSelection(capture())}>
      Capture chat selection
    </button>
  );
}

const disposers: (() => unknown | Promise<unknown>)[] = [];
afterEach(async () => {
  cleanup();
  for (const dispose of disposers.splice(0).reverse()) await dispose();
  vi.restoreAllMocks();
});

async function mount({
  withToolbar = false,
  withLegacyProject = false,
  withLayers = false,
  initiallyConnected = true,
} = {}) {
  startChat.mockReset();
  ordinaryChatSelection.mockReset();
  const workspaceId = crypto.randomUUID() as WorkspaceId;
  const workspace = await WorkspaceTesting.open({ workspaceId });
  disposers.push(() => workspace.destroy());
  const page = workspace.getPages()[0]!;
  const frame = { ...createTestNode('frame'), name: 'Home' };
  const nested = { ...createTestNode('frame'), name: 'Checkout' };
  page.sceneGraph.addNode(frame);
  page.sceneGraph.addNode(nested, frame.id);
  const canvas = createPageCanvasSession(
    workspace,
    page,
    {
      viewId: 'main-canvas',
      paneId: 'main',
      resource: { kind: 'canvas', key: workspace.id },
    },
    () => true,
  );
  disposers.push(() => canvas.close());
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  disposers.push(() => client.clear());
  const fake = createFakeAgentSessionService();
  disposers.push(() => fake.service.dispose());
  let publishAgentChange = () => {};
  vi.spyOn(fake.service, 'subscribeProjectChanges').mockImplementation(
    (_id, listener) => {
      publishAgentChange = listener;
      return () => {
        publishAgentChange = () => {};
      };
    },
  );
  const auth = signedInProductAuth();
  const { catalog, identity } = createFakeWorkspaceCatalog();
  const origin = {
    kind: 'local',
    libraryId: 'local-library',
    accountId: fakeUserId,
  } as const;
  await catalog.createWorkspace({
    id: workspaceId,
    actorId: fakeUserId,
    at: 1,
    name: 'Design',
    location: { kind: 'project', projectId: fakeProjectId, teamId: fakeTeamId },
  });
  const design = { kind: 'node', pageId: page.id, nodeId: frame.id } as const;
  const nestedDesign = { ...design, nodeId: nested.id };
  const projectId = 'current-connection';
  const legacyId = 'legacy-connection';
  let project = {
    id: withLegacyProject ? legacyId : projectId,
    name: 'App',
    directory: '/source',
    workspaceId: workspace.id,
    connected: true as const,
    legacyConnection: withLegacyProject ? (true as const) : undefined,
  };
  let connected = initiallyConnected;
  let mappings: CodeSyncListResult['sync'] = [];
  const observedFingerprints = new Map<string, string | null>();
  const store = (address: CodeSyncDesign, targets: CodeSyncTarget[]) => {
    mappings = mappings.filter(
      ({ design }) =>
        design.kind !== 'node' ||
        address.kind !== 'node' ||
        design.nodeId !== address.nodeId,
    );
    const status =
      targets.length === 0
        ? null
        : targets.every(({ verification }) => verification === 'matches')
          ? 'in_sync'
          : 'out_of_sync';
    if (status) mappings.push({ design: address, targets, status });
    return { targets, status } as const;
  };
  const codeProject = vi.fn<NonNullable<LocalAiHost['codeProject']>>(
    async (_documentId, input) => {
      switch (input.action) {
        case 'list_workspace':
          return {
            workspaceProjects: connected
              ? [
                  project,
                  ...(withToolbar
                    ? [
                        {
                          id: 'side-project',
                          name: 'Experiment',
                          directory: '/experiment',
                          workspaceId: workspace.id,
                        },
                      ]
                    : []),
                ]
              : [],
          };
        case 'list_sync':
          return { sync: mappings };
        case 'observe_sync': {
          for (const { design, designFingerprint } of input.observations) {
            const key = codeSyncDesignKey(design);
            const previous = observedFingerprints.get(key);
            observedFingerprints.set(key, designFingerprint);
            if (previous !== undefined && previous !== designFingerprint)
              mappings = mappings.map((entry) =>
                codeSyncDesignKey(entry.design) === key &&
                entry.status === 'in_sync'
                  ? {
                      ...entry,
                      status: 'out_of_sync',
                      reasonCode: 'changed_design',
                    }
                  : entry,
              );
          }
          return { sync: mappings };
        }
        case 'set_main':
          expect(input.projectId).toBe(legacyId);
          project = { ...project, id: projectId, legacyConnection: undefined };
          return { project: { ...project, status: 'ready' } };
        case 'save_sync': {
          const { design, targetId, location, files, verification } = input;
          observedFingerprints.set(
            codeSyncDesignKey(design),
            input.designFingerprint,
          );
          const previous = mappings.find(
            (item) => JSON.stringify(item.design) === JSON.stringify(design),
          );
          return store(design, [
            ...(previous?.targets.filter(
              (target) => target.targetId !== targetId,
            ) ?? []),
            { targetId, location, files, verification },
          ]);
        }
        case 'remove_sync': {
          const previous = mappings.find(
            (item) =>
              JSON.stringify(item.design) === JSON.stringify(input.design),
          );
          return store(
            input.design,
            previous?.targets.filter(
              ({ targetId }) => targetId !== input.targetId,
            ) ?? [],
          );
        }
        default:
          throw new Error(`Unexpected action ${input.action}`);
      }
    },
  );
  const host = platform.getClientHost();
  const unexpectedLocalAiCall = () => {
    throw new Error('This fixture only provides code project operations.');
  };
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localAi: {
      codeProject,
      bindCodeProjectScope: vi.fn().mockResolvedValue(undefined),
      bindPrincipal: unexpectedLocalAiCall,
      deviceId: unexpectedLocalAiCall,
      publicKey: unexpectedLocalAiCall,
      signDeviceChallenge: unexpectedLocalAiCall,
      discover: unexpectedLocalAiCall,
      execute: unexpectedLocalAiCall,
      acknowledge: unexpectedLocalAiCall,
      status: unexpectedLocalAiCall,
      dispose: unexpectedLocalAiCall,
    },
  });
  const user = userEvent.setup();
  const onOpenChat = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <AuthServicesProvider {...auth}>
        <WorkspaceCatalogContext
          value={{
            status: 'ready',
            value: {
              catalog,
              identity,
              origin,
              queryOptions: {
                networkMode: 'always',
                staleTime: Infinity,
                retry: false,
                refetchOnWindowFocus: false,
              },
              mutationOptions: { networkMode: 'always', retry: false },
            },
          }}
        >
          <WorkspaceDocumentBindingProvider
            value={{ ref: { workspaceId: workspace.id, origin } }}
          >
            <AgentSessionProvider service={fake.service}>
              <CanvasSessionProvider value={canvas.session}>
                <OverlayProvider>
                  <CodeSyncProvider document={workspace} active>
                    <CodeCanvasOverlay onOpenChat={onOpenChat} />
                    {withLayers ? (
                      <WorkspaceDocProvider value={workspace}>
                        <SidebarHomeView mode='code' />
                      </WorkspaceDocProvider>
                    ) : null}
                    {withToolbar ? (
                      <>
                        <CodeCanvasToolbar />
                        <ChatSelectionProbe />
                      </>
                    ) : null}
                  </CodeSyncProvider>
                </OverlayProvider>
              </CanvasSessionProvider>
            </AgentSessionProvider>
          </WorkspaceDocumentBindingProvider>
        </WorkspaceCatalogContext>
      </AuthServicesProvider>
    </QueryClientProvider>,
  );

  return {
    workspace,
    page,
    canvas,
    design,
    nestedDesign,
    user,
    projectId,
    codeProject,
    onOpenChat,
    async startScopedWork() {
      await act(async () =>
        fake.service.canvas.notePending(
          workspace.id,
          'code-chat',
          'turn',
          [nested.id],
          page.id,
          { codeWork: true },
        ),
      );
    },
    async finishScopedWork() {
      await act(async () =>
        fake.emit('code-chat', 'turn', { kind: 'turn.completed' }),
      );
    },
    async agentSaved(address: CodeSyncDesign, targets: CodeSyncTarget[]) {
      store(address, targets);
      await act(async () => publishAgentChange());
    },
    async agentConnected(address: CodeSyncDesign, targets: CodeSyncTarget[]) {
      connected = true;
      store(address, targets);
      await act(async () => publishAgentChange());
    },
    async disconnect() {
      connected = false;
      await act(async () =>
        client.invalidateQueries({
          queryKey: ['local-code-projects', fakeUserId],
        }),
      );
    },
  };
}

it('shows mappings for a newly connected project when the agent works with chat closed', async () => {
  const { agentConnected, codeProject, design } = await mount({
    initiallyConnected: false,
  });
  await waitFor(() =>
    expect(codeProject).toHaveBeenCalledWith(
      expect.any(String),
      { action: 'list_workspace' },
      expect.any(String),
      expect.anything(),
      expect.anything(),
    ),
  );
  expect(screen.queryByRole('button', { name: 'In sync · Home' })).toBeNull();
  await agentConnected(design, [
    {
      targetId: 'native',
      location: 'Home',
      files: ['Home.swift'],
      verification: 'matches',
    },
  ]);
  expect(
    await screen.findByRole('button', { name: 'In sync · Home' }),
  ).toBeTruthy();
  expect(
    codeProject.mock.calls.some(([, input]) => input.action === 'open_preview'),
  ).toBe(false);
});

it('brings component definitions and variants to the main project and keeps a nested modal available to chat', async () => {
  const { agentSaved, canvas, nestedDesign, page, projectId, user } =
    await mount({ withToolbar: true });
  const variant = {
    ...createTestNode('frame', { componentVariant: { coordinates: {} } }),
    name: 'Pressed',
  };
  const component = {
    ...createTestNode('frame', {
      componentSet: { defaultVariantId: variant.id, variantAxes: [] },
    }),
    name: 'Button',
  };
  await act(async () => {
    page.sceneGraph.addNode(component);
    page.sceneGraph.addNode(variant, component.id);
  });
  const bring = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Bring to code',
  });
  expect(
    screen.queryByRole('checkbox', { name: 'Select Checkout for code' }),
  ).toBeNull();
  const selection = canvas.session.binding.state.selection;
  await act(async () =>
    selection.getState().select(nodeSceneTarget(nestedDesign.nodeId)),
  );
  expect(bring.disabled).toBe(true);
  await user.click(
    screen.getByRole('button', { name: 'Capture chat selection' }),
  );
  expect(ordinaryChatSelection).toHaveBeenCalledWith(
    expect.objectContaining({
      pageId: page.id,
      selectedIds: [nestedDesign.nodeId],
    }),
  );

  await user.click(
    screen.getByRole('checkbox', { name: 'Select Button for code' }),
  );
  expect(bring.disabled).toBe(false);
  await act(async () => selection.getState().clearSelection());
  const variantDesign = {
    kind: 'node',
    pageId: page.id,
    nodeId: variant.id,
  } as const;
  const target = {
    targetId: 'app/button',
    location: 'Pressed button',
    files: ['Button.tsx'],
  };
  await agentSaved(variantDesign, [{ ...target, verification: 'matches' }]);
  expect(
    await screen.findByRole('button', { name: 'In sync · Pressed' }),
  ).toBeTruthy();
  expect(
    screen.queryByRole('checkbox', { name: 'Select Pressed for code' }),
  ).toBeNull();
  await act(async () =>
    selection.getState().select(nodeSceneTarget(variant.id)),
  );
  expect(bring.disabled).toBe(true);
  await user.click(
    screen.getByRole('button', { name: 'Capture chat selection' }),
  );
  expect(ordinaryChatSelection).toHaveBeenLastCalledWith(
    expect.objectContaining({
      pageId: page.id,
      selectedIds: [variant.id],
    }),
  );
  await act(async () => selection.getState().clearSelection());
  await agentSaved(variantDesign, [{ ...target, verification: 'differs' }]);
  expect(
    await screen.findByRole('button', { name: 'Out of sync · Pressed' }),
  ).toBeTruthy();
  await user.click(
    screen.getByRole('checkbox', { name: 'Select Pressed for code' }),
  );
  startChat.mockImplementationOnce((_text, _model, settled) => {
    settled?.(null);
    return true;
  });
  await user.click(bring);
  await waitFor(() =>
    expect(startChat).toHaveBeenCalledWith(
      expect.stringContaining(`connected project with ID ${projectId}`),
      'local-model',
      expect.any(Function),
      expect.objectContaining({
        editorContext: {
          mode: 'code',
          pageId: page.id,
          selectedIds: [variant.id],
        },
      }),
    ),
  );
});

it('filters Layers by the canvas status and preserves canvas state and tree expansion', async () => {
  const {
    agentSaved,
    canvas,
    codeProject,
    finishScopedWork,
    nestedDesign,
    page,
    startScopedWork,
    user,
  } = await mount({ withLayers: true });
  const { selection, viewport } = canvas.session.binding.state;
  const camera = { x: 42, y: -18, scale: 1.5 };
  const graph = page.sceneGraph;
  const transform = graph.getNode(nestedDesign.nodeId)!.components.transform;
  act(() => viewport.getState().setViewport(camera));

  const layers = within(screen.getByRole('region', { name: 'Layers' }));
  await user.click(layers.getByRole('button', { name: 'Layers' }));
  const filter = layers.getByRole('combobox', {
    name: 'Filter layers by code sync status',
  });
  const choose = async (name: string) => {
    await user.click(filter);
    await user.click(screen.getByRole('option', { name }));
  };
  const checkout = () => layers.getByRole('treeitem', { name: 'Checkout' });
  expect(filter.textContent).toBe('All layers');
  expect(
    layers
      .getByRole('treeitem', { name: 'Home' })
      .getAttribute('aria-expanded'),
  ).toBe('false');
  expect(layers.queryByRole('treeitem', { name: 'Checkout' })).toBeNull();

  await agentSaved(nestedDesign, [
    {
      targetId: 'web',
      location: '/checkout',
      files: ['Checkout.tsx'],
      verification: 'matches',
    },
    {
      targetId: 'native',
      location: 'Checkout',
      files: ['Checkout.swift'],
      verification: 'differs',
    },
  ]);
  const badge = (status: string) =>
    screen.findByRole('button', { name: `${status} · Checkout` });
  await badge('Out of sync');
  await choose('Out of sync');
  expect(layers.getAllByRole('treeitem')).toEqual([checkout()]);
  expect(selection.getState().selection.targets.size).toBe(0);
  await user.click(checkout());
  const selected = selection.getState().selection;
  expect([...selected.targets.values()]).toEqual([
    nodeSceneTarget(nestedDesign.nodeId),
  ]);

  await choose('All layers');
  expect(
    layers
      .getByRole('treeitem', { name: 'Home' })
      .getAttribute('aria-expanded'),
  ).toBe('false');
  expect(layers.queryByRole('treeitem', { name: 'Checkout' })).toBeNull();
  expect(selection.getState().selection).toBe(selected);
  expect(canvas.session.state.getViewport()).toMatchObject(camera);
  expect(graph.getNode(nestedDesign.nodeId)!.components.transform).toEqual(
    transform,
  );

  await choose('Out of sync');
  await startScopedWork();
  expect(layers.getByRole('status').textContent).toBe(
    'No layers match this status',
  );
  await screen.findByRole('button', { name: 'Working · Checkout · Open chat' });
  await choose('Working');
  expect(checkout().getAttribute('aria-selected')).toBe('true');
  await finishScopedWork();
  await badge('Out of sync');
  expect(layers.getByRole('status').textContent).toBe(
    'No layers match this status',
  );

  await choose('Out of sync');
  await user.click(await badge('Out of sync'));
  await user.click(screen.getByRole('menuitem', { name: 'native' }));
  const confirm = await screen.findByRole('menuitem', { name: 'Mark in sync' });
  confirm.focus();
  await user.keyboard('{Enter}');
  await badge('In sync');
  expect(layers.getByRole('status').textContent).toBe(
    'No layers match this status',
  );
  await choose('In sync');
  expect(checkout().getAttribute('aria-selected')).toBe('true');

  await waitFor(() =>
    expect(
      codeProject.mock.calls.some(
        ([, input]) => input.action === 'observe_sync',
      ),
    ).toBe(true),
  );
  act(() =>
    graph.updateComponent(nestedDesign.nodeId, 'transform', {
      width: transform.width + 20,
    }),
  );
  await badge('Out of sync');
  expect(layers.getByRole('status').textContent).toBe(
    'No layers match this status',
  );
  await choose('Out of sync');
  expect(checkout().getAttribute('aria-selected')).toBe('true');
  expect(selection.getState().selection).toBe(selected);
  expect(canvas.session.state.getViewport()).toMatchObject(camera);
});

it('asks the user to promote a legacy connection and brings the frame to the scoped project it returns', async () => {
  const { codeProject, projectId, user } = await mount({
    withToolbar: true,
    withLegacyProject: true,
  });
  await user.click(
    screen.getByRole('checkbox', { name: 'Select Home for code' }),
  );
  const bring = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Bring to code',
  });
  await waitFor(() => expect(bring.disabled).toBe(false));
  await user.click(bring);
  expect(startChat).not.toHaveBeenCalled();
  startChat.mockImplementationOnce((_text, _model, settled) => {
    settled?.(null);
    return true;
  });
  await user.click(screen.getByRole('button', { name: 'Use App for Project' }));
  await waitFor(() =>
    expect(startChat).toHaveBeenCalledWith(
      expect.stringContaining(`connected project with ID ${projectId}`),
      'local-model',
      expect.any(Function),
      expect.objectContaining({
        editorContext: expect.objectContaining({ mode: 'code' }),
      }),
    ),
  );
  expect(
    codeProject.mock.calls.map(([_document, input]) => input.action),
  ).toContain('set_main');
});

it('keeps a moved object’s mapping and leaves its duplicate available for independent recognition', async () => {
  const { agentSaved, design, page, workspace } = await mount();
  const target = {
    targetId: 'app/home',
    location: 'Home',
    files: ['Home.tsx'],
  };
  await agentSaved(design, [target]);
  expect(
    await screen.findByRole('button', { name: 'Out of sync · Home' }),
  ).toBeTruthy();
  const graph = page.sceneGraph;
  const section = createTestNode('section');
  await act(async () => {
    graph.addNode(section);
    graph.moveNode(design.nodeId, section.id);
  });
  expect(
    screen.getByRole('button', { name: 'Out of sync · Home' }),
  ).toBeTruthy();
  let copyId = '';
  await act(async () => {
    const result = await duplicateNodes(
      { nodeIds: [design.nodeId] },
      { doc: workspace, page, graph },
      () => {},
    );
    if (!result.ok || !result.data)
      throw new Error(result.error?.message ?? 'Duplicate failed');
    copyId = result.data.rootIds[0]!;
    graph.updateNode(copyId, { name: 'Home copy' });
  });
  expect(
    screen.queryByRole('button', { name: 'Out of sync · Home copy' }),
  ).toBeNull();
  await agentSaved({ ...design, nodeId: copyId }, [
    { ...target, location: 'Staging home' },
  ]);
  expect(
    await screen.findByRole('button', { name: 'Out of sync · Home copy' }),
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: 'Out of sync · Home' }),
  ).toBeTruthy();
});

it('projects one badge per mapped canvas object and confirms, corrects, and removes targets for the current connection', async () => {
  const { codeProject, design, user, projectId, agentSaved } = await mount();
  const target = {
    targetId: 'web/home',
    location: 'Home',
    files: ['Home.tsx'],
  };
  await waitFor(() =>
    expect(
      codeProject.mock.calls.filter(
        ([, request]) => request.action === 'list_sync',
      ),
    ).toHaveLength(1),
  );
  expect(screen.queryByRole('button', { name: /sync · Home/ })).toBeNull();

  await agentSaved(design, [target]);
  const badge = await screen.findByRole('button', {
    name: 'Out of sync · Home',
  });
  await user.hover(badge);
  expect(await screen.findByText('Needs verification')).toBeTruthy();

  await user.click(badge);
  await user.click(screen.getByRole('menuitem', { name: 'Mark in sync' }));
  const confirmed = await screen.findByRole('button', {
    name: 'In sync · Home',
  });
  expect(codeProject).toHaveBeenCalledWith(
    expect.any(String),
    {
      action: 'save_sync',
      projectId,
      design,
      ...target,
      verification: 'matches',
      designFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    },
    expect.any(String),
    undefined,
    expect.objectContaining({
      scope: expect.objectContaining({ projectId: fakeProjectId }),
    }),
  );

  await user.click(confirmed);
  await user.click(screen.getByRole('menuitem', { name: 'Edit mapping…' }));
  await user.clear(screen.getByLabelText('Implementation location'));
  await user.type(
    screen.getByLabelText('Implementation location'),
    '/checkout',
  );
  await user.click(screen.getByRole('button', { name: 'Save mapping' }));

  await user.click(
    await screen.findByRole('button', { name: 'Out of sync · Home' }),
  );
  await user.click(screen.getByRole('menuitem', { name: 'Remove mapping' }));
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Out of sync · Home' }),
    ).toBeNull(),
  );
  expect(
    screen.getByRole('checkbox', { name: 'Select Home for code' }),
  ).toBeTruthy();
});

it('shows one confirmed difference for multiple targets and clears it when the current connection is removed', async () => {
  const {
    codeProject,
    user,
    nestedDesign,
    agentSaved,
    disconnect,
    onOpenChat,
    startScopedWork,
    finishScopedWork,
  } = await mount();
  await waitFor(() =>
    expect(
      codeProject.mock.calls.some(
        ([, request]) => request.action === 'list_sync',
      ),
    ).toBe(true),
  );
  await agentSaved(nestedDesign, [
    {
      targetId: 'web',
      location: '/checkout',
      files: ['Checkout.tsx'],
      verification: 'matches',
    },
    {
      targetId: 'native',
      location: 'Checkout',
      files: ['Checkout.swift'],
      verification: 'differs',
    },
  ]);
  const badge = await screen.findByRole('button', {
    name: 'Out of sync · Checkout',
  });
  expect(
    screen.getAllByRole('button', { name: /sync · Checkout/ }),
  ).toHaveLength(1);
  await user.hover(badge);
  expect(await screen.findByText('Confirmed difference')).toBeTruthy();
  await startScopedWork();
  await user.click(
    await screen.findByRole('button', {
      name: 'Working · Checkout · Open chat',
    }),
  );
  expect(onOpenChat).toHaveBeenCalledWith('code-chat');
  expect(
    screen.queryByRole('button', { name: 'Out of sync · Checkout' }),
  ).toBeNull();
  await finishScopedWork();
  await screen.findByRole('button', { name: 'Out of sync · Checkout' });
  await disconnect();
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Out of sync · Checkout' }),
    ).toBeNull(),
  );
});
