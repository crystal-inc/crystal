import { QueryClient } from '@tanstack/react-query';
import { createGithubRepositoryQueries } from '@/features/github/queries/githubRepositoryQueries';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { GithubRepositoryPicker } from '@/features/github/ui/GithubRepositoryPicker';
import { createGithubRepositoryPicker } from '@/features/github/core/githubRepositoryPicker';
import type { RepositoryHost } from '@/platform/RepositoryHost';

afterEach(cleanup);
const queryClients: QueryClient[] = [];
afterEach(() => {
  for (const client of queryClients.splice(0)) client.clear();
});
const account = { id: 1, login: 'alex' };
const repositories = ['website', 'portal'].map((name, i) => {
  const owner = i === 0 ? 'acme' : 'studio';
  return {
    id: i + 1,
    owner,
    name,
    fullName: `${owner}/${name}`,
    private: true,
    defaultBranch: 'main',
    htmlUrl: `https://github.com/${owner}/${name}`,
  };
});
const tools = {
  git: { available: true, source: 'system' as const },
  github: { available: true, source: 'system' as const },
};
const project = {
  id: 'checkout',
  name: 'website',
  directory: '/tmp/project',
  workspaceId: 'doc',
  status: 'ready' as const,
};
function setup(connected = true) {
  const host = {
    status: vi.fn<RepositoryHost['status']>(async () => ({
      tools,
      account: connected ? account : null,
    })),
    connect: vi.fn<RepositoryHost['connect']>(async () => account),
    repositories: vi.fn<RepositoryHost['repositories']>(async () => ({
      account,
      repositories,
    })),
    clone: vi.fn<RepositoryHost['clone']>(async () => project),
  } satisfies RepositoryHost;
  const client = new QueryClient();
  queryClients.push(client);
  const reads = createGithubRepositoryQueries(client, host, [
    'crystal-user',
    'session',
  ]);
  const openProject = vi.fn(async () => {});
  const picker = createGithubRepositoryPicker({
    host,
    reads,
    workspaceId: 'doc',
    assertCanEdit() {},
    isCurrent: () => true,
    openProject,
    copyText: vi.fn(),
    openExternal: vi.fn(),
  });
  return { host, picker, openProject };
}

it('requires an explicit choice, filters accessible rows and only opens on confirmation', async () => {
  const { host, picker, openProject } = setup();
  await picker.load();
  render(<GithubRepositoryPicker picker={picker} onClose={vi.fn()} />);
  const user = userEvent.setup();
  expect(
    screen.getByRole<HTMLButtonElement>('button', { name: 'Connect' }).disabled,
  ).toBe(true);
  expect(host.clone).not.toHaveBeenCalled();
  expect(screen.queryByText('Missing a repository?')).toBeNull();
  expect(
    screen.queryByText('Choose a repository to open on this computer.'),
  ).toBeNull();
  const filters = within(
    screen.getByRole('group', { name: 'Repository filters' }),
  );
  expect(
    filters.getByRole('combobox', { name: 'Repository owner' }),
  ).toBeTruthy();
  await user.click(
    filters.getByRole('button', { name: 'Refresh repositories' }),
  );
  await screen.findByRole('radio', { name: /website/ });
  expect(host.repositories).toHaveBeenCalledTimes(2);
  await user.click(screen.getByRole('button', { name: 'Repository URL' }));
  expect(
    screen.queryByRole('button', { name: 'Refresh repositories' }),
  ).toBeNull();
  await user.click(screen.getByRole('button', { name: 'GitHub' }));
  await user.type(
    screen.getByRole('searchbox', { name: 'Search repositories' }),
    'website',
  );
  expect(screen.queryByRole('radio', { name: /portal/ })).toBeNull();
  await user.click(screen.getByRole('radio', { name: /website/ }));
  expect(host.clone).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  await vi.waitFor(() => expect(openProject).toHaveBeenCalledWith(project));
  picker.dispose();
});

it('offers a common Connect action and allows URL import without signing in', async () => {
  const { host, picker } = setup(false);
  await picker.load();
  render(<GithubRepositoryPicker picker={picker} onClose={vi.fn()} />);
  const user = userEvent.setup();
  expect(
    screen.getByRole('button', { name: 'Continue with GitHub' }),
  ).toBeTruthy();
  expect(screen.queryByText(/Reconnect/)).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Repository URL' }));
  await user.type(
    screen.getByRole('textbox', { name: 'Repository URL' }),
    'git@gitlab.com:acme/site.git',
  );
  await user.click(screen.getByRole('button', { name: 'Connect' }));
  expect(host.connect).not.toHaveBeenCalled();
  expect(host.clone).toHaveBeenCalledWith(
    'doc',
    { kind: 'url', url: 'git@gitlab.com:acme/site.git' },
    expect.any(Function),
    expect.any(AbortSignal),
  );
  picker.dispose();
});

it('leaves dismissal to the host dialog and omits the Git access caption there', async () => {
  const { picker } = setup();
  await picker.load();
  render(<GithubRepositoryPicker picker={picker} placement='dialog' onClose={vi.fn()} />);
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Repository URL' }));
  expect(screen.queryByText('Private repositories use this computer’s Git access.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  picker.dispose();
});

it('shows only the observed device code and aborts authorization on Close', async () => {
  const { host, picker } = setup(false);
  let signal!: AbortSignal;
  host.connect.mockImplementationOnce(async ({ onAuthorization }, active) => {
    signal = active;
    onAuthorization({
      id: 'login',
      userCode: 'ABCD-EFGH',
      verificationUri: 'https://github.com/login/device',
    });
    return new Promise(() => {});
  });
  await picker.load();
  const onClose = vi.fn();
  render(<GithubRepositoryPicker picker={picker} onClose={onClose} />);
  const user = userEvent.setup();
  await user.click(
    screen.getByRole('button', { name: 'Continue with GitHub' }),
  );
  expect(screen.getByText('ABCD-EFGH')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Copy code' })).toBeTruthy();
  await act(async () =>
    user.click(screen.getByRole('button', { name: 'Cancel' })),
  );
  expect(signal.aborted).toBe(true);
  expect(onClose).toHaveBeenCalledOnce();
});
