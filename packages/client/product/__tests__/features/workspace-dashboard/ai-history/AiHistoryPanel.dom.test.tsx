import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, ProjectId, WorkspaceSummary } from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createConversationApplication,
  InMemoryConversationRepository,
} from '@/features/conversations';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

const editorScreen = vi.hoisted(() =>
  vi.fn(
    ({
      workspaceId,
      conversationId,
    }: {
      workspaceId: string;
      conversationId?: string;
    }) => <h1>{`Editor ${workspaceId} ${conversationId ?? ''}`}</h1>,
  ),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

const projects: Project[] = [
  {
    id: 'trace-core' as ProjectId,
    teamId: fakeTeamId,
    name: 'Trace Core',
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
  },
  {
    id: 'mobile-kit' as ProjectId,
    teamId: fakeTeamId,
    name: 'Mobile Kit',
    sortKey: 'b',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
  },
];

function workspace(id: string, projectId: ProjectId): WorkspaceSummary {
  return {
    id: id as WorkspaceSummary['id'],
    name: id,
    location: { kind: 'project', teamId: fakeTeamId, projectId },
    sortKey: id,
    thumbnail: null,
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
    lastOpenedAt: null,
  };
}

async function renderDashboard(path = '/') {
  window.history.replaceState(null, '', path);
  const { catalog } = createFakeWorkspaceCatalog();
  const workspaces = [
    workspace('trace-workspace', projects[0]!.id),
    workspace('mobile-workspace', projects[1]!.id),
  ];
  catalog.listProjects = vi.fn(async () => projects);
  catalog.listWorkspaces = vi.fn(async (query) =>
    query.kind === 'project'
      ? workspaces.filter(
          (candidate) =>
            candidate.location.kind === 'project' &&
            candidate.location.projectId === query.projectId,
        )
      : [],
  );

  const repository = new InMemoryConversationRepository();
  let nextTimestamp = 100;
  let nextId = 0;
  const application = createConversationApplication(repository, {
    now: () => nextTimestamp++,
    generateId: () => `crystal-id-${nextId++}`,
  });
  await application.acceptFirstPrompt({
    conversationId: 'trace-chat',
    workspaceId: 'trace-workspace',
    selectedModel: 'model-1',
    text: 'Refactor button tokens',
  });
  await application.acceptFirstPrompt({
    conversationId: 'mobile-chat',
    workspaceId: 'mobile-workspace',
    selectedModel: 'model-1',
    text: 'Audit tab bar spacing',
  });
  const localServices = createLocalProductServices();

  return render(
    <ProductApp
      composition={{
        screens: { editor: editorScreen },
        services: {
          conversations: { ...localServices.conversations, application },
          workspaceCatalog: {
            ...localServices.workspaceCatalog,
            createWorkspaceCatalog: async () => catalog,
          },
          workspacePreview: localServices.workspacePreview,
        },
      }}
    />,
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  vi.clearAllMocks();
});

describe('AiHistoryPanel', () => {
  it.each(['/', '/recent'])(
    'renders repository conversations in shared workspace navigation on %s',
    async (path) => {
      await renderDashboard(path);
      const sidebar = await screen.findByRole('complementary', {
        name: 'Workspace navigation',
      });
      const history = await within(sidebar).findByRole('navigation', {
        name: 'AI history navigation',
      });

      expect(
        await within(history).findByText('Refactor button tokens'),
      ).toBeTruthy();
      expect(within(history).getByText('Audit tab bar spacing')).toBeTruthy();
      expect(history.textContent).not.toContain('trace-chat');
      expect(history.textContent).not.toContain('trace-workspace');
    },
  );

  it('groups chats through their persisted workspace and the catalogue project', async () => {
    await renderDashboard();
    const history = await screen.findByRole('navigation', {
      name: 'AI history navigation',
    });

    expect(
      (await within(history).findAllByRole('heading', { level: 4 })).map(
        (heading) => heading.textContent?.trim(),
      ),
    ).toEqual(['Trace Core', 'Mobile Kit']);
    expect(
      within(
        within(history).getByRole('list', { name: 'Trace Core chats' }),
      ).getAllByRole('listitem'),
    ).toHaveLength(1);
  });

  it('opens the owning workspace and restores the selected conversation identity', async () => {
    const user = userEvent.setup();
    await renderDashboard();

    await user.click(await screen.findByText('Refactor button tokens'));

    expect(
      await screen.findByRole('heading', {
        name: 'Editor trace-workspace trace-chat',
      }),
    ).toBeTruthy();
    expect(editorScreen).toHaveBeenLastCalledWith(
      expect.objectContaining({
        workspaceId: 'trace-workspace',
        conversationId: 'trace-chat',
      }),
      undefined,
    );
  });

  it('collapses and restores a concrete project group', async () => {
    const user = userEvent.setup();
    await renderDashboard();
    const history = await screen.findByRole('navigation', {
      name: 'AI history navigation',
    });
    const projectToggle = await within(history).findByRole('button', {
      name: 'Trace Core',
    });

    await user.click(projectToggle);
    expect(
      within(history).queryByRole('list', { name: 'Trace Core chats' }),
    ).toBeNull();
    await user.click(projectToggle);
    expect(
      within(history).getByRole('list', { name: 'Trace Core chats' }),
    ).toBeTruthy();
  });
});
