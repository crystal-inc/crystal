import { RouterProvider } from '@/navigation/RouterProvider';
import { WorkspaceDocumentsProvider } from '@/features/workspace-runtime/WorkspaceRuntimeProvider';
import { fakeDocuments } from '../../import-jobs/_fakeDocuments';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { sampleTree } from '@repo/workspace/web-import/testing';
import { ProductAccessProvider } from '@/features/product-access/ProductAccessProvider';
import { DashboardImportMenu } from '@/features/workspace-dashboard/dashboard/components/BarImportMenu';
import { WorkspaceCatalogContext } from '@/features/workspace-catalog';
import * as platform from '@/platform';
import { AgentSessionProvider } from '@/features/agent/context/AgentSessionContext';
import { takePendingEditorPrompt } from '@/features/editor/core/pending-prompt/pendingEditorPrompt';
import {
  createFakeAgentSessionService,
  SCRIPTED_MODEL,
} from '../../agent/_fakeAgentSessionService';
import { fakeLocalAgentHost } from '../../agent/local/_fakeLocalAgentHost';
import {
  createFakeWorkspaceCatalog,
  fakeProjectId,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

const agents: ReturnType<typeof createFakeAgentSessionService>[] = [];

afterEach(() => {
  cleanup();
  agents.splice(0).forEach((agent) => agent.service.dispose());
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function renderImportMenu(
  fake: ReturnType<typeof createFakeWorkspaceCatalog>,
  agent = createFakeAgentSessionService(),
) {
  agents.push(agent);
  render(
    <ProductAccessProvider
      value={{
        kind: 'online',
        access: {
          schemaVersion: 1,
          userId: fakeUserId,
          edition: 'free',
          revision: '1',
        },
      }}
    >
      <RouterProvider>
        <QueryClientProvider
          client={
            new QueryClient({ defaultOptions: { mutations: { retry: false } } })
          }
        >
          <WorkspaceCatalogContext
            value={{
              status: 'ready',
              value: {
                catalog: fake.catalog,
                origin: {
                  kind: 'local',
                  accountId: fakeUserId,
                  libraryId: 'library-1',
                },
                identity: { userId: fakeUserId },
                queryOptions: {
                  networkMode: 'always',
                  staleTime: Infinity,
                  refetchOnWindowFocus: false,
                  retry: false,
                },
                mutationOptions: { networkMode: 'always', retry: false },
              },
            }}
          >
            <WorkspaceDocumentsProvider service={fakeDocuments}>
              <AgentSessionProvider service={agent.service}>
                <DashboardImportMenu
                  target={{
                    location: {
                      kind: 'project',
                      teamId: fakeTeamId,
                      projectId: fakeProjectId,
                    },
                    label: 'Project',
                  }}
                />
              </AgentSessionProvider>
            </WorkspaceDocumentsProvider>
          </WorkspaceCatalogContext>
        </QueryClientProvider>
      </RouterProvider>
    </ProductAccessProvider>,
  );
}

it('imports a page into a Free account’s local library and opens it there, not behind full access', async () => {
  const capturePage = vi.fn(async () => ({
    ok: true as const,
    layerTree: sampleTree,
    warnings: [],
  }));
  const host = platform.getClientHost();
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    browser: { ...host.browser, capturePage } as never,
  });
  const fake = createFakeWorkspaceCatalog();
  renderImportMenu(fake);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Import into Project' }));
  await user.click(screen.getByRole('button', { name: /Import from web/ }));
  await user.type(
    screen.getByRole('textbox', { name: 'Website URL' }),
    'example.com',
  );
  await user.click(screen.getByRole('button', { name: 'Import' }));
  await waitFor(
    () =>
      expect(window.location.pathname).toMatch(
        /^\/local\/libraries\/library-1\/workspaces\//,
      ),
    { timeout: 5000 },
  );
  await waitFor(() => expect(capturePage).toHaveBeenCalled());
});

it('opens the new canvas with a device-model prompt and the picked code folder', async () => {
  const host = platform.getClientHost();
  const unavailable = () => {
    throw new Error('Unused local AI operation');
  };
  vi.spyOn(platform, 'getClientHost').mockReturnValue({
    ...host,
    files: { ...host.files, exposesLocalFileReferences: true },
    localAgent: fakeLocalAgentHost('test-source').host,
    localAi: {
      bindPrincipal: unavailable,
      deviceId: unavailable,
      publicKey: unavailable,
      signDeviceChallenge: unavailable,
      discover: unavailable,
      execute: unavailable,
      acknowledge: unavailable,
      status: unavailable,
      dispose: unavailable,
      localFile: unavailable,
    },
  });
  const localReference = { name: 'Sample', path: '/projects/Sample' };
  const pickFiles = vi.spyOn(platform, 'pickFiles').mockResolvedValue({
    status: 'selected',
    files: [
      {
        kind: 'directory',
        name: localReference.name,
        localReference,
        toFile: unavailable,
      },
    ],
  });
  const deviceModel = {
    ...SCRIPTED_MODEL,
    id: 'device:test:local',
    executionLocation: 'device' as const,
  };
  const agent = createFakeAgentSessionService({
    models: [SCRIPTED_MODEL, deviceModel],
  });
  const fake = createFakeWorkspaceCatalog();
  renderImportMenu(fake, agent);
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Import into Project' }),
  );
  const command = await screen.findByRole('button', {
    name: 'Import from code',
  });
  await waitFor(() => expect(command.hasAttribute('disabled')).toBe(false));
  await user.click(command);
  expect(pickFiles).toHaveBeenCalledExactlyOnceWith({
    kind: 'directory',
    selection: 'single',
  });
  await waitFor(() =>
    expect(fake.catalog.createWorkspace).toHaveBeenCalledOnce(),
  );
  const created = await vi.mocked(fake.catalog.createWorkspace).mock.results[0]!
    .value;
  await waitFor(() => expect(window.location.pathname).toContain(created.id));
  expect(takePendingEditorPrompt(created.id)).toMatchObject({
    text: expect.stringMatching(/^Import the application in \[\[attachment:/),
    modelId: deviceModel.id,
    attachments: [{ ...localReference, kind: 'folder' }],
    requiresLocalFolder: true,
  });
});
