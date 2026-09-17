import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BrowserAuthSession,
  BrowserAuthSnapshot,
} from '@/features/auth/authSession';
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

function renderAgent(authSession?: BrowserAuthSession) {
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
            ...(authSession
              ? {
                  auth: {
                    ...testProductRuntimeServices.auth,
                    session: authSession,
                  },
                }
              : {}),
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
    const examplesLabel = within(page).getByText('Quick starts');
    const examples = within(page).getByRole('group', {
      name: 'Quick starts',
    });

    expect(examplesLabel.id).toBe('agent-examples-label');
    expect(examples.getAttribute('aria-labelledby')).toBe(examplesLabel.id);
  });

  it('offers real generation without invented model, source or approval controls', async () => {
    renderAgent();
    await screen.findByRole('textbox', { name: 'Ask Crystal' });
    expect(screen.queryByRole('combobox', { name: 'Destination' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Sources' })).toBeNull();
    expect(screen.queryByText('Opus 5.0')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Auto-approve' })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Generate design' })
        .disabled,
    ).toBe(true);
  });
  it('creates one real draft workspace and opens its canonical editor route', async () => {
    const user = userEvent.setup();
    const { catalog } = renderAgent();
    const prompt = await screen.findByRole('textbox', { name: 'Ask Crystal' });
    await user.type(prompt, 'Create a rectangle');
    const submit = screen.getByRole('button', { name: 'Generate design' });
    act(() => {
      fireEvent.click(submit);
      fireEvent.click(submit);
    });
    await waitFor(() => expect(catalog.createWorkspace).toHaveBeenCalledOnce());
    const input = vi.mocked(catalog.createWorkspace).mock.calls[0][0];
    expect(input.location).toEqual({
      kind: 'draft',
      teamId: fakeTeamId,
      ownerId: fakeUserId,
    });
    expect(
      await screen.findByRole('heading', { name: `Editor ${input.id}` }),
    ).toBeTruthy();
    expect(window.location.search).toBe('');
    expect(window.location.href).not.toContain('rectangle');
  });
  it('keeps the exact prompt and shows a recoverable create failure', async () => {
    const user = userEvent.setup();
    const { catalog } = renderAgent();
    vi.mocked(catalog.createWorkspace).mockRejectedValueOnce(
      new Error('Disk unavailable'),
    );
    const prompt = await screen.findByRole('textbox', { name: 'Ask Crystal' });
    fireEvent.change(prompt, {
      target: {
        value: 'Create a billing dashboard\nInclude invoices and usage.',
      },
    });
    await user.click(screen.getByRole('button', { name: 'Generate design' }));
    expect((await screen.findByRole('alert')).textContent).toContain(
      "Couldn't create workspace",
    );
    expect((prompt as HTMLTextAreaElement).value).toBe(
      'Create a billing dashboard\nInclude invoices and usage.',
    );
    expect(window.location.pathname).toBe('/');
    expect(catalog.createWorkspace).toHaveBeenCalledOnce();
  });
  it('does not navigate when workspace creation finishes after the dashboard unmounts', async () => {
    const user = userEvent.setup();
    const view = renderAgent();
    const original = view.catalog.createWorkspace;
    let finish!: () => void;
    vi.mocked(view.catalog.createWorkspace).mockImplementationOnce(
      async (input) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return {
          ...input,
          sortKey: 'a',
          createdBy: fakeUserId,
          updatedBy: fakeUserId,
          createdAt: 1,
          updatedAt: 1,
          trashedAt: null,
        };
      },
    );
    await user.type(
      await screen.findByRole('textbox', { name: 'Ask Crystal' }),
      'Create a rectangle',
    );
    await user.click(screen.getByRole('button', { name: 'Generate design' }));
    await waitFor(() => expect(original).toHaveBeenCalledOnce());
    view.unmount();
    await act(async () => finish());
    expect(window.location.pathname).toBe('/');
  });
  it('cannot navigate or transfer a prompt after the authenticated owner changes', async () => {
    let auth: BrowserAuthSnapshot =
      testProductRuntimeServices.auth.session.getSnapshot();
    const listeners = new Set<() => void>();
    const session: BrowserAuthSession = {
      ...testProductRuntimeServices.auth.session,
      getSnapshot: () => auth,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    const user = userEvent.setup(),
      view = renderAgent(session);
    let finish!: () => void;
    vi.mocked(view.catalog.createWorkspace).mockImplementationOnce(
      async (input) => {
        await new Promise<void>((resolve) => {
          finish = resolve;
        });
        return {
          ...input,
          sortKey: 'a',
          createdBy: fakeUserId,
          updatedBy: fakeUserId,
          createdAt: 1,
          updatedAt: 1,
          trashedAt: null,
        };
      },
    );
    await user.type(
      await screen.findByRole('textbox', { name: 'Ask Crystal' }),
      'Create a rectangle',
    );
    await user.click(screen.getByRole('button', { name: 'Generate design' }));
    await waitFor(() =>
      expect(view.catalog.createWorkspace).toHaveBeenCalledOnce(),
    );
    act(() => {
      auth = { status: 'unauthenticated' };
      for (const listener of listeners) listener();
    });
    await act(async () => finish());
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByRole('region', { name: 'Agent' })).toBeNull();
  });
});
