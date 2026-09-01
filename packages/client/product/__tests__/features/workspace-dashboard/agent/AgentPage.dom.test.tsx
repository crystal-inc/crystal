import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Project, ProjectId } from '@repo/workspace';
import { ProductApp } from '@/ProductApp';
import { testProductRuntimeServices } from '../../auth/_testProductRuntime';
import { createLocalProductServices } from '@/createLocalProductServices';
import {
  createFakeWorkspaceCatalog,
  fakeTeamId,
  fakeUserId,
} from '../../workspace-catalog/_fakeCatalog';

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
  const localServices = createLocalProductServices();

  return {
    ...render(
      <ProductApp
        composition={{
          screens: { editor: editorScreen },
          services: {
            ...testProductRuntimeServices,
            workspaceCatalog: {
              ...localServices.workspaceCatalog,
              createWorkspaceCatalog: async () => catalog,
            },
            workspacePreview: localServices.workspacePreview,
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
  it('presents the composer as an accessible chat start', async () => {
    renderAgent();

    const page = await screen.findByRole('region', { name: 'Agent' });
    const chatStart = within(page).getByRole('region', {
      name: 'Start a chat',
    });
    const prompt = within(chatStart).getByRole('textbox', {
      name: 'Ask Crystal',
    });

    expect(chatStart.contains(prompt)).toBe(true);
    expect((prompt as HTMLTextAreaElement).placeholder).toBe('Ask Crystal…');
  });

  it('uses the visible examples label as the suggestion group name', async () => {
    renderAgent();

    const page = await screen.findByRole('region', { name: 'Agent' });
    const examplesLabel = within(page).getByText(
      'Quick starts',
    );
    const examples = within(page).getByRole('group', {
      name: 'Quick starts',
    });

    expect(examplesLabel.id).toBe('agent-examples-label');
    expect(examples.getAttribute('aria-labelledby')).toBe(examplesLabel.id);
  });

  it('offers destination, source, model, and disabled execution controls', async () => {
    renderAgent();

    expect(
      await screen.findByRole('region', { name: 'Start a chat' }),
    ).toBeTruthy();
    expect(screen.getByText('Scope')).toBeTruthy();
    expect(
      screen.getByRole('textbox', { name: 'Ask Crystal' }),
    ).toBeTruthy();
    const destination = screen.getByRole('combobox', {
      name: 'Destination',
    });
    expect(
      within(destination).getByRole('option', { name: 'Website Redesign' }),
    ).toBeTruthy();
    expect((destination as HTMLSelectElement).value).toBe('website-redesign');
    expect(
      await within(destination).findByRole('option', {
        name: 'Website Redesign',
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('combobox', { name: 'Sources' }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Opus 5.0' })).toBeTruthy();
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
      name: 'Ask Crystal',
    });
    // The composer renders before the team query settles, so the history has to
    // be awaited on its own rather than inherited from the composer's wait.
    const history = await screen.findByRole('navigation', {
      name: 'AI history navigation',
    });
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
