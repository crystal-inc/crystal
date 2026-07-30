import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, ProjectId } from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/fakeCatalog';

const editorScreen = vi.hoisted(() =>
  vi.fn(({ workspaceId }: { workspaceId: string }) => (
    <h1>{`Editor ${workspaceId}`}</h1>
  )),
);

vi.mock('@/features/editor/templates/primary', () => ({
  PrimaryLayout: editorScreen,
}));

function renderAgent() {
  window.history.replaceState(null, '', '/');
  const { catalog } = createFakeWorkspaceCatalog();
  const project: Project = {
    id: 'website-redesign' as ProjectId,
    teamId: fakeTeamId,
    name: 'Website Redesign',
    sortKey: 'a',
    createdBy: fakeUserId,
    updatedBy: fakeUserId,
    createdAt: 1,
    updatedAt: 1,
    trashedAt: null,
  };
  catalog.listProjects = vi.fn(async () => [project]);
  catalog.destroy = vi.fn(async () => undefined);
  const localServices = createLocalProductServices();

  return {
    ...render(
      <ProductApp
        composition={{
          screens: { editor: editorScreen },
          services: {
            workspaceCatalog: {
              ...localServices.workspaceCatalog,
              createWorkspaceCatalog: async () => catalog,
            },
          },
        }}
      />,
    ),
    catalog,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
});

describe('AgentPage', () => {
  it('presents the composer as an accessible chat start without a standalone prompt heading', async () => {
    renderAgent();

    const page = await screen.findByRole('region', { name: 'Agent' });
    const chatStart = within(page).getByRole('region', {
      name: 'Start a chat',
    });
    const prompt = within(chatStart).getByRole('textbox', {
      name: 'Ask Glaze',
    });

    expect(within(page).queryByRole('heading', { level: 1 })).toBeNull();
    expect(
      within(page).queryByText('What can I help you with?'),
    ).toBeNull();
    expect((prompt as HTMLTextAreaElement).placeholder).toBe('Ask Glaze…');
  });

  it('uses the visible examples label as the suggestion group name', async () => {
    renderAgent();

    const page = await screen.findByRole('region', { name: 'Agent' });
    const examplesLabel = within(page).getByText(
      'Get started with some examples',
    );
    const examples = within(page).getByRole('group', {
      name: 'Get started with some examples',
    });

    expect(examplesLabel.id).toBe('agent-examples-label');
    expect(examples.getAttribute('aria-labelledby')).toBe(examplesLabel.id);
  });

  it('offers destination, source, model, attachment, and disabled execution controls', async () => {
    renderAgent();

    expect(
      await screen.findByRole('region', { name: 'Start a chat' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('textbox', { name: 'Ask Glaze' }),
    ).toBeTruthy();
    const destination = screen.getByRole('combobox', {
      name: 'Destination',
    });
    expect(
      within(destination).getByRole('option', { name: 'Drafts' }),
    ).toBeTruthy();
    expect(
      await within(destination).findByRole('option', {
        name: 'Website Redesign',
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: 'Sources' }),
    ).toBeTruthy();
    expect(screen.getByText('Agent Pro')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Attach file' })).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Submit prompt',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(screen.queryByLabelText(/lightning/i)).toBeNull();
  });

  it('copies app-wide suggestions and context selections into local UI only', async () => {
    const user = userEvent.setup();
    const { catalog } = renderAgent();

    const prompt = await screen.findByRole('textbox', {
      name: 'Ask Glaze',
    });
    const history = screen.getByRole('complementary', { name: 'AI history' });
    const historyItems = await within(history).findAllByRole('listitem');
    const historyItemCount = historyItems.length;
    const example = screen.getByRole('button', {
      name: /Start a workspace/,
    });
    const storageSetItem = vi.spyOn(localStorage, 'setItem');
    const fetchRequest = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response());

    await user.click(example);
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Destination' }),
      'website-redesign',
    );
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Sources' }),
      'team-library',
    );

    expect((prompt as HTMLTextAreaElement).value).toContain('workspace');
    expect(
      (screen.getByRole('combobox', {
        name: 'Destination',
      }) as HTMLSelectElement).value,
    ).toBe('website-redesign');
    expect(
      (screen.getByRole('combobox', {
        name: 'Sources',
      }) as HTMLSelectElement).value,
    ).toBe('team-library');
    expect(
      (
        screen.getByRole('button', {
          name: 'Submit prompt',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(within(history).getAllByRole('listitem')).toHaveLength(
      historyItemCount,
    );
    expect(history.textContent).not.toContain((prompt as HTMLTextAreaElement).value);
    expect(storageSetItem).not.toHaveBeenCalled();
    expect(fetchRequest).not.toHaveBeenCalled();
    expect(catalog.createProject).not.toHaveBeenCalled();
    expect(catalog.createWorkspace).not.toHaveBeenCalled();
    expect(catalog.renameWorkspace).not.toHaveBeenCalled();
    expect(catalog.moveWorkspace).not.toHaveBeenCalled();
    expect(catalog.trashWorkspace).not.toHaveBeenCalled();
    expect(catalog.recordVisit).not.toHaveBeenCalled();
  });
});
