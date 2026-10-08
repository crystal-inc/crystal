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
  await screen.findByRole('option', { name: 'Beta' });
  await user.selectOptions(
    await screen.findByRole('combobox', { name: 'Workspace context' }),
    'Beta',
  );
  await waitFor(() =>
    expect(fake.catalog.setCurrentTeam).toHaveBeenCalledWith('Beta'),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('route').textContent).toContain('Beta'),
  );
  await user.selectOptions(
    screen.getByRole('combobox', { name: 'Workspace context' }),
    '',
  );
  await waitFor(() =>
    expect(fake.catalog.setCurrentTeam).toHaveBeenLastCalledWith(null),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('route').textContent).toContain('drafts'),
  );
  expect(selected).toBeNull();
  mounted.unmount();
  render(view());
  await waitFor(() =>
    expect(
      (
        screen.getByRole('combobox', {
          name: 'Workspace context',
        }) as HTMLSelectElement
      ).value,
    ).toBe(''),
  );
  expect(fake.catalog.setCurrentTeam).toHaveBeenCalledTimes(2);
  client.clear();
});
