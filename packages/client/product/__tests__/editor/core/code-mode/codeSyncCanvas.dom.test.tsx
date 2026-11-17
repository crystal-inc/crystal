import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import type {
  CodeSyncDesign,
  CodeSyncListResult,
  CodeSyncTarget,
} from '@repo/api-contracts';
import { createTestNode } from '@repo/engine/testing';
import { OverlayProvider } from '@repo/ui-kit/overlays';
import { WorkspaceTesting } from '@repo/workspace/testing';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { AuthServicesProvider } from '@/features/auth/core/authServices';
import { CodeSyncProvider } from '@/features/editor/core/code-mode/CodeSyncContext';
import { CanvasSessionProvider } from '@/features/editor/core/workspace/CanvasSessionContext';
import { createPageCanvasSession } from '@/features/editor/core/workspace/createPageCanvasSession';
import { WorkspaceDocumentBindingProvider } from '@/features/editor/core/workspace/WorkspaceDocContext';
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

const disposers: (() => unknown | Promise<unknown>)[] = [];
afterEach(async () => {
  cleanup();
  for (const dispose of disposers.splice(0).reverse()) await dispose();
  vi.restoreAllMocks();
});

async function mount() {
  const workspace = await WorkspaceTesting.open({
    workspaceId: crypto.randomUUID(),
  });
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
    id: workspace.id,
    actorId: fakeUserId,
    at: 1,
    name: 'Design',
    location: { kind: 'project', projectId: fakeProjectId, teamId: fakeTeamId },
  });
  const design = { kind: 'node', pageId: page.id, nodeId: frame.id } as const;
  const nestedDesign = { ...design, nodeId: nested.id };
  const projectId = 'current-connection';
  const project = {
    id: projectId,
    name: 'App',
    directory: '/source',
    workspaceId: workspace.id,
    connected: true as const,
  };
  let connected = true;
  let mappings: CodeSyncListResult['sync'] = [];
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
          return { workspaceProjects: connected ? [project] : [] };
        case 'list_sync':
          return { sync: mappings };
        case 'save_sync': {
          const { design, targetId, location, files, verification } = input;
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
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    localAi: {
      codeProject,
      bindCodeProjectScope: vi.fn().mockResolvedValue(undefined),
    } as LocalAiHost,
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
