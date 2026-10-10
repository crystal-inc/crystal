import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { TeamSwitcher } from '@/features/teams/ui/TeamSwitcher';
import {
  WorkspaceCatalogProvider,
  RequireWorkspaceCatalog,
} from '@/features/workspace-catalog';
import { RouterProvider, useNavigation } from '@/navigation/RouterProvider';
import { createFakeWorkspaceCatalog } from '../workspace-catalog/_fakeCatalog';
import type { TeamId, TeamSummary } from '@repo/workspace';

function CurrentRoute() {
  const { route } = useNavigation();
  return <output aria-label='route'>{JSON.stringify(route)}</output>;
}
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});
it('switches independent teams and selecting personal Drafts persists a null team preference', async () => {
  const fake = createFakeWorkspaceCatalog();
  const teams: TeamSummary[] = ['Alpha', 'Beta'].map((name) => ({
    ...fake.team,
    authority: 'local',
    description: null,
    avatar: null,
    role: null,
    contentAccess: null,
    capabilities: null,
    id: name as TeamId,
    name,
  }));
  let selected: TeamSummary | null = teams[0]!;
  vi.mocked(fake.catalog.listTeams).mockResolvedValue(teams);
  vi.mocked(fake.catalog.getCurrentTeam).mockImplementation(
    async () => selected,
  );
  vi.mocked(fake.catalog.setCurrentTeam).mockImplementation(async (id) => {
    selected = teams.find((team) => team.id === id) ?? null;
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = () => (
    <QueryClientProvider client={client}>
      <RouterProvider>
        <WorkspaceCatalogProvider
          service={{
            createWorkspaceCatalog: async () => fake.catalog,
            queryOptions: {
              retry: false,
              networkMode: 'always',
              staleTime: Infinity,
              refetchOnWindowFocus: false,
            },
            mutationOptions: { retry: false, networkMode: 'always' },
          }}
        >
          <RequireWorkspaceCatalog>
            <TeamSwitcher />
            <CurrentRoute />
          </RequireWorkspaceCatalog>
        </WorkspaceCatalogProvider>
      </RouterProvider>
    </QueryClientProvider>
  );
  const mounted = render(view());
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Switch workspace: Alpha' }),
  );
  expect(
    screen.getByRole('menuitem', { name: 'Alpha (current)' }),
  ).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: 'Beta (current)' })).toBeNull();
  await user.click(await screen.findByRole('menuitem', { name: 'Beta' }));
  await waitFor(() =>
    expect(fake.catalog.setCurrentTeam).toHaveBeenCalledWith('Beta'),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('route').textContent).toContain('Beta'),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Switch workspace: Beta' }),
  );
  expect(screen.getByRole('menuitem', { name: 'Beta (current)' })).toBeTruthy();
  expect(
    screen.queryByRole('menuitem', { name: 'Alpha (current)' }),
  ).toBeNull();
  await user.click(
    screen.getByRole('menuitem', { name: 'Personal workspace' }),
  );
  await waitFor(() =>
    expect(fake.catalog.setCurrentTeam).toHaveBeenLastCalledWith(null),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('route').textContent).toContain('drafts'),
  );
  expect(selected).toBeNull();
  await user.click(
    await screen.findByRole('button', {
      name: 'Switch workspace: Personal workspace',
    }),
  );
  expect(
    screen.getByRole('menuitem', { name: 'Personal workspace (current)' }),
  ).toBeTruthy();
  await user.keyboard('{Escape}');
  mounted.unmount();
  render(view());
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: /^Switch workspace:/ }).textContent,
    ).toContain('Personal workspace'),
  );
  expect(fake.catalog.setCurrentTeam).toHaveBeenCalledTimes(2);
  client.clear();
});
