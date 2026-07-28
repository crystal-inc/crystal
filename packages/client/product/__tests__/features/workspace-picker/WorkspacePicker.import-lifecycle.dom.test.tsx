import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { WorkspacePicker } from '@/features/workspace-picker/WorkspacePicker';

const mocks = vi.hoisted(() => ({
  importFigFile: vi.fn(),
  navigate: vi.fn(),
  getCurrentTeam: vi.fn(async () => ({ id: 'team-1' })),
  listProjects: vi.fn(async () => []),
  listWorkspaces: vi.fn(async () => []),
}));

vi.mock('@/features/figma-import/importFigFile', () => ({
  importFigFile: mocks.importFigFile,
}));

vi.mock('@/navigation/RouterProvider', () => ({
  useNavigation: () => ({ navigate: mocks.navigate }),
}));

vi.mock('@/features/web-import/ui/ImportFromWebButton', () => ({
  ImportFromWebButton: () => null,
}));

vi.mock('@/features/workspace-catalog', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/workspace-catalog')>();
  return {
    ...actual,
    useWorkspaceCatalog: () => ({
      catalog: {
        getCurrentTeam: mocks.getCurrentTeam,
        listProjects: mocks.listProjects,
        listWorkspaces: mocks.listWorkspaces,
      },
      identity: { userId: 'user-1' },
      queryOptions: {
        networkMode: 'always',
        staleTime: Infinity,
        refetchOnWindowFocus: false,
        retry: false,
      },
    }),
  };
});

function TestWrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

function warningResult(workspaceId: string, dispose: () => void) {
  return {
    workspaceId,
    warnings: [
      {
        feature: 'Blend mode',
        reason: 'Unsupported blend mode was replaced.',
      },
    ],
    dispose,
  };
}

async function uploadFig(container: HTMLElement, name: string): Promise<void> {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('WorkspacePicker did not render its file input');
  await userEvent.upload(input, new File([], name));
  await screen.findByRole('status');
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentTeam.mockResolvedValue({ id: 'team-1' });
  mocks.listProjects.mockResolvedValue([]);
  mocks.listWorkspaces.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

describe('WorkspacePicker discovery and Figma import lifecycle', () => {
  it('lists unvisited Draft and Project workspaces', async () => {
    mocks.listProjects.mockResolvedValueOnce([{ id: 'project-1' }]);
    mocks.listWorkspaces.mockImplementation(async (query) => {
      if (query.kind === 'drafts') {
        return [
          {
            id: 'unvisited-draft',
            name: 'Unvisited draft',
            updatedAt: 20,
            lastOpenedAt: null,
          },
        ];
      }
      if (query.kind === 'project') {
        return [
          {
            id: 'unvisited-project',
            name: 'Unvisited project',
            updatedAt: 10,
            lastOpenedAt: null,
          },
        ];
      }
      return [];
    });

    render(<WorkspacePicker />, { wrapper: TestWrapper });

    expect(await screen.findByText('Unvisited draft')).toBeTruthy();
    expect(await screen.findByText('Unvisited project')).toBeTruthy();
  });

  it('releases a warning import exactly once when Dismiss is clicked', async () => {
    const dispose = vi.fn();
    mocks.importFigFile.mockResolvedValueOnce(
      warningResult('warning-workspace', dispose),
    );
    const view = render(<WorkspacePicker />, { wrapper: TestWrapper });
    await uploadFig(view.container, 'warning.fig');

    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(dispose).toHaveBeenCalledOnce();

    view.unmount();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('transfers a warning import to navigation without releasing its handoff', async () => {
    const dispose = vi.fn();
    mocks.importFigFile.mockResolvedValueOnce(
      warningResult('open-workspace', dispose),
    );
    const view = render(<WorkspacePicker />, { wrapper: TestWrapper });
    await uploadFig(view.container, 'open.fig');

    await userEvent.click(
      screen.getByRole('button', { name: 'Open workspace' }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith({
      screen: 'editor',
      workspaceId: 'open-workspace',
    });
    expect(dispose).not.toHaveBeenCalled();

    view.unmount();
    expect(dispose).not.toHaveBeenCalled();
  });

  it('releases a pending warning import exactly once on unmount', async () => {
    const dispose = vi.fn();
    mocks.importFigFile.mockResolvedValueOnce(
      warningResult('unmounted-workspace', dispose),
    );
    const view = render(<WorkspacePicker />, { wrapper: TestWrapper });
    await uploadFig(view.container, 'unmounted.fig');

    view.unmount();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('releases the previous warning handoff when a later import replaces it', async () => {
    const firstDispose = vi.fn();
    const secondDispose = vi.fn();
    mocks.importFigFile
      .mockResolvedValueOnce(warningResult('first-workspace', firstDispose))
      .mockResolvedValueOnce(warningResult('second-workspace', secondDispose));
    const view = render(<WorkspacePicker />, { wrapper: TestWrapper });
    await uploadFig(view.container, 'first.fig');
    await uploadFig(view.container, 'second.fig');

    await waitFor(() => expect(firstDispose).toHaveBeenCalledOnce());
    expect(secondDispose).not.toHaveBeenCalled();

    view.unmount();
    expect(firstDispose).toHaveBeenCalledOnce();
    expect(secondDispose).toHaveBeenCalledOnce();
  });
});
