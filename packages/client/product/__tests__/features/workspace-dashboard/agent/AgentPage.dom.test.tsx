import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductApp } from '@/ProductApp';
import { createLocalProductServices } from '@/createLocalProductServices';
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

  return render(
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
  );
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.clearAllMocks();
});

describe('AgentPage', () => {
  it('offers an accessible UI-only prompt without an executable submit action', async () => {
    renderAgent();

    expect(
      await screen.findByRole('heading', {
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

  it('lets keyboard users choose an example without submitting it', async () => {
    const user = userEvent.setup();
    renderAgent();

    const prompt = await screen.findByRole('textbox', {
      name: 'Describe what you want to design',
    });
    const example = screen.getByRole('button', {
      name: 'Design a personal finance dashboard',
    });

    example.focus();
    await user.keyboard('{Enter}');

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
  });
});
