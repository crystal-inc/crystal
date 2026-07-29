import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
import { AgentPage } from '@/features/workspace-dashboard';
import { createFakeWorkspaceCatalog } from '../../workspace-catalog/fakeCatalog';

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
  it('exposes the Agent workspace and its prompt without duplicating the app title', () => {
    render(<AgentPage />);

    const page = screen.getByRole('region', { name: 'Agent' });
    const promptTitle = within(page).getByRole('heading', {
      level: 2,
      name: 'What can I design for you?',
    });

    expect(within(page).queryByRole('heading', { level: 1 })).toBeNull();
    expect(page.contains(promptTitle)).toBe(true);
  });

  it('moves keyboard focus to the prompt', async () => {
    const user = userEvent.setup();
    render(<AgentPage />);

    const prompt = screen.getByRole('textbox', {
      name: 'Describe what you want to design',
    });

    await user.tab();

    expect(document.activeElement).toBe(prompt);
  });

  it('exposes example prompts as a named group of native buttons', () => {
    render(<AgentPage />);

    const examples = screen.getByRole('group', { name: 'Example prompts' });

    expect(within(examples).getAllByRole('button')).toHaveLength(3);
  });

  it('offers an accessible UI-only prompt without an executable submit action', async () => {
    renderAgent();

    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'What can I design for you?',
      }),
    ).toBeTruthy();
    expect(
      screen.getByRole('textbox', { name: 'Describe what you want to design' }),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole('button', {
          name: 'Submit prompt',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });

  it('keeps an example selection local to the prompt draft', async () => {
    const user = userEvent.setup();
    const { catalog } = renderAgent();

    const prompt = await screen.findByRole('textbox', {
      name: 'Describe what you want to design',
    });
    const history = screen.getByRole('complementary', { name: 'AI history' });
    const historyItemCount = within(history).getAllByRole('listitem').length;
    const example = screen.getByRole('button', {
      name: 'Design a personal finance dashboard',
    });
    const storageSetItem = vi.spyOn(localStorage, 'setItem');
    const fetchRequest = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response());

    await user.click(example);

    expect((prompt as HTMLTextAreaElement).value).toBe(
      'Design a personal finance dashboard',
    );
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
    expect(history.textContent).not.toContain(
      'Design a personal finance dashboard',
    );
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
